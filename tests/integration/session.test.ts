import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, type TestServer } from "../helpers/server";

let server: TestServer;
before(async () => {
  server = await startTestServer();
});
after(async () => {
  await server.stop();
});

const url = (p: string) => `${server.baseUrl}${p}`;

describe("browser session authentication", () => {
  it("rejects a wrong admin token at the exchange", async () => {
    const res = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: "wrong-token-value" })
    });
    assert.equal(res.status, 401);
  });

  it("issues an HttpOnly, SameSite=Strict cookie for the correct token", async () => {
    const res = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    assert.equal(res.status, 200);
    const cookie = res.headers.get("set-cookie") || "";
    assert.match(cookie, /alo_admin_session=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
    assert.match(cookie, /Secure/i); // production mode
  });

  it("grants console access with the cookie and withholds it without", async () => {
    const exchange = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    const cookie = (exchange.headers.get("set-cookie") || "").split(";")[0];

    const allowed = await fetch(url("/api/workspace/files"), { headers: { cookie } });
    assert.equal(allowed.status, 200);

    const denied = await fetch(url("/api/workspace/files"));
    assert.equal(denied.status, 401);
  });

  it("does not accept a tampered session cookie", async () => {
    const exchange = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    const cookie = (exchange.headers.get("set-cookie") || "").split(";")[0];
    const [name, value] = cookie.split("=");
    const tampered = `${name}=${value.slice(0, -4)}beef`;
    const res = await fetch(url("/api/workspace/files"), { headers: { cookie: tampered } });
    assert.equal(res.status, 401);
  });

  it("reports session state without a cookie and after logout", async () => {
    const anonymous = await fetch(url("/api/session"));
    assert.equal(anonymous.status, 200);
    const anonBody = await anonymous.json();
    assert.equal(anonBody.authenticated, false);

    const exchange = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    const cookie = (exchange.headers.get("set-cookie") || "").split(";")[0];

    const withCookie = await fetch(url("/api/session"), { headers: { cookie } });
    assert.equal((await withCookie.json()).authenticated, true);

    const logout = await fetch(url("/api/session"), { method: "DELETE", headers: { cookie } });
    assert.equal(logout.status, 200);
    const clearedCookie = (logout.headers.get("set-cookie") || "").split(";")[0];
    const afterLogout = await fetch(url("/api/workspace/files"), { headers: { cookie: clearedCookie } });
    assert.equal(afterLogout.status, 401);
  });

  it("lets an authenticated session reach the gateway control plane", async () => {
    const exchange = await fetch(url("/api/session"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminToken: server.adminToken })
    });
    const cookie = (exchange.headers.get("set-cookie") || "").split(";")[0];
    const res = await fetch(url("/api/gateway/state"), { headers: { cookie } });
    assert.equal(res.status, 200);

    // An ALO API key still must not reach the control plane.
    const create = await fetch(url("/api/gateway/keys"), {
      method: "POST",
      headers: { "x-alo-admin-token": server.adminToken, "content-type": "application/json" },
      body: JSON.stringify({ name: "cp-key", scopes: ["admin"] })
    });
    const key = (await create.json()).plaintextKey as string;
    const withKey = await fetch(url("/api/gateway/state"), { headers: { authorization: `Bearer ${key}` } });
    assert.equal(withKey.status, 401);
  });
});

describe("CORS surface", () => {
  it("answers preflight on the public /v1 API", async () => {
    const res = await fetch(url("/v1/chat/completions"), {
      method: "OPTIONS",
      headers: { origin: "https://app.example.com", "access-control-request-method": "POST" }
    });
    assert.equal(res.status, 204);
    assert.ok(res.headers.get("access-control-allow-origin"));
  });

  it("does not open CORS on the internal /api surface", async () => {
    const res = await fetch(url("/api/gateway/state"), {
      method: "OPTIONS",
      headers: { origin: "https://evil.example.com", "access-control-request-method": "POST" }
    });
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });
});
