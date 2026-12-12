import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { requireAdmin, verifyAdminToken, extractAdminToken, getAdminToken } from "../../src/core/security/auth";

const TOKEN = "unit-test-admin-token-abcdefabcdefabcdef";

function fakeReq(headers: Record<string, string> = {}): Request {
  return { headers } as unknown as Request;
}

function fakeRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body: unknown) => {
    res.body = body;
    return res;
  };
  return res as Response & { statusCode: number; body: any };
}

describe("admin authentication", () => {
  before(() => {
    process.env.ALO_ADMIN_TOKEN = TOKEN;
    process.env.NODE_ENV = "test";
  });

  it("accepts the configured token via header", () => {
    assert.equal(verifyAdminToken(TOKEN), true);
  });

  it("accepts the token as a bearer credential", () => {
    assert.equal(extractAdminToken(fakeReq({ authorization: `Bearer ${TOKEN}` })), TOKEN);
    assert.equal(extractAdminToken(fakeReq({ "x-alo-admin-token": TOKEN })), TOKEN);
  });

  it("rejects wrong, empty and truncated tokens", () => {
    assert.equal(verifyAdminToken("nope"), false);
    assert.equal(verifyAdminToken(""), false);
    assert.equal(verifyAdminToken(TOKEN.slice(0, -1)), false);
    assert.equal(verifyAdminToken(TOKEN + "x"), false);
  });

  it("blocks the request with 401 when the token is missing", () => {
    const res = fakeRes();
    let called = false;
    requireAdmin(fakeReq(), res, () => {
      called = true;
    });
    assert.equal(called, false);
    assert.equal(res.statusCode, 401);
    assert.match(res.body.error, /Unauthorized/i);
  });

  it("passes the request through with a valid token", () => {
    const res = fakeRes();
    let called = false;
    requireAdmin(fakeReq({ "x-alo-admin-token": TOKEN }), res, () => {
      called = true;
    });
    assert.equal(called, true);
  });

  it("fails closed with 503 when no admin token is configured in production", () => {
    const previous = process.env.ALO_ADMIN_TOKEN;
    const previousEnv = process.env.NODE_ENV;
    delete process.env.ALO_ADMIN_TOKEN;
    process.env.NODE_ENV = "production";
    const res = fakeRes();
    let called = false;
    requireAdmin(fakeReq({ "x-alo-admin-token": "anything" }), res, () => {
      called = true;
    });
    assert.equal(called, false);
    assert.equal(res.statusCode, 503);
    process.env.ALO_ADMIN_TOKEN = previous;
    process.env.NODE_ENV = previousEnv;
  });

  it("generates an ephemeral dev token outside production", () => {
    const previous = process.env.ALO_ADMIN_TOKEN;
    const previousEnv = process.env.NODE_ENV;
    delete process.env.ALO_ADMIN_TOKEN;
    process.env.NODE_ENV = "development";
    const devToken = getAdminToken();
    assert.ok(devToken && devToken.length >= 32);
    assert.equal(verifyAdminToken(devToken!), true);
    process.env.ALO_ADMIN_TOKEN = previous;
    process.env.NODE_ENV = previousEnv;
  });

  it("does not leak configured secrets in the 401 body", () => {
    const res = fakeRes();
    requireAdmin(fakeReq({ "x-alo-admin-token": "wrong" }), res, () => undefined);
    assert.equal(JSON.stringify(res.body).includes(TOKEN), false);
  });
});
