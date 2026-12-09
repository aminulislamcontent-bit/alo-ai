/**
 * Single authoritative model-name resolution for provider calls.
 *
 * The previous implementation mapped friendly names onto canary IDs that do not
 * exist upstream (gemini-4-hydrogen / gemini-3.1-flash-lite / gemini-4-neon), so
 * every Google call 404'd for real users. Resolution now:
 *   1. keeps the requested id verbatim when it is already a provider model id,
 *   2. uses a small table of genuine, long-lived aliases for other providers,
 *   3. defers to live discovery (discoverProviderModels) when an alias cannot be
 *      mapped confidently — callers pass the discovered list in.
 */

/** Real, currently published Gemini model ids accepted as-is. */
const KNOWN_GEMINI_IDS = new Set([
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-1.5-flash",
  "gemini-1.5-pro"
]);

/** Friendly alias -> real id, only where the id is a stable published model. */
const ALIASES: Record<string, string> = {
  "gemini-flash": "gemini-2.0-flash",
  "gemini-pro": "gemini-1.5-pro",
  "gpt-4o": "gpt-4o",
  "llama-3.1-70b": "llama-3.1-70b-versatile",
  "mistral-large": "mistral-large-latest"
};

export interface ResolveModelOptions {
  /** Models actually returned by the provider's /models endpoint, if known. */
  discovered?: string[];
}

/**
 * Returns the model id to send upstream. Never fabricates an id: if a Gemini
 * model is requested that we cannot confirm, the caller receives the requested
 * id (or the first discovered Gemini model) rather than a made-up name.
 */
export function resolveOfficialModelId(
  requestedId: string,
  providerId: string,
  options: ResolveModelOptions = {}
): string {
  const requested = (requestedId || "").trim();
  const discovered = options.discovered || [];

  if (providerId === "google") {
    if (KNOWN_GEMINI_IDS.has(requested)) return requested;
    if (requested.startsWith("gemini-")) {
      // Looks like a real versioned id ("gemini-2.5-flash"): trust it.
      return requested;
    }
    const alias = ALIASES[requested];
    if (alias && KNOWN_GEMINI_IDS.has(alias)) return alias;
    const fromDiscovery =
      discovered.find((m) => m.includes("flash")) || discovered[0];
    return fromDiscovery || REASONING_SAFE_GEMINI_DEFAULT;
  }

  if (ALIASES[requested]) return ALIASES[requested];
  return requested;
}

/**
 * Last-resort Gemini default. This is a real, generally available model id, and
 * it is only used when neither the request nor discovery produced anything.
 */
export const REASONING_SAFE_GEMINI_DEFAULT = "gemini-2.0-flash";
