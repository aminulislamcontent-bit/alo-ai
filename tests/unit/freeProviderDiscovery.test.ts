import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  discoverFreeProviderCandidates,
  filterKnownCandidates,
  type DiscoveryFetchFn
} from "../../src/core/gateway/freeProviderDiscovery";

function fakeFetch(responses: Record<string, { status: number; body: unknown }>): DiscoveryFetchFn {
  return async (url) => {
    const q = new URL(url).searchParams.get("q") || "";
    const hit = responses[q];
    if (!hit) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: hit.status >= 200 && hit.status < 300, status: hit.status, json: async () => hit.body };
  };
}

const item = (fullName: string, stars: number, extra: Record<string, unknown> = {}) => ({
  full_name: fullName,
  html_url: `https://github.com/${fullName}`,
  description: `${fullName} desc`,
  stargazers_count: stars,
  forks_count: 1,
  language: "TypeScript",
  topics: ["llm"],
  license: { spdx_id: "MIT" },
  created_at: "2026-01-01T00:00:00Z",
  pushed_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-02T00:00:00Z",
  archived: false,
  fork: false,
  ...extra
});

describe("free provider discovery scout", () => {
  it("maps, dedupes across queries, drops archived/forks, sorts by stars", async () => {
    const fetchFn = fakeFetch({
      q1: {
        status: 200,
        body: {
          items: [
            item("acme/free-gateway", 900),
            item("old/archived-one", 5000, { archived: true }),
            item("fork/copy", 3000, { fork: true })
          ]
        }
      },
      q2: {
        status: 200,
        body: { items: [item("ACME/free-gateway", 900), item("beta/router", 1200)] }
      }
    });

    const { candidates, queriesRun } = await discoverFreeProviderCandidates({
      queries: ["q1", "q2"],
      fetchFn
    });

    assert.deepEqual(queriesRun, ["q1", "q2"]);
    assert.deepEqual(
      candidates.map((c) => c.fullName),
      ["beta/router", "acme/free-gateway"]
    );
    assert.equal(candidates[0].stars, 1200);
    assert.equal(candidates[0].license, "MIT");
    assert.equal(candidates[0].archived, false);
  });

  it("sends the token only as a header and never leaks it into errors", async () => {
    let seenAuth: string | undefined;
    const fetchFn: DiscoveryFetchFn = async (_url, init) => {
      seenAuth = init?.headers?.Authorization;
      return { ok: false, status: 403, json: async () => ({}) };
    };

    await assert.rejects(
      () => discoverFreeProviderCandidates({ queries: ["boom"], token: "ghp_SECRETVALUE", fetchFn }),
      (err: any) => {
        assert.match(String(err.message), /HTTP 403/);
        assert.ok(!String(err.message).includes("SECRETVALUE"), "token must not appear in errors");
        return true;
      }
    );
    assert.equal(seenAuth, "Bearer ghp_SECRETVALUE");
  });

  it("filters already-known repositories case-insensitively", async () => {
    const fetchFn = fakeFetch({
      q: { status: 200, body: { items: [item("acme/free-gateway", 10), item("beta/router", 20)] } }
    });
    const { candidates } = await discoverFreeProviderCandidates({ queries: ["q"], fetchFn });
    const fresh = filterKnownCandidates(candidates, ["ACME/Free-Gateway"]);
    assert.deepEqual(
      fresh.map((c) => c.fullName),
      ["beta/router"]
    );
  });

  it("is registered as a tool so agents can scout candidates on demand", async () => {
    const { getToolRegistry } = await import("../../src/core/tools/toolRegistry");
    const registry = await getToolRegistry();
    const tool = registry["discover_free_providers_tool"];
    assert.ok(tool, "discover_free_providers_tool must be registered");
    assert.match(tool.description, /Candidates only/);
    assert.match(tool.description, /auto-registered/);
  });
});
