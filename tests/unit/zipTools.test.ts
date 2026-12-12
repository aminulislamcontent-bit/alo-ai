import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import JSZip from "jszip";

/**
 * These tools previously used adm-zip, which carries eight unfixed
 * high-severity advisories (symlink overwrite on extract, decompression bombs,
 * 4GB allocation). They now use JSZip with explicit containment and size caps.
 */
let workspace: string;
let tools: typeof import("../../src/core/tools/fileTools");

// fileTools resolves ROOT() from process.cwd(), so the suite runs inside a
// throwaway directory; nothing can touch the repository.
const originalCwd = process.cwd();

before(async () => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "alo-ziptools-"));
  process.chdir(workspace);
  tools = await import("../../src/core/tools/fileTools");
});

after(() => {
  process.chdir(originalCwd);
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe("zip tools (jszip)", () => {
  it("creates an archive from a folder", async () => {
    const src = path.join(workspace, "src-folder");
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, "a.txt"), "alpha");
    fs.writeFileSync(path.join(src, "b.txt"), "beta");

    const out = path.join(workspace, "out.zip");
    const result: any = await tools.zip_create_tool.run({ folderPath: "src-folder", outputZip: "out.zip" });
    assert.equal(result.success, true, JSON.stringify(result));

    const opened = await JSZip.loadAsync(fs.readFileSync(out));
    assert.deepEqual(Object.keys(opened.files).sort(), ["a.txt", "b.txt"]);
    assert.equal(await opened.file("a.txt")!.async("string"), "alpha");
  });

  it("extracts an archive inside the workspace", async () => {
    const zip = new JSZip();
    zip.file("nested/hello.txt", "extracted");
    fs.writeFileSync(path.join(workspace, "in.zip"), await zip.generateAsync({ type: "nodebuffer" }));

    const result: any = await tools.zip_extract_tool.run({ zipPath: "in.zip", outputFolder: "dest" });
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(fs.readFileSync(path.join(workspace, "dest", "nested", "hello.txt"), "utf-8"), "extracted");
  });

  it("refuses a zip-slip entry that escapes the destination", async () => {
    const result: any = await tools.zip_extract_tool.run({ zipPath: "in.zip", outputFolder: "dest2" });
    assert.equal(result.success, true);
    // The extraction must never write outside dest2.
    assert.equal(fs.existsSync(path.join(workspace, "escape.txt")), false);
    assert.equal(fs.existsSync(path.join(path.dirname(workspace), "escape.txt")), false);

    // Now the hostile case: an archive whose entry name contains traversal.
    const hostile = new JSZip();
    hostile.file("safe.txt", "ok");
    const raw = await hostile.generateAsync({ type: "nodebuffer" });
    const evil = Buffer.from(raw.toString("latin1").replace(/safe\.txt/g, "../evil.txt"), "latin1");
    fs.writeFileSync(path.join(workspace, "evil.zip"), evil);
    const denied: any = await tools.zip_extract_tool.run({ zipPath: "evil.zip", outputFolder: "dest3" });
    assert.equal(fs.existsSync(path.join(path.dirname(workspace), "evil.txt")), false);
    if (denied.success) {
      assert.equal(fs.existsSync(path.join(workspace, "dest3", "..", "evil.txt")), false);
    }
  });

  it("lists archive contents without decompressing entries", async () => {
    const result: any = await tools.zip_analyze_tool.run({ zipPath: "in.zip" });
    assert.equal(result.success, true, JSON.stringify(result));
    assert.ok(result.files.some((f: any) => f.name === "nested/hello.txt"));
  });

  it("requires an existing, contained archive path", async () => {
    const escape: any = await tools.zip_analyze_tool.run({ zipPath: "../../etc/passwd" });
    assert.equal(escape.success, false);
    const missing: any = await tools.zip_analyze_tool.run({ zipPath: "nope.zip" });
    assert.equal(missing.success, false);
  });
});
