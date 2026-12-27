import { outboundFetch } from "../security/outboundTransport";

/**
 * Free-provider discovery scout.
 *
 * Free tiers appear and disappear constantly, so the rotation loop needs
 * eyes: this module searches GitHub (via the pinned outbound transport)
 * for currently popular free LLM / API-gateway repositories and returns
 * them as *candidates*. It never registers providers, never stores keys,
 * and never returns credentials — an operator reviews a candidate and
 * wires it deliberately (providerRegistry spec + encrypted vault account
 * with a quota window) before it can join the loop. The optional
 * GITHUB_TOKEN is read from server env by the caller and only ever sent
 * as a header to api.github.com.
 */

export interface FreeProviderCandidate {
  fullName: string;
  htmlUrl: string;
  description: string;
  stars: number;
  forks: number;
  language?: string;
  topics: string[];
  license?: string;
  createdAt?: string;
  pushedAt?: string;
  updatedAt?: string;
  archived: boolean;
}

export type DiscoveryFetchFn = (
  url: string,
  init?: { headers?: Record<string, string> }
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const defaultFetch: DiscoveryFetchFn = async (url, init) => {
  const res = await outboundFetch(url, { headers: init?.headers, timeoutMs: 30_000 });
  return { ok: res.ok, status: res.status, json: () => res.json() };
};

export const DEFAULT_DISCOVERY_QUERIES: string[] = [
  "free llm api stars:>100 archived:false fork:false",
  "\"openai-compatible\" gateway stars:>100 archived:false fork:false",
  "topic:llm-gateway stars:>50 archived:false fork:false",
  "topic:free-llm archived:false fork:false",
  "\"llm router\" fallback stars:>100 archived:false fork:false"
];

export async function discoverFreeProviderCandidates(options?: {
  queries?: string[];
  perQuery?: number;
  token?: string;
  fetchFn?: DiscoveryFetchFn;
  signal?: AbortSignal;
}): Promise<{ candidates: FreeProviderCandidate[]; queriesRun: string[]; fetchedAt: string }> {
  const fetchFn = options?.fetchFn || defaultFetch;
  const perQuery = Math.min(Math.max(Math.floor(Number(options?.perQuery) || 10), 1), 30);
  const queries = (options?.queries?.length ? options.queries : DEFAULT_DISCOVERY_QUERIES).slice(0, 10);

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "alo-ai-free-provider-discovery/1.0"
  };
  const token = options?.token?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;

  const byRepo = new Map<string, FreeProviderCandidate>();
  const queriesRun: string[] = [];

  for (const q of queries) {
    if (options?.signal?.aborted) break;
    queriesRun.push(q);
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
      q
    )}&sort=stars&order=desc&per_page=${perQuery}`;

    let res: { ok: boolean; status: number; json: () => Promise<unknown> };
    try {
      res = await fetchFn(url, { headers });
    } catch (err) {
      throw new Error(
        `GitHub discovery search failed for query "${q}": ${err instanceof Error ? err.message : "network error"}`
      );
    }
    if (!res.ok) {
      throw new Error(`GitHub discovery search failed with HTTP ${res.status} for query "${q}".`);
    }

    const payload = (await res.json().catch(() => null)) as { items?: any[] } | null;
    const items = Array.isArray(payload?.items) ? payload.items : [];
    for (const item of items) {
      if (!item || typeof item.full_name !== "string" || item.archived || item.fork) continue;
      const fullName = item.full_name as string;
      const key = fullName.toLowerCase();
      if (byRepo.has(key)) continue;
      byRepo.set(key, {
        fullName,
        htmlUrl: typeof item.html_url === "string" ? item.html_url : `https://github.com/${fullName}`,
        description: typeof item.description === "string" ? item.description : "",
        stars: Number(item.stargazers_count) || 0,
        forks: Number(item.forks_count) || 0,
        language: typeof item.language === "string" ? item.language : undefined,
        topics: Array.isArray(item.topics) ? item.topics.filter((t: any) => typeof t === "string") : [],
        license:
          item.license && typeof item.license === "object"
            ? (item.license as any).spdx_id || undefined
            : undefined,
        createdAt: typeof item.created_at === "string" ? item.created_at : undefined,
        pushedAt: typeof item.pushed_at === "string" ? item.pushed_at : undefined,
        updatedAt: typeof item.updated_at === "string" ? item.updated_at : undefined,
        archived: false
      });
    }
  }

  const candidates = [...byRepo.values()].sort((a, b) => b.stars - a.stars);
  return { candidates, queriesRun, fetchedAt: new Date().toISOString() };
}

/** Drops candidates whose repo is already known (after lowercasing). */
export function filterKnownCandidates(
  candidates: FreeProviderCandidate[],
  knownFullNames: Iterable<string>
): FreeProviderCandidate[] {
  const known = new Set([...knownFullNames].map((s) => s.toLowerCase()));
  return candidates.filter((c) => !known.has(c.fullName.toLowerCase()));
}
