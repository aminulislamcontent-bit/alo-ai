import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { isPathInside, resolveContainedPath, safeFileName } from "../../src/core/security/paths";

describe("path containment", () => {
  let root: string;
  let sibling: string;

  before(() => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "alo-paths-"));
    root = path.join(base, "workspace");
    sibling = path.join(base, "workspace-backup"); // shares the prefix on purpose
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(root, "src", "ok.txt"), "inside");
    fs.writeFileSync(path.join(sibling, "secret.txt"), "sibling secret");
    fs.symlinkSync(sibling, path.join(root, "escape-link"));
  });

  it("accepts a real file inside the root", () => {
    const resolved = resolveContainedPath(root, "src/ok.txt");
    assert.ok(resolved);
    assert.equal(fs.readFileSync(resolved!, "utf-8"), "inside");
  });

  it("rejects ../../../etc/passwd style traversal", () => {
    assert.equal(resolveContainedPath(root, "../../../etc/passwd"), null);
  });

  it("rejects a sibling directory that shares the root's name prefix", () => {
    // The original startsWith() check accepted this exact path.
    assert.equal(resolveContainedPath(root, "../workspace-backup/secret.txt"), null);
    assert.equal(isPathInside(root, sibling), false);
  });

  it("rejects escaping through a symlinked directory", () => {
    assert.equal(resolveContainedPath(root, "escape-link/secret.txt"), null);
  });

  it("allows creating a new file inside the root but not outside", () => {
    assert.ok(resolveContainedPath(root, "new/dir/file.txt", { mustExist: false }));
    assert.equal(resolveContainedPath(root, "../escaped.txt", { mustExist: false }), null);
  });

  it("rejects NUL bytes and empty paths", () => {
    assert.equal(resolveContainedPath(root, "a\0b"), null);
    assert.equal(resolveContainedPath(root, "   "), null);
  });

  it("sanitizes download filenames", () => {
    assert.equal(safeFileName("../../etc/passwd"), "passwd");
    assert.equal(safeFileName(".env"), "env");
    assert.equal(safeFileName(""), "file");
  });
});
