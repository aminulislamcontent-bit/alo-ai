import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCsp } from "../../src/core/security/csp";

/**
 * Phase 4 — CSP: separate development vs production policies; production
 * must not contain unsafe-eval or script-level unsafe-inline.
 */

function directive(csp: string, name: string): string {
  const part = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(`${name} `));
  return part ? part.slice(name.length + 1) : "";
}

describe("production CSP", () => {
  const csp = buildCsp("production");

  it("drops unsafe-eval everywhere", () => {
    assert.ok(!csp.includes("unsafe-eval"), csp);
  });

  it("drops unsafe-inline from script-src (keeps it only for style attributes)", () => {
    const script = directive(csp, "script-src");
    assert.ok(!script.includes("unsafe-inline"), script);
    assert.ok(!script.includes("unsafe-eval"), script);
    assert.ok(script.includes("'self'"));
    // Monaco is the only external script origin, pinned explicitly.
    assert.ok(script.includes("https://cdn.jsdelivr.net"), script);
    const style = directive(csp, "style-src");
    assert.ok(style.includes("'unsafe-inline'"), "React inline style attributes still need style-level inline");
  });

  it("restricts connect-src to self (all API calls are relative)", () => {
    assert.equal(directive(csp, "connect-src"), "'self'");
  });

  it("locks down frames, objects, base URIs and forms", () => {
    assert.equal(directive(csp, "frame-src"), "'none'");
    assert.equal(directive(csp, "object-src"), "'none'");
    assert.equal(directive(csp, "base-uri"), "'self'");
    assert.equal(directive(csp, "form-action"), "'self'");
    assert.equal(directive(csp, "frame-ancestors"), "'none'");
  });

  it("keeps google fonts origins for the stylesheet import", () => {
    assert.ok(directive(csp, "style-src").includes("https://fonts.googleapis.com"));
    assert.ok(directive(csp, "font-src").includes("https://fonts.gstatic.com"));
  });

  it("keeps default-src tight", () => {
    assert.equal(directive(csp, "default-src"), "'self'");
  });
});

describe("development CSP", () => {
  const csp = buildCsp("development");

  it("keeps eval and inline script for Vite/HMR", () => {
    const script = directive(csp, "script-src");
    assert.ok(script.includes("'unsafe-eval'"));
    assert.ok(script.includes("'unsafe-inline'"));
  });

  it("allows websocket origins for the dev server", () => {
    const connect = directive(csp, "connect-src");
    assert.ok(connect.includes("ws:"), connect);
    assert.ok(connect.includes("wss:"), connect);
  });

  it("still locks frames/objects/base-uri even in dev", () => {
    assert.equal(directive(csp, "frame-src"), "'none'");
    assert.equal(directive(csp, "object-src"), "'none'");
    assert.equal(directive(csp, "base-uri"), "'self'");
  });

  it("differs from the production policy", () => {
    assert.notEqual(buildCsp("development"), buildCsp("production"));
  });
});
