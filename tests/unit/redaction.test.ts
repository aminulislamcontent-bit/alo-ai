import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactSecretsInText, redactDeep, safeUrlForLog } from "../../src/core/security/redact";

describe("secret redaction", () => {
  it("redacts ALO keys, provider keys and bearer tokens", () => {
    const input = [
      "ALO key alo-live-abcdef1234567890",
      "openrouter sk-or-v1-abcdef1234567890",
      "openai sk-proj-abcdefghijklmnop",
      "groq gsk_abcdefghijklmno",
      "google AIzaSyA1234567890abcdef",
      "nvidia nvapi-abcdef123456",
      "hf hf_abcdefghijklmno",
      "header Bearer abcdefghijklmno"
    ].join(" | ");
    const out = redactSecretsInText(input);
    for (const secret of [
      "alo-live-abcdef1234567890",
      "sk-or-v1-abcdef1234567890",
      "gsk_abcdefghijklmno",
      "AIzaSyA1234567890abcdef",
      "nvapi-abcdef123456",
      "hf_abcdefghijklmno",
      "Bearer abcdefghijklmno"
    ]) {
      assert.equal(out.includes(secret), false, `leaked: ${secret}`);
    }
    assert.ok(out.includes("[REDACTED]"));
  });

  it("redacts credentials carried in query strings", () => {
    const out = redactSecretsInText("/v1/models?key=alo-live-secretvalue&foo=bar");
    assert.equal(out.includes("secretvalue"), false);
    assert.ok(out.includes("foo=bar"));
  });

  it("strips query strings from logged URLs", () => {
    const logged = safeUrlForLog("https://api.alolabs.net/v1/models?key=alo-live-secret&x=1");
    assert.equal(logged.includes("alo-live-secret"), false);
  });

  it("redacts structured payloads by key name", () => {
    const out = redactDeep({ apiKey: "abc", nested: { authorization: "Bearer zzz", safe: "keep" } });
    assert.equal(out.apiKey, "[REDACTED]");
    assert.equal(out.nested.authorization, "[REDACTED]");
    assert.equal(out.nested.safe, "keep");
  });

  it("never throws on empty input", () => {
    assert.equal(redactSecretsInText(""), "");
    assert.equal(redactSecretsInText(undefined), "");
  });
});
