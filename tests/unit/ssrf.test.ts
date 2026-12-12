import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkUpstreamUrlSyntax,
  checkUpstreamUrl,
  isPrivateAddress,
  isPrivateIPv4
} from "../../src/core/security/ssrf";

describe("SSRF protection", () => {
  it("classifies private IPv4 ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.5.5", "169.254.169.254", "100.64.0.1"]) {
      assert.equal(isPrivateIPv4(ip), true, `${ip} should be private`);
    }
    assert.equal(isPrivateIPv4("8.8.8.8"), false);
  });

  it("classifies private IPv6 ranges", () => {
    for (const ip of ["::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateAddress(ip), true, `${ip} should be private`);
    }
    assert.equal(isPrivateAddress("2001:4860:4860::8888"), false);
  });

  it("rejects non-http schemes and embedded credentials", () => {
    assert.equal(checkUpstreamUrlSyntax("file:///etc/passwd").ok, false);
    assert.equal(checkUpstreamUrlSyntax("gopher://example.com").ok, false);
    assert.equal(checkUpstreamUrlSyntax("https://user:pass@example.com").ok, false);
  });

  it("rejects cloud metadata hosts even when allowPrivate is set", () => {
    assert.equal(checkUpstreamUrlSyntax("http://169.254.169.254/latest/meta-data/", { allowPrivate: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://metadata.google.internal/").ok, false);
  });

  it("rejects loopback/private literal IPs unless explicitly allowed", () => {
    assert.equal(checkUpstreamUrlSyntax("http://127.0.0.1:8080").ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://127.0.0.1:8080", { allowPrivate: true }).ok, true);
  });

  it("resolves DNS and rejects hostnames pointing at private space", async () => {
    const result = await checkUpstreamUrl("http://localhost:3000/v1");
    assert.equal(result.ok, false);
    assert.match(result.reason || "", /private|loopback/i);
  });

  it("accepts a normal public URL", async () => {
    const result = await checkUpstreamUrl("https://api.openai.com/v1/models");
    assert.equal(result.ok, true, result.reason);
  });
});
