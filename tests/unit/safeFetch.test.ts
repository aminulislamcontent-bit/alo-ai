import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import type { AddressInfo } from "net";
import { safeFetch } from "../../src/core/security/safeFetch";
import { Scraper } from "../../src/core/search/Scraper";

/**
 * Phase 4 — SSRF-safe fetch:
 * - loopback/private blocked by default, allowed only with explicit flag
 * - unusual encodings (decimal/hex/octal IPv4, IPv4-mapped IPv6) refused
 * - link-local/metadata ALWAYS refused, even with allowPrivate
 * - every redirect hop re-validated
 * - DNS resolution happens exactly once per hop and is pinned for the
 *   connection (DNS-rebinding cannot swap the address after validation)
 */

interface Mock {
  server: http.Server;
  port: number;
  hits: Array<{ url: string; auth?: string }>;
}

async function startMock(handler: http.RequestListener): Promise<Mock> {
  const hits: Mock["hits"] = [];
  const server = http.createServer((req, res) => {
    hits.push({ url: req.url || "/", auth: req.headers.authorization });
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { server, port, hits };
}

const mocks: http.Server[] = [];
async function mock(handler: http.RequestListener): Promise<Mock> {
  const m = await startMock(handler);
  mocks.push(m.server);
  return m;
}

after(() => {
  for (const s of mocks) s.close();
});

describe("safeFetch SSRF rules", () => {
  it("refuses loopback targets by default", async () => {
    const m = await mock((_req, res) => res.end("ok"));
    await assert.rejects(() => safeFetch(`http://127.0.0.1:${m.port}/`), /Refused url: loopback/);
    assert.equal(m.hits.length, 0, "no socket should be opened for a refused target");
  });

  it("allows loopback only with the explicit allowPrivate flag (local-AI)", async () => {
    const m = await mock((_req, res) => res.end("local ai"));
    const res = await safeFetch(`http://127.0.0.1:${m.port}/`, { allowPrivate: true });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "local ai");
  });

  it("ALWAYS refuses link-local / metadata addresses, even with allowPrivate", async () => {
    for (const url of [
      "http://169.254.170.2/", // mission-required address
      "http://169.254.169.254/latest/meta-data/",
      "http://100.100.100.200/",
      "http://[fd00:ec2::254]/",
      "http://[fe80::1]/"
    ]) {
      await assert.rejects(() => safeFetch(url, { allowPrivate: true }), /Refused url:/, url);
    }
  });

  it("refuses multicast and reserved addresses even with allowPrivate", async () => {
    await assert.rejects(() => safeFetch("http://224.0.0.1/", { allowPrivate: true }), /Refused url:/);
    await assert.rejects(() => safeFetch("http://255.255.255.255/", { allowPrivate: true }), /Refused url:/);
  });

  it("refuses unusual IPv4 encodings (decimal, hex, octal) — WHATWG normalises them", async () => {
    for (const url of [
      "http://2130706433/", // 127.0.0.1 in decimal
      "http://0x7f000001/", // 127.0.0.1 in hex
      "http://0177.0.0.1/", // 127.0.0.1 in octal
      "http://0x7f.1/" // 127.0.0.1 in mixed hex
    ]) {
      await assert.rejects(() => safeFetch(url), /Refused url:/, url);
    }
  });

  it("refuses IPv4-mapped IPv6 forms of private/metadata addresses", async () => {
    await assert.rejects(() => safeFetch("http://[::ffff:169.254.169.254]/", { allowPrivate: true }), /Refused url:/);
    await assert.rejects(() => safeFetch("http://[::ffff:a9fe:a9fe]/", { allowPrivate: true }), /Refused url:/); // hex form
    await assert.rejects(() => safeFetch("http://[::ffff:127.0.0.1]/"), /Refused url:/);
    await assert.rejects(() => safeFetch("http://[::ffff:7f00:1]/"), /Refused url:/);
  });

  it("refuses non-http(s) schemes and embedded credentials", async () => {
    await assert.rejects(() => safeFetch("file:///etc/passwd"), /Refused url:/);
    await assert.rejects(() => safeFetch("ftp://example.com/x"), /Refused url:/);
    await assert.rejects(() => safeFetch("https://user:pass@example.com/"), /Refused url:/);
  });
});

describe("safeFetch DNS pinning (anti-rebinding)", () => {
  it("resolves exactly once per hop and pins the validated address", async () => {
    const m = await mock((_req, res) => res.end("pinned"));
    let resolverCalls = 0;
    const res = await safeFetch(`http://rebind.test:${m.port}/x`, {
      allowPrivate: true,
      resolver: async () => {
        resolverCalls++;
        // A rebinding attacker would answer differently on the NEXT lookup.
        // There is no next lookup: the first answer is pinned for connect.
        return ["127.0.0.1"];
      }
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "pinned");
    assert.equal(resolverCalls, 1, "DNS must be consulted exactly once per hop");
    assert.equal(m.hits.length, 1);
  });

  it("a changed DNS answer can never be used — connection uses the validated IP", async () => {
    // Validation resolves rebind.test to 127.0.0.1 (allowed with the flag).
    // If the implementation re-resolved before connecting, a hostile resolver
    // could return a different address; with pinning there is only ONE
    // resolution and the connection goes to that exact address.
    const m = await mock((_req, res) => res.end("first-answer-wins"));
    let calls = 0;
    const res = await safeFetch(`http://flip.test:${m.port}/`, {
      allowPrivate: true,
      resolver: async () => {
        calls++;
        return calls === 1 ? ["127.0.0.1"] : ["10.0.0.99"]; // would-be rebind
      }
    });
    assert.equal(await res.text(), "first-answer-wins");
    assert.equal(calls, 1);
    assert.equal(m.hits.length, 1, "request reached the pinned address");
  });
});

describe("safeFetch redirect revalidation", () => {
  it("re-validates every redirect hop and refuses a hop to metadata", async () => {
    const m = await mock((_req, res) => {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      res.end();
    });
    await assert.rejects(
      () => safeFetch(`http://127.0.0.1:${m.port}/evil`, { allowPrivate: true }),
      /Refused url:.*metadata/i
    );
  });

  it("refuses a redirect hop into a private range when not allowed", async () => {
    const m = await mock((_req, res) => {
      res.writeHead(302, { location: "http://10.0.0.5/internal" });
      res.end();
    });
    await assert.rejects(
      () => safeFetch(`http://127.0.0.1:${m.port}/evil`, { allowPrivate: false }),
      /Refused url:/
    );
  });

  it("follows legitimate same-privilege redirects (each hop re-checked)", async () => {
    const b = await mock((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("final");
    });
    const a = await mock((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${b.port}/done` });
      res.end();
    });
    const res = await safeFetch(`http://127.0.0.1:${a.port}/start`, { allowPrivate: true });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "final");
    assert.equal(b.hits.length, 1);
  });

  it("returns 508 instead of looping forever", async () => {
    let port = 0;
    const loop = await mock((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/again` });
      res.end();
    });
    port = loop.port;
    const res = await safeFetch(`http://127.0.0.1:${loop.port}/`, { allowPrivate: true, maxRedirects: 3 });
    assert.equal(res.status, 508);
  });

  it("strips Authorization when a redirect crosses to another host", async () => {
    const victim = await mock((_req, res) => {
      res.writeHead(200);
      res.end("victim");
    });
    const hop = await mock((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${victim.port}/steal` });
      res.end();
    });
    const res = await safeFetch(`http://127.0.0.1:${hop.port}/`, {
      allowPrivate: true,
      headers: { authorization: "Bearer super-secret", "x-api-key": "super-secret" }
    });
    assert.equal(res.status, 200);
    assert.equal(victim.hits.length, 1);
    assert.equal(victim.hits[0].auth, undefined, "credentials must not leak across hosts");
  });
});

describe("Scraper uses the SSRF-safe path (model-driven tool calls)", () => {
  it("refuses to scrape loopback/metadata targets", async () => {
    const out1 = await Scraper.scrape("http://127.0.0.1:9/");
    assert.match(out1, /Refused url|Scraping Error/, out1);
    const out2 = await Scraper.scrape("http://169.254.170.2/");
    assert.match(out2, /Refused url|Scraping Error/, out2);
  });
});
