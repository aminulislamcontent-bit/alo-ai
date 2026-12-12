import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";

// Each describe gets its own server so one suite's request burst cannot exhaust
// the shared per-IP budget and mask the other suite's result.
let server: TestServer;
beforeEach(async () => {
  server = await startTestServer();
});
afterEach(async () => {
  await server.stop();
});

const url = (p: string) => `${server.baseUrl}${p}`;

describe("rate limiting", () => {
  it("throttles /api per client IP", async () => {
    // The limiter reads RATE_LIMIT_PER_MIN (default 200). Fire past the default.
    let saw429 = false;
    for (let i = 0; i < 260; i++) {
      const res = await fetch(url("/api/session"), { method: "GET" });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, "expected a 429 within 260 requests");
  });

  it("enforces a per-key RPM limit on /v1", async () => {
    const create = await fetch(url("/api/gateway/keys"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ name: "rpm-key", scopes: ["chat"], rpmLimit: 3 })
    });
    const created = await create.json();
    assert.equal(created.success, true, JSON.stringify(created));
    const key = created.plaintextKey as string;

    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await fetch(url("/v1/models"), { headers: { authorization: `Bearer ${key}` } });
      statuses.push(res.status);
    }
    assert.equal(statuses[0], 200);
    assert.equal(statuses.includes(429), true, `no 429 in ${statuses.join(",")}`);
    const limited = await fetch(url("/v1/models"), { headers: { authorization: `Bearer ${key}` } });
    const body = await limited.json();
    assert.equal(body.error.code, "alo_rpm_exceeded");
  });
});

describe("upload limits", () => {
  it("rejects an oversized upload with 413", async () => {
    const big = new Uint8Array(30 * 1024 * 1024); // above the 25 MB default
    const form = new FormData();
    form.append("file", new Blob([big], { type: "application/pdf" }), "big.pdf");
    const res = await fetch(url("/api/files/upload"), {
      method: "POST",
      headers: { "x-alo-admin-token": server.adminToken },
      body: form
    });
    assert.equal(res.status, 413, `expected 413, got ${res.status}`);
  });

  it("rejects an executable-style extension", async () => {
    const form = new FormData();
    form.append("file", new Blob(["MZ"], { type: "application/octet-stream" }), "malware.exe");
    const res = await fetch(url("/api/files/upload"), {
      method: "POST",
      headers: { "x-alo-admin-token": server.adminToken },
      body: form
    });
    assert.equal(res.status >= 400, true);
  });
});
