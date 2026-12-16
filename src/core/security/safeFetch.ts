/**
 * safeFetch — SSRF-hardened fetch for user-influenced server-side requests
 * (Phase 4).
 *
 * Guarantees beyond plain fetch:
 * 1. The target URL is validated BEFORE any socket is opened (scheme, host,
 *    IP literal, metadata/link-local rules — see ssrf.ts).
 * 2. DNS is resolved ONCE, every resolved address is validated, and the
 *    validated address is PINNED for the connection via a custom `lookup`
 *    — a DNS rebinding answer between validation and connect cannot win.
 * 3. Redirects are NOT followed by the HTTP client. Each hop is manually
 *    re-validated (scheme + host + fresh resolve/pin) up to `maxRedirects`;
 *    exceeding it returns a 508 Response instead of looping.
 * 4. Authorization / x-api-key headers are stripped when a redirect crosses
 *    to a different hostname (no credential leakage to third parties).
 *
 * The body is buffered (bounded by maxBytes) and returned as a WHATWG
 * Response so callers keep the familiar res.status/res.headers/res.json()
 * surface. Streaming responses are intentionally not supported here — the
 * call sites (proxy probe, chat custom, scraper) consume complete bodies.
 */
import http from "http";
import https from "https";
import { Readable } from "stream";
import { checkUpstreamUrlSyntax, resolveAndValidateHost } from "./ssrf";

export interface SafeFetchOptions extends RequestInit {
  /** allow loopback/RFC1918 — local-AI integrations only. Default false. */
  allowPrivate?: boolean;
  /** allow http:// targets. Default true (matches prior fetch behaviour). */
  allowHttp?: boolean;
  /** max redirect hops to follow (each re-validated). Default 5. */
  maxRedirects?: number;
  /** overall timeout in ms. Default 30_000. */
  timeoutMs?: number;
  /** cap on buffered response bytes. Default 32 MB. */
  maxBytes?: number;
  /** test hook: replace DNS resolution (still validated + pinned). */
  resolver?: (host: string) => Promise<string[]>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((v, k) => (out[k] = v));
  } else if (Array.isArray(headers)) {
    for (const [k, v] of headers) out[k] = v;
  } else {
    Object.assign(out, headers);
  }
  return out;
}

function stripCredentialsForOrigin(
  headers: Record<string, string>,
  fromOrigin: string,
  toOrigin: string
): Record<string, string> {
  if (fromOrigin === toOrigin) return headers;
  const out = { ...headers };
  for (const key of Object.keys(out)) {
    const lk = key.toLowerCase();
    if (lk === "authorization" || lk === "x-api-key" || lk === "cookie") delete out[key];
  }
  return out;
}

async function requestOnce(
  target: URL,
  opts: {
    method: string;
    headers: Record<string, string>;
    body?: string | Buffer;
    allowPrivate: boolean;
    allowHttp: boolean;
    signal: AbortSignal;
    maxBytes: number;
    resolver?: (host: string) => Promise<string[]>;
  }
): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  // 1. Static validation of the URL itself (scheme/host/IP rules); DNS is
  // resolved and validated in step 2 below.
  const pre = checkUpstreamUrlSyntax(target.toString(), {
    allowPrivate: opts.allowPrivate,
    allowHttp: opts.allowHttp
  });
  if (!pre.ok) throw new Error(`Refused url: ${pre.reason}`);

  // 2. Resolve + validate + PIN every address before connecting.
  const resolved = await resolveAndValidateHost(
    target.hostname,
    { allowPrivate: opts.allowPrivate, allowHttp: opts.allowHttp },
    opts.resolver
  );
  if (resolved.ok === false) {
    throw new Error(`Refused url: ${resolved.reason}`);
  }

  const pinned = resolved.addresses;

  const lookup = (
    _hostname: string,
    _options: any,
    callback: (err: NodeJS.ErrnoException | null, address?: any, family?: number) => void
  ) => {
    // Always hand back the address(es) we already validated — never re-query DNS.
    const entries = pinned.map((addr) => ({ address: addr, family: addr.includes(":") ? 6 : 4 }));
    if (_options && _options.all) callback(null, entries);
    else callback(null, entries[0].address, entries[0].family);
  };

  const isHttps = target.protocol === "https:";
  const lib = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    const req = lib.request(
      target,
      {
        method: opts.method,
        headers: opts.headers,
        lookup: lookup as any,
        signal: opts.signal
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > opts.maxBytes) {
            req.destroy(new Error("Refused url: response exceeds size limit"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const status = res.statusCode || 0;
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") headers[k] = v;
            else if (Array.isArray(v)) headers[k] = v.join(", ");
          }
          done(() => resolve({ status, headers, body: Buffer.concat(chunks) }));
        });
        res.on("error", (err) => done(() => reject(err)));
      }
    );

    req.on("error", (err: any) => {
      if (err?.name === "TimeoutError" || err?.code === "ERR_CANCELED" || err?.code === "ETIMEDOUT") {
        done(() => reject(new Error("Refused url: upstream timeout")));
        return;
      }
      done(() => reject(err));
    });

    if (opts.body && opts.method !== "GET" && opts.method !== "HEAD") {
      req.write(opts.body);
    }
    req.end();
  });
}

function toResponse(r: { status: number; headers: Record<string, string>; body: Buffer }): Response {
  return new Response(r.body, { status: r.status, headers: r.headers });
}

/**
 * SSRF-hardened fetch. Throws `Error("Refused url: ...")` on blocked targets;
 * returns a 508 Response when the redirect limit is exceeded.
 */
export async function safeFetch(url: string, init: SafeFetchOptions = {}): Promise<Response> {
  const {
    allowPrivate = false,
    allowHttp = true,
    maxRedirects = 5,
    timeoutMs = 30_000,
    maxBytes = 32 * 1024 * 1024,
    resolver,
    ...rest
  } = init;

  let current = new URL(url);
  let method = (rest.method || "GET").toUpperCase();
  let body = typeof rest.body === "string" || Buffer.isBuffer(rest.body) ? (rest.body as string | Buffer) : undefined;
  let headers = headersToRecord(rest.headers);

  // Compose caller abort signal with our own timeout (one signal per hop).
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      ac.abort(new DOMException("timeout", "TimeoutError"));
    } catch {
      ac.abort();
    }
  }, timeoutMs);
  if (rest.signal) {
    if (rest.signal.aborted) ac.abort(rest.signal.reason);
    else rest.signal.addEventListener("abort", () => ac.abort(rest.signal!.reason), { once: true });
  }

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      let r: { status: number; headers: Record<string, string>; body: Buffer };
      try {
        r = await requestOnce(current, {
          method,
          headers,
          body,
          allowPrivate,
          allowHttp,
          signal: ac.signal,
          maxBytes,
          resolver
        });
      } catch (err) {
        if (timedOut) throw new Error("Upstream request timed out");
        throw err;
      }

      if (REDIRECT_STATUSES.has(r.status) && r.headers.location) {
        if (hop === maxRedirects) {
          return new Response("Redirect limit exceeded", { status: 508 });
        }
        let next: URL;
        try {
          next = new URL(r.headers.location, current);
        } catch {
          throw new Error("Refused url: invalid redirect location");
        }
        // Every redirect destination goes through the SAME validation + pin
        // pipeline on the next loop iteration (requestOnce re-checks).
        // Credentials only survive same-ORIGIN redirects (scheme+host+port).
        const fromOrigin = current.origin;
        headers = stripCredentialsForOrigin(headers, fromOrigin, next.origin);
        if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === "POST")) {
          method = "GET";
          body = undefined;
          delete headers["content-type"];
          delete headers["content-length"];
        }
        current = next;
        continue;
      }

      return toResponse(r);
    }

    return new Response("Redirect limit exceeded", { status: 508 });
  } finally {
    clearTimeout(timer);
  }
}

/** Convenience: safeFetch + response.text() with the Refused error intact. */
export async function safeFetchText(url: string, init: SafeFetchOptions = {}): Promise<string> {
  const res = await safeFetch(url, init);
  return res.text();
}

/** Exposed for tests: drain a Readable into a Buffer (unused internally). */
export function readableToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    stream.on("data", (c) => chunks.push(Buffer.from(c)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}
