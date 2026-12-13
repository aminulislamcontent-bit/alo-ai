import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkUpstreamUrlSyntax,
  checkUpstreamUrl,
  isPrivateAddress,
  isPrivateIPv4,
  resolveAndValidateHost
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

describe("SSRF Phase 4: always-blocked ranges and unusual encodings", () => {
  it("blocks link-local/metadata even when allowPrivate is true (local-AI flag)", () => {
    for (const ip of ["169.254.170.2", "169.254.169.254", "100.100.100.200", "192.0.0.192"]) {
      const r = checkUpstreamUrlSyntax(`http://${ip}/`, { allowPrivate: true, allowHttp: true });
      assert.equal(r.ok, false, `${ip} must stay blocked with allowPrivate`);
      assert.equal(r.ok || /metadata|link-local|IETF/.test(r.reason || ""), true);
    }
  });

  it("blocks IPv6 link-local and multicast even with allowPrivate", () => {
    for (const ip of ["[fe80::1]", "[ff02::1]", "[fd00:ec2::254]"]) {
      const r = checkUpstreamUrlSyntax(`http://${ip}/`, { allowPrivate: true, allowHttp: true });
      assert.equal(r.ok, false, `${ip} must stay blocked with allowPrivate`);
    }
  });

  it("blocks CGNAT range (cloud metadata neighbours)", () => {
    assert.equal(checkUpstreamUrlSyntax("http://100.64.0.1/", { allowHttp: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://100.100.100.200/", { allowPrivate: true, allowHttp: true }).ok, false);
  });

  it("normalises unusual IPv4 encodings to dotted-quad before classification", () => {
    for (const url of [
      "http://2130706433/", // decimal -> 127.0.0.1
      "http://0x7f000001/", // hex -> 127.0.0.1
      "http://0177.0.0.1/", // octal -> 127.0.0.1
      "http://0x7f.1/" // mixed -> 127.0.0.1
    ]) {
      const r = checkUpstreamUrlSyntax(url, { allowHttp: true });
      assert.equal(r.ok, false, `${url} should normalise to loopback and be refused`);
      assert.match(r.reason || "", /loopback/);
    }
  });

  it("unwraps IPv4-mapped IPv6 (dotted and hex forms)", () => {
    // Dotted form
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:169.254.169.254]/", { allowPrivate: true, allowHttp: true }).ok, false);
    // Hex form ::ffff:a9fe:a9fe == 169.254.169.254
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:a9fe:a9fe]/", { allowPrivate: true, allowHttp: true }).ok, false);
    // Loopback mapped needs the private flag
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:127.0.0.1]/", { allowHttp: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:7f00:1]/", { allowHttp: true }).ok, false);
    assert.equal(checkUpstreamUrlSyntax("http://[::ffff:127.0.0.1]/", { allowPrivate: true, allowHttp: true }).ok, true);
  });

  it("resolveAndValidateHost validates every resolved address", async () => {
    const blocked = await resolveAndValidateHost("evil.example", { allowPrivate: false }, async () => [
      "93.184.216.34",
      "127.0.0.1"
    ]);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.match(blocked.reason, /127\.0\.0\.1/);

    const ok = await resolveAndValidateHost("good.example", { allowPrivate: false }, async () => ["93.184.216.34"]);
    assert.equal(ok.ok, true);
  });

  it("rejects local-sounding hostnames before any DNS lookup", async () => {
    for (const host of ["localhost", "foo.localhost", "printer.local", "db.internal", "metadata.google.internal"]) {
      const r = await resolveAndValidateHost(host, { allowPrivate: true }, async () => {
        throw new Error("resolver must not be consulted for local names");
      });
      assert.equal(r.ok, false, host);
    }
  });
});
