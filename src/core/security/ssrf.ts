/**
 * SSRF protection for upstream targets (Phase 4 hardening).
 *
 * Blocks:
 * - Loopback (127.0.0.0/8, ::1), link-local (169.254.0.0/16, fe80::/10),
 *   private (10/8, 172.16/12, 192.168/16, ULA fc00::/7)
 * - Cloud metadata endpoints (169.254.169.254, 100.100.100.200, fd00:ec2::254)
 * - Multicast (224.0.0.0/4, ff00::/8) and reserved ranges
 * - IPv4-mapped IPv6 (e.g. ::ffff:169.254.169.254) — the embedded IPv4 is
 *   extracted and checked with the same rules
 * - Unusual IPv4 encodings (decimal, hex, octal) — WHATWG URL parsing
 *   normalises these to dotted-quad before we classify, and we assert that
 *   in tests (http://2130706433/ -> 127.0.0.1)
 *
 * allowPrivate:true is only for explicitly authorized local-AI integrations
 * (Ollama/vLLM/LM Studio/custom GPU on loopback or RFC1918). Even then,
 * link-local, metadata, multicast and reserved ranges stay blocked — a
 * metadata endpoint is never a legitimate local model server.
 *
 * All targets are validated AGAINST RESOLVED ADDRESSES (not just hostnames),
 * and callers must pin the validated address for the actual connection (see
 * safeFetch) to prevent DNS rebinding between check and use.
 */
import net from "net";
import dns from "dns/promises";

// Cloud instance metadata endpoints — always blocked.
const METADATA_HOSTS = new Set([
  "169.254.169.254", // AWS/GCP/Azure/DigitalOcean
  "100.100.100.200", // Alibaba Cloud
  "fd00:ec2::254", // AWS IMDSv6
  "metadata.google.internal",
  "metadata.goog"
]);

export interface SsrfCheckOptions {
  /** allow loopback + RFC1918 + ULA (local-AI integrations only). */
  allowPrivate?: boolean;
  /** allow http:// in addition to https://. */
  allowHttp?: boolean;
}

/**
 * Classify a single IP address (already unwrapped from IPv4-mapped form).
 * "always-block" classes are refused regardless of allowPrivate.
 */
export function classifyAddress(ip: string, opts: SsrfCheckOptions = {}): { ok: boolean; reason?: string } {
  const allowPrivate = opts.allowPrivate === true;
  const family = net.isIP(ip);
  if (family === 4) {
    if (ip === "169.254.169.254" || ip === "100.100.100.200") return { ok: false, reason: "cloud metadata endpoint" };
    const [a, b] = ip.split(".").map(Number);
    if (a === 169 && b === 254) return { ok: false, reason: "link-local / metadata address" };
    if (a === 100 && b >= 64 && b <= 127) return { ok: false, reason: "CGNAT / cloud metadata range" };
    if (a === 0) return { ok: false, reason: "reserved 'this network' range" };
    if (a === 192 && b === 0 && ip.startsWith("192.0.0.")) return { ok: false, reason: "IETF protocol assignments" };
    if (a === 198 && (b === 18 || b === 19)) return { ok: false, reason: "benchmarking range" };
    if (a >= 224 && a <= 239) return { ok: false, reason: "multicast range" };
    if (a >= 240) return { ok: false, reason: "reserved range" };
    if (allowPrivate) return { ok: true };
    if (a === 127) return { ok: false, reason: "loopback address" };
    if (a === 10) return { ok: false, reason: "private address" };
    if (a === 172 && b >= 16 && b <= 31) return { ok: false, reason: "private address" };
    if (a === 192 && b === 168) return { ok: false, reason: "private address" };
    return { ok: true };
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === "fd00:ec2::254") return { ok: false, reason: "cloud metadata endpoint" };
    if (lower.startsWith("ff")) return { ok: false, reason: "multicast address" };
    if (lower.startsWith("fe8") || lower.startsWith("fe9") || lower.startsWith("fea") || lower.startsWith("feb")) {
      return { ok: false, reason: "link-local address" };
    }
    if (allowPrivate) return { ok: true };
    if (lower === "::1") return { ok: false, reason: "loopback address" };
    if (lower === "::") return { ok: false, reason: "unspecified address" };
    if (lower.startsWith("fc") || lower.startsWith("fd")) return { ok: false, reason: "private (ULA) address" };
    return { ok: true };
  }
  return { ok: false, reason: "not an ip address" };
}

/**
 * Unwrap IPv4-mapped / IPv4-translated IPv6 literals to their embedded IPv4
 * so the same always-block rules apply (::ffff:169.254.169.254 and the hex
 * form ::ffff:a9fe:a9fe both resolve to the metadata address).
 */
export function unwrapMappedIpv4(host: string): { ip: string; mapped: boolean } {
  const lower = host.toLowerCase();
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted) return { ip: dotted[1], mapped: true };
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return { ip: `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, mapped: true };
  }
  return { ip: host, mapped: false };
}

/**
 * Synchronous lexical check (no DNS): scheme, credentials, host rules and
 * IP-literal classification. Use for cheap early rejection — callers that
 * connect must ALSO go through safeFetch (validate + pin) or checkUpstreamUrl.
 */
export function checkUpstreamUrlSyntax(
  rawUrl: string,
  opts: SsrfCheckOptions = {}
): { ok: boolean; reason?: string; normalizedUrl?: string } {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { ok: false, reason: "empty url" };
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return { ok: false, reason: "invalid url" };
  }
  if (u.protocol === "http:") {
    // Plain http is blocked only when a caller explicitly forbids it
    // (local-AI runners and legacy callers rely on the permissive default).
    if (opts.allowHttp === false) return { ok: false, reason: "http protocol is not allowed" };
  } else if (u.protocol !== "https:") {
    return { ok: false, reason: "unsupported protocol" };
  }
  // Block basic auth credentials entirely — they invite log/redirect leaks.
  if (u.username || u.password) return { ok: false, reason: "embedded credentials are not allowed" };

  let hostname = u.hostname;
  if (hostname.startsWith("[") && hostname.endsWith("]")) hostname = hostname.slice(1, -1);
  hostname = hostname.toLowerCase();
  if (!hostname) return { ok: false, reason: "invalid host" };
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    return { ok: false, reason: "loopback or local network address" };
  }
  if (hostname === "metadata.google.internal" || hostname.endsWith(".internal")) {
    return { ok: false, reason: "cloud metadata endpoint" };
  }
  if (METADATA_HOSTS.has(hostname)) return { ok: false, reason: "cloud metadata endpoint" };

  const { ip, mapped } = unwrapMappedIpv4(hostname);
  const family = net.isIP(ip);
  if (family === 4 || (family === 6 && mapped)) {
    const res = classifyAddress(ip, opts);
    if (!res.ok) return { ok: false, reason: res.reason || "blocked address" };
    // The original hostname may be a mapped form — only allow it when the
    // embedded address passes under the same rules (already checked above).
    return { ok: true, normalizedUrl: u.toString() };
  }
  if (family === 6) {
    const res = classifyAddress(ip, opts);
    if (!res.ok) return { ok: false, reason: res.reason || "blocked address" };
    return { ok: true, normalizedUrl: u.toString() };
  }
  // Hostname is a domain — DNS resolution is performed by safeFetch, which
  // validates every resolved address and pins it for the connection.
  return { ok: true, normalizedUrl: u.toString() };
}

/** Resolve a hostname and validate EVERY returned address (SSRF). */
export async function resolveAndValidateHost(
  hostname: string,
  opts: SsrfCheckOptions = {},
  resolver?: (host: string) => Promise<string[]>
): Promise<{ ok: true; addresses: string[] } | { ok: false; reason: string }> {
  const bare = hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  const literal = unwrapMappedIpv4(bare);
  if (net.isIP(literal.ip)) {
    const res = classifyAddress(literal.ip, opts);
    if (!res.ok) return { ok: false, reason: res.reason || "blocked address" };
    return { ok: true, addresses: [literal.ip] };
  }
  if (bare === "localhost" || bare.endsWith(".localhost") || bare.endsWith(".local") || bare.endsWith(".internal")) {
    return { ok: false, reason: "loopback or local network address" };
  }
  let addresses: string[];
  try {
    addresses = resolver
      ? await resolver(bare)
      : (await dns.lookup(bare, { all: true, verbatim: true })).map((r) => r.address);
  } catch (err: any) {
    return { ok: false, reason: `dns lookup failed: ${err?.code || err?.message || "unknown"}` };
  }
  if (!addresses || addresses.length === 0) return { ok: false, reason: "dns lookup returned no addresses" };
  for (const addr of addresses) {
    const unwrapped = unwrapMappedIpv4(addr);
    const res = classifyAddress(unwrapped.ip, opts);
    if (!res.ok) {
      return { ok: false, reason: `resolved address blocked (${addr}): ${res.reason || "blocked address"}` };
    }
  }
  return { ok: true, addresses };
}

/**
 * Full check: syntax + DNS resolution + per-address validation of EVERY
 * resolved record (defeats a hostname whose DNS answer points at private or
 * metadata space). Async, matching the original API. For the actual network
 * connection use safeFetch, which additionally pins the validated address.
 */
export async function checkUpstreamUrl(
  rawUrl: string,
  opts: SsrfCheckOptions = {}
): Promise<{ ok: boolean; reason?: string; normalizedUrl?: string; addresses?: string[] }> {
  const syntax = checkUpstreamUrlSyntax(rawUrl, opts);
  if (!syntax.ok) return syntax;

  const u = new URL(String(rawUrl).trim());
  let hostname = u.hostname;
  if (hostname.startsWith("[") && hostname.endsWith("]")) hostname = hostname.slice(1, -1);

  const resolved = await resolveAndValidateHost(hostname, opts);
  if (resolved.ok === false) return { ok: false, reason: resolved.reason };
  return { ok: true, normalizedUrl: u.toString(), addresses: resolved.addresses };
}

/** Legacy helpers (pre-Phase-4 names): "not a publicly routable address". */
export function isPrivateIPv4(ip: string): boolean {
  return !classifyAddress(ip, { allowPrivate: false }).ok;
}

export function isPrivateAddress(ip: string): boolean {
  const { ip: unwrapped } = unwrapMappedIpv4(ip);
  return !classifyAddress(unwrapped, { allowPrivate: false }).ok;
}
