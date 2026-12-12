/**
 * Single authoritative PDF text extractor.
 *
 * pdf-parse v2 removed the callable default export: `pdfParse(buffer)` throws
 * "pdfParse is not a function". The supported API is the PDFParse class with
 * getText(). Three call sites previously used the v1 shape, which silently
 * disabled PDF upload, /api/files/parse and file_query_tool on PDFs.
 */
export async function extractPdfText(buffer: Buffer): Promise<string> {
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const text = typeof result === "string" ? result : (result as any)?.text || "";
    return text.trim();
  } finally {
    // Releases the pdf.js worker; skipping it leaks memory across uploads.
    await parser.destroy?.().catch?.(() => undefined);
  }
}
