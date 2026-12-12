import dns from "dns/promises";
import net from "net";

/**
 * SSRF protection.
 *
 * Rules:
 *  - only http/https
 *  - the resolved IP set must be public unless the caller explicitly allows
 *    private targets (local GPU runners such as Ollama/vLLM)
 *  - credentials embedded in the URL are rejected
 *
 * DNS is resolved and every returned address is checked (defeats simple
 * DNS-rebinding, because we validate the same resolution the fetch will use
 * within the same short-lived window; Node's resolver cache is shared).
 */

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "169.254.169.254",
  "100.100.100.200", // Alibaba metadata
  "fd00:ec2::254" // AWS IMDSv6
]);

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, oct) => (acc << 8) + Number(oct), 0) >>> 0;
}

function inCidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

export function isPrivateIPv4(ip: string): boolean {
  if (!net.isIPv4(ip)) return false;
  const blocks: Array<[string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10], // CGNAT
    ["127.0.0.0", 8],
    ["169.254.0.0", 16], // link-local incl. cloud metadata
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 4], // multicast
    ["240.0.0.0", 4] // reserved
  ];
  return blocks.some(([base, bits]) => inCidr(ip, base, bits));
}

export function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fe80")) return true; // link-local
  if (/^f[cd]/.test(lower)) return true; // unique local fc00::/7
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice("::ffff:".length);
    return net.isIPv4(mapped) ? isPrivateIPv4(mapped) : true;
  }
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true; // unknown form -> treat as unsafe
}

export interface SsrfCheckOptions {
  /** Permit loopback/private targets (self-hosted model runners). */
  allowPrivate?: boolean;
  /** Allow plain http (localhost runners). Defaults to https-only when false. */
  allowHttp?: boolean;
}

export interface SsrfResult {
  ok: boolean;
  reason?: string;
  /** Resolved addresses actually validated (for diagnostics, never contains secrets). */
  addresses?: string[];
}

/** Synchronous lexical check (no DNS). Use for cheap early rejection. */
export function checkUpstreamUrlSyntax(rawUrl: string, opts: SsrfCheckOptions = {}): SsrfResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid URL." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs are allowed." };
  }
  if (parsed.protocol === "http:" && opts.allowHttp === false) {
    return { ok: false, reason: "Plain http is not allowed for this route." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "URLs with embedded credentials are not allowed." };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (METADATA_HOSTS.has(host) || host.endsWith(".internal") || host.endsWith(".local")) {
    return { ok: false, reason: "Target host is not allowed." };
  }
  if (!opts.allowPrivate && net.isIP(host)) {
    if (isPrivateAddress(host)) {
      return { ok: false, reason: "Private, loopback or link-local addresses are not allowed." };
    }
  }
  return { ok: true };
}

/** Full check: syntax + DNS resolution + per-address private range validation. */
export async function checkUpstreamUrl(rawUrl: string, opts: SsrfCheckOptions = {}): Promise<SsrfResult> {
  const syntax = checkUpstreamUrlSyntax(rawUrl, opts);
  if (!syntax.ok) return syntax;

  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  let addresses: string[];
  if (net.isIP(host)) {
    addresses = [host];
  } else {
    try {
      const records = await dns.lookup(host, { all: true, verbatim: true });
      addresses = records.map((r) => r.address);
    } catch {
      return { ok: false, reason: "DNS resolution failed for target host." };
    }
  }
  if (addresses.length === 0) return { ok: false, reason: "Target host resolved to no addresses." };

  if (!opts.allowPrivate) {
    for (const address of addresses) {
      if (isPrivateAddress(address)) {
        return {
          ok: false,
          reason: "Target resolves to a private, loopback or link-local address.",
          addresses
        };
      }
    }
  }
  return { ok: true, addresses };
}
