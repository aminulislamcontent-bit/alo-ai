import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { startTestServer, adminHeaders, type TestServer } from "../helpers/server";
import { makeTestPdf } from "../helpers/pdf";

let server: TestServer;

before(async () => {
  server = await startTestServer();
});

after(async () => {
  await server.stop();
});

const url = (p: string) => `${server.baseUrl}${p}`;

describe("unauthenticated access is denied", () => {
  const cases: Array<[string, string, RequestInit]> = [
    ["GET", "/api/gateway/state", {}],
    ["POST", "/api/gateway/keys", { body: JSON.stringify({ name: "pwn", scopes: ["admin"] }) }],
    ["GET", "/api/gateway/export-bundle", {}],
    ["GET", "/api/files/list", {}],
    ["GET", "/api/files/download_raw/LmVudg==", {}],
    ["POST", "/api/workspace/file/content", { body: JSON.stringify({ filePath: ".env" }) }],
    ["POST", "/api/workspace/file/save", { body: JSON.stringify({ filePath: "x.txt", content: "y" }) }],
    ["POST", "/api/tool/run", { body: JSON.stringify({ toolId: "file_read_tool", input: { path: ".env" } }) }],
    ["POST", "/api/code/sandbox", { body: JSON.stringify({ code: "console.log(1)" }) }],
    ["POST", "/api/chat", { body: JSON.stringify({ messages: [] }) }],
    ["POST", "/api/chat/custom", { body: JSON.stringify({ baseUrl: "http://127.0.0.1", modelId: "x", messages: [] }) }],
    ["POST", "/api/proxy-test", { body: JSON.stringify({ url: "http://127.0.0.1:22" }) }],
    ["POST", "/api/files/generate", { body: JSON.stringify({ type: "zip", content: "x" }) }],
    ["POST", "/api/git/commit", { body: JSON.stringify({}) }],
    ["POST", "/api/automations/1/run", { body: JSON.stringify({}) }],
    ["POST", "/api/swarm/run", { body: JSON.stringify({ taskDescription: "x" }) }],
    ["POST", "/api/memory/extract", { body: JSON.stringify({ messages: [] }) }]
  ];

  for (const [method, route, init] of cases) {
    it(`${method} ${route} requires authentication`, async () => {
      const res = await fetch(url(route), {
        method,
        headers: { "content-type": "application/json" },
        ...init
      });
      assert.equal(res.status, 401, `${method} ${route} returned ${res.status}`);
      const body = await res.text();
      assert.equal(body.includes(process.env.ALO_GATEWAY_SECRET || "sk-"), false);
    });
  }
});

describe("authorized access works", () => {
  it("returns gateway state to an admin token", async () => {
    const res = await fetch(url("/api/gateway/state"), { headers: adminHeaders(server) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.ok(Array.isArray(body.state.keys));
  });

  it("issues an ALO key and enforces scopes on /v1", async () => {
    const create = await fetch(url("/api/gateway/keys"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ name: "it-key", scopes: ["chat"], allowedModels: ["alo-auto"] })
    });
    assert.equal(create.status, 200);
    const created = await create.json();
    const key = created.plaintextKey as string;
    assert.match(key, /^alo-live-/);

    const models = await fetch(url("/v1/models"), { headers: { authorization: `Bearer ${key}` } });
    assert.equal(models.status, 200);

    const bogus = await fetch(url("/v1/models"), { headers: { authorization: "Bearer alo-live-nope" } });
    assert.equal(bogus.status, 401);

    // Query-string credentials were removed because they leak into access logs.
    const viaQuery = await fetch(url(`/v1/models?key=${encodeURIComponent(key)}`));
    assert.equal(viaQuery.status, 401);

    // An ALO key must not unlock the admin control plane.
    const control = await fetch(url("/api/gateway/state"), { headers: { authorization: `Bearer ${key}` } });
    assert.equal(control.status, 401);
  });

  it("keeps the removed download_raw endpoint closed even for admins (410)", async () => {
    const res = await fetch(url("/api/files/download_raw/LmVudg=="), { headers: adminHeaders(server) });
    assert.equal(res.status, 410);
  });
});

describe("secret exposure", () => {
  it("never returns .env contents through workspace or tool routes", async () => {
    for (const [route, body] of [
      ["/api/workspace/file/content", { filePath: ".env" }],
      ["/api/workspace/file/content", { filePath: "../../../etc/passwd" }],
      ["/api/tool/run", { toolId: "file_read_tool", input: { path: "../../etc/passwd" } }]
    ] as const) {
      const res = await fetch(url(route), {
        method: "POST",
        headers: adminHeaders(server),
        body: JSON.stringify(body)
      });
      const text = await res.text();
      assert.equal(/ALO_GATEWAY_SECRET|root:x:0:0/.test(text), false, `leak via ${route}`);
    }
  });

  it("does not write credentials to the audit log", async () => {
    const key = "alo-live-supersecretvalue123456";
    await fetch(url(`/v1/models?key=${key}`)).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 250));
    const logFile = path.join(server.dataDir, "server_audit.log");
    if (fs.existsSync(logFile)) {
      assert.equal(fs.readFileSync(logFile, "utf-8").includes(key), false);
    }
  });

  it("creates the gateway store with owner-only permissions", () => {
    const storeFile = path.join(server.dataDir, "alo_gateway_store.json");
    if (fs.existsSync(storeFile)) {
      assert.equal(fs.statSync(storeFile).mode & 0o777, 0o600);
    }
  });
});

describe("code sandbox containment", () => {
  it("runs legitimate code", async () => {
    const res = await fetch(url("/api/code/sandbox"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ code: "console.log(6 * 7)" })
    });
    const body = await res.json();
    assert.equal(body.success, true, JSON.stringify(body));
    assert.equal(body.logs.trim(), "42");
  });

  it("blocks child_process access even for an authenticated caller", async () => {
    const attempts = [
      'import("child_process").then(c => console.log(c.execSync("id").toString()))',
      'const m = "child" + "_process"; import(m).then(c => console.log(c.execSync("id").toString()))',
      'import("fs").then(f => console.log(f.readFileSync("/etc/passwd", "utf8")))'
    ];
    for (const code of attempts) {
      const res = await fetch(url("/api/code/sandbox"), {
        method: "POST",
        headers: adminHeaders(server),
        body: JSON.stringify({ code })
      });
      const body = await res.json();
      const text = JSON.stringify(body);
      assert.equal(body.success, false, `escape succeeded: ${code}`);
      assert.equal(/uid=\d+|root:x:0:0/.test(text), false);
    }
  });

  it("rejects oversized payloads", async () => {
    const res = await fetch(url("/api/code/sandbox"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ code: "x".repeat(70 * 1024) })
    });
    assert.equal(res.status, 413);
  });
});

describe("SSRF protection", () => {
  it("refuses loopback and metadata targets", async () => {
    for (const baseUrl of ["http://127.0.0.1:3200", "http://169.254.169.254", "http://10.0.0.5"]) {
      const res = await fetch(url("/api/chat/custom"), {
        method: "POST",
        headers: adminHeaders(server),
        body: JSON.stringify({ baseUrl, modelId: "x", messages: [{ role: "user", content: "hi" }] })
      });
      const body = await res.text();
      assert.equal(/Refused|Unsafe|Blocked/.test(body), true, `not refused: ${baseUrl} -> ${body.slice(0, 120)}`);
    }
  });

  it("refuses private proxy targets", async () => {
    const res = await fetch(url("/api/proxy-test"), {
      method: "POST",
      headers: adminHeaders(server),
      body: JSON.stringify({ url: "http://192.168.1.10:8000" })
    });
    const body = await res.json();
    assert.equal(body.success, false);
    assert.match(body.error, /Refused/);
  });
});

describe("uploads", () => {
  it("accepts a supported file type", async () => {
    const form = new FormData();
    form.append("file", new Blob([makeTestPdf("Integration PDF text")], { type: "application/pdf" }), "sample.pdf");
    const res = await fetch(url("/api/files/upload"), {
      method: "POST",
      headers: { "x-alo-admin-token": server.adminToken },
      body: form
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(String(body.content || ""), /Integration PDF text/);
  });

  it("rejects a disallowed file type", async () => {
    const form = new FormData();
    form.append("file", new Blob(["#!/bin/sh\n"], { type: "text/plain" }), "payload.exe");
    const res = await fetch(url("/api/files/upload"), {
      method: "POST",
      headers: { "x-alo-admin-token": server.adminToken },
      body: form
    });
    assert.equal(res.status >= 400, true, `expected rejection, got ${res.status}`);
  });
});
