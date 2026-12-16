import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveOfficialModelId } from "../../src/core/models/modelResolution";

/**
 * Phase 6 — model-id aliases must keep resolving (stable ALO contract).
 */

describe("model id aliases", () => {
  it("resolves the built-in aliases", () => {
    assert.equal(resolveOfficialModelId("llama-3.1-70b", "groq"), "llama-3.1-70b-versatile");
    assert.equal(resolveOfficialModelId("mistral-large", "mistral"), "mistral-large-latest");
    // Alias map applies to non-Gemini provider paths too (google's own path
    // trusts any id that already looks like `gemini-*` rather than rewriting it).
    assert.equal(resolveOfficialModelId("gemini-flash", "openai"), "gemini-2.0-flash");
    assert.equal(resolveOfficialModelId("gemini-pro", "openai"), "gemini-1.5-pro");
    // Identity alias still works
    assert.equal(resolveOfficialModelId("gpt-4o", "openai"), "gpt-4o");
    // On the google path, versioned-looking ids pass through untouched.
    assert.equal(resolveOfficialModelId("gemini-flash", "google"), "gemini-flash");
    assert.equal(resolveOfficialModelId("gemini-2.5-flash", "google"), "gemini-2.5-flash");
  });

  it("never fabricates a Gemini id it cannot confirm", () => {
    // Unknown non-gemini-prefixed id passes through untouched.
    assert.equal(resolveOfficialModelId("totally-unknown-model", "openai"), "totally-unknown-model");
    // Versioned-looking gemini ids are trusted as-is.
    assert.equal(resolveOfficialModelId("gemini-2.5-flash", "google"), "gemini-2.5-flash");
  });

  it("uses a discovered model when the requested alias cannot be confirmed", () => {
    const resolved = resolveOfficialModelId("some-legacy-name", "google", {
      discovered: ["gemini-2.0-flash-lite"]
    });
    assert.equal(resolved, "gemini-2.0-flash-lite");
  });
});
