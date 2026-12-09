/**
 * Central secret redaction. Everything that writes to a log, an audit row, an
 * HTTP error payload or a diagnostics report must pass through here first.
 *
 * Kept dependency-free so both the gateway store and plain request loggers can
 * import it without creating cycles.
 */

const SECRET_PATTERNS: RegExp[] = [
  // Authorization headers
  /\bBearer\s+[A-Za-z0-9._\-+/=]{8,}/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi,
  // Known provider / ALO key formats
  /\balo-live-[A-Za-z0-9]{6,}/g,
  /\bsk-or-[A-Za-z0-9\-_]{6,}/g,
  /\bsk-proj-[A-Za-z0-9\-_]{6,}/g,
  /\bsk-[A-Za-z0-9\-_]{10,}/g,
  /\bgsk_[A-Za-z0-9]{8,}/g,
  /\bAIza[A-Za-z0-9\-_]{10,}/g,
  /\bnvapi-[A-Za-z0-9\-_]{8,}/g,
  /\bhf_[A-Za-z0-9]{8,}/g,
  /\bxai-[A-Za-z0-9\-_]{8,}/g,
  /\bcsk-[A-Za-z0-9\-_]{8,}/g
];

// query/form values whose key name implies a credential:  ?key=..., apiKey=..., token=...
const SENSITIVE_ASSIGNMENT = /([?&;\s]|^)((?:api[_-]?key|apikey|key|token|access[_-]?token|secret|password|authorization|bearer)[^=&\s]*)=([^&\s"']+)/gi;

export function redactSecretsInText(input: string | undefined | null): string {
  if (!input) return "";
  let out = String(input);
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  out = out.replace(SENSITIVE_ASSIGNMENT, (_m, prefix, name) => `${prefix}${name}=[REDACTED]`);
  return out;
}

/** Redacts any string value in a JSON-ish structure (used for audit payloads). */
export function redactDeep<T>(value: T, depth = 0): T {
  if (depth > 6) return value;
  if (typeof value === "string") return redactSecretsInText(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /key|secret|token|password|authorization/i.test(k)
        ? (v ? "[REDACTED]" : v)
        : redactDeep(v, depth + 1);
    }
    return out as unknown as T;
  }
  return value;
}

/** Log-safe URL: strips the query string entirely, keeping origin+path. */
export function safeUrlForLog(rawUrl: string): string {
  try {
    const u = new URL(rawUrl, "http://localhost");
    return `${u.pathname}${redactSecretsInText(u.search ? `?${u.searchParams.toString()}` : "")}`;
  } catch {
    return redactSecretsInText(String(rawUrl).split("?")[0]);
  }
}
