import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import JSZip from "jszip";
import { ZipArchive } from "archiver";
import { extractPdfText } from "../../src/core/pdf/pdfText";
import { makeTestPdf } from "../helpers/pdf";

describe("ZIP generation (archiver v8)", () => {
  it("produces a readable archive through the v8 class API", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alo-zip-"));
    const target = path.join(dir, "out.zip");
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(target);
      const archive = new ZipArchive({ zlib: { level: 9 } });
      archive.pipe(output);
      archive.append(Buffer.from("hello zip", "utf-8"), { name: "file.txt" });
      output.on("close", resolve);
      archive.on("error", reject);
      void archive.finalize();
    });
    const buffer = fs.readFileSync(target);
    assert.ok(buffer.length > 0);
    assert.equal(buffer.subarray(0, 2).toString(), "PK", "must be a real ZIP local header");
    const opened = await JSZip.loadAsync(buffer);
    assert.deepEqual(Object.keys(opened.files), ["file.txt"]);
    assert.equal(await opened.file("file.txt")!.async("string"), "hello zip");
  });

  it("confirms the removed v1 API is really gone", async () => {
    const mod: any = await import("archiver");
    assert.equal(typeof mod.create, "undefined", "archiver v8 has no .create(); the old call could never work");
    assert.equal(typeof mod.ZipArchive, "function");
  });
});

describe("PDF extraction (pdf-parse v2)", () => {
  it("extracts text from a valid PDF", async () => {
    const text = await extractPdfText(makeTestPdf("Hello ALO PDF extraction"));
    assert.match(text, /Hello ALO PDF extraction/);
  });

  it("rejects invalid PDF bytes instead of hanging", async () => {
    await assert.rejects(() => extractPdfText(Buffer.from("not a pdf at all")));
  });
});
