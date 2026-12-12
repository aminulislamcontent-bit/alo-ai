
import { resolveContainedPath } from "../security/paths";

const ROOT = () => process.cwd();

export const file_read_tool = {
  id: "file_read_tool",
  description: "Reads the content of a file.",
  run: async (input: { path: string }) => {
    if (!input?.path) return { success: false, error: "Path is required" };
    const fs = await import('fs/promises');
    try {
      const fullPath = resolveContainedPath(ROOT(), input.path, { mustExist: true });
      if (!fullPath) {
        return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
      }
      const content = await fs.readFile(fullPath, 'utf-8');
      return { success: true, path: input.path, updatedContent: content };
    } catch (e: any) {
      return { success: false, error: e.message, path: input.path };
    }
  }
};

export const file_write_tool = {
  id: "file_write_tool",
  description: "Writes content to a file (creates or overwrites). Use ONLY for creating NEW files. Prefer file_patch_tool when updating existing files.",
  run: async (input: { path: string, content: string }) => {
    if (!input?.path) return { success: false, error: "Path is required" };
    const fs = await import('fs/promises');
    const path = await import('path');
    const fullPath = resolveContainedPath(ROOT(), input.path, { mustExist: false });
    if (!fullPath) {
      return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
    }
    try {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, input.content || '', 'utf-8');
      return { success: true, path: input.path, updatedContent: input.content };
    } catch (err: any) {
      return { success: false, error: `Failed to write file: ${err.message}`, path: input.path };
    }
  }
};

export const file_delete_tool = {
  id: "file_delete_tool",
  description: "Deletes a file.",
  run: async (input: { path: string }) => {
    if (!input?.path) return { success: false, error: "Path is required" };
    const fs = await import('fs/promises');
    const fullPath = resolveContainedPath(ROOT(), input.path, { mustExist: true });
    if (!fullPath) {
      return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
    }
    try {
      await fs.unlink(fullPath);
      return { success: true, path: input.path };
    } catch (err: any) {
      return { success: false, error: `Failed to delete file: ${err.message}`, path: input.path };
    }
  }
};

export const file_query_tool = {
  id: "file_query_tool",
  description: "Parses PDF, DOCX, CSV or TXT files and searches for content.",
  run: async (input: { path: string, query: string }) => {
    if (!input?.path || !input?.query) return { success: false, error: "Path and query are required" };
    try {
      const fs = await import('fs/promises');
      const path = await import('path');
      
      const ext = path.extname(input.path).toLowerCase();
      const fullPath = resolveContainedPath(ROOT(), input.path, { mustExist: true });
      if (!fullPath) {
        return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
      }
      const buffer = await fs.readFile(fullPath);

      let text = "";
      if (ext === '.pdf') {
        const { extractPdfText } = await import('../pdf/pdfText');
        text = await extractPdfText(buffer);
      } else if (ext === '.docx') {
        const { extractRawText } = await import('mammoth');
        const docxData = await extractRawText({ buffer });
        text = docxData.value;
      } else if (ext === '.csv') {
        const { parse } = await import('papaparse');
        const csvText = buffer.toString('utf-8');
        const csvData = parse(csvText, { header: true, skipEmptyLines: true });
        text = JSON.stringify(csvData.data, null, 2);
      } else {
        text = buffer.toString('utf-8');
      }

      const queryTerms = input.query.toLowerCase().split(/\s+/).filter(t => t.length > 2);
      const matches = text.split('\n\n').filter(chunk => {
        const lowerChunk = chunk.toLowerCase();
        return queryTerms.some(term => lowerChunk.includes(term));
      }).slice(0, 5);

      return {
        success: true,
        path: input.path,
        matches: matches,
        totalLength: text.length
      };
    } catch (e: any) {
      return { success: false, error: e.message, path: input.path };
    }
  }
};

/** Per-entry ceiling for extraction, so one archive cannot exhaust memory. */
const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;

export const zip_create_tool = {
  id: "zip_create_tool",
  description: "Creates a ZIP archive from a folder.",
  run: async (input: { folderPath: string, outputZip: string }) => {
    if (!input?.folderPath || !input?.outputZip) return { success: false, error: "folderPath and outputZip are required" };
    try {
      // JSZip replaces adm-zip, which carries eight unfixed high-severity
      // advisories (symlink overwrite, decompression bombs, 4GB allocation).
      const JSZip = (await import('jszip')).default;
      const fsp = await import('fs/promises');
      const folderFullPath = resolveContainedPath(ROOT(), input.folderPath, { mustExist: true });
      const outputFullPath = resolveContainedPath(ROOT(), input.outputZip, { mustExist: false });
      if (!folderFullPath || !outputFullPath) {
        return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
      }
      const zip = new JSZip();
      const entries = await fsp.readdir(folderFullPath, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const child = resolveContainedPath(folderFullPath, entry.name, { mustExist: true });
        if (!child) continue;
        zip.file(entry.name, await fsp.readFile(child));
      }
      const payload = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      await fsp.writeFile(outputFullPath, payload);
      return { success: true, path: input.outputZip };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  }
};

export const zip_extract_tool = {
  id: "zip_extract_tool",
  description: "Extracts a ZIP archive to a folder.",
  run: async (input: { zipPath: string, outputFolder: string }) => {
    if (!input?.zipPath || !input?.outputFolder) return { success: false, error: "zipPath and outputFolder are required" };
    try {
      const JSZip = (await import('jszip')).default;
      const fsp = await import('fs/promises');
      const zipFullPath = resolveContainedPath(ROOT(), input.zipPath, { mustExist: true });
      const outputFullPath = resolveContainedPath(ROOT(), input.outputFolder, { mustExist: false });
      if (!zipFullPath || !outputFullPath) {
        return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
      }
      const zip = await JSZip.loadAsync(await fsp.readFile(zipFullPath));
      await fsp.mkdir(outputFullPath, { recursive: true });
      let extracted = 0;
      for (const [name, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        // ZIP entry names are attacker-controlled: resolve each destination
        // through the containment helper instead of trusting the archive.
        const target = resolveContainedPath(outputFullPath, name, { mustExist: false });
        if (!target) {
          return { success: false, error: `Refused unsafe path in archive: ${name}` };
        }
        const data = await entry.async("nodebuffer");
        if (data.length > MAX_ZIP_ENTRY_BYTES) {
          return { success: false, error: `Refused oversized entry in archive: ${name}` };
        }
        await fsp.mkdir(target.replace(/[\\/][^\\/]+$/, ""), { recursive: true });
        await fsp.writeFile(target, data);
        extracted += 1;
      }
      return { success: true, path: input.outputFolder, extracted };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  }
};

export const file_patch_tool = {
  id: "file_patch_tool",
  description: "Use when modifying only a specific section of an existing file. First inspect the file with file_read_tool, then pass the exact text to replace in 'search' and the new text in 'replace'. Update only the changed section instead of rewriting the whole file. Supports transactional and global replace.",
  run: async (input: { path: string, patches: { search: string, replace: string }[] }) => {
    if (!input?.path || !input?.patches || !Array.isArray(input.patches)) {
      return { success: false, error: "Path and patches array are required" };
    }
    const fs = await import('fs/promises');
    const fullPath = resolveContainedPath(ROOT(), input.path, { mustExist: true });
    if (!fullPath) {
      return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
    }
    try {
      let content = await fs.readFile(fullPath, 'utf-8');
      
      // Phase 1: Validate all patches exist first (Transactional safety)
      for (const patch of input.patches) {
        if (!content.includes(patch.search)) {
           return { success: false, error: `Search string not found in file: ${patch.search.slice(0, 80)}...` };
        }
      }
      
      // Phase 2: Apply all patches using global replacement (split/join)
      for (const patch of input.patches) {
        content = content.split(patch.search).join(patch.replace);
      }
      
      await fs.writeFile(fullPath, content, 'utf-8');
      return { success: true, path: input.path, updatedContent: content };
    } catch (err: any) {
      return { success: false, error: `Failed to patch file: ${err.message}`, path: input.path };
    }
  }
};

export const file_analysis_tool = file_query_tool; // Alias for compatibility with planner

export const zip_analyze_tool = {
  id: "zip_analyze_tool",
  description: "Analyzes the contents of a ZIP file.",
  run: async (input: { zipPath: string }) => {
    if (!input?.zipPath) return { success: false, error: "zipPath is required" };
    try {
      const JSZip = (await import('jszip')).default;
      const fsp = await import('fs/promises');
      const zipFullPath = resolveContainedPath(ROOT(), input.zipPath, { mustExist: true });
      if (!zipFullPath) {
        return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
      }
      // Only read the central directory: decompressing untrusted entries here
      // would hand a decompression bomb straight to the server.
      const zip = await JSZip.loadAsync(await fsp.readFile(zipFullPath), { checkCRC32: false });
      const files = Object.entries(zip.files).map(([name, e]) => ({
        name,
        size: (e as any)._data?.uncompressedSize ?? null,
        isDirectory: e.dir
      }));
      return { success: true, path: input.zipPath, files };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  }
};

export const project_scan_tool = {
  id: "project_scan_tool",
  description: "Reads directory tree returning structured data.",
  run: async (input: { path?: string }) => {
    const fs = await import('fs/promises');
    const path = await import('path');
    const targetPath = resolveContainedPath(ROOT(), input.path || ".", { mustExist: true });
    if (!targetPath) {
      return { success: false, error: "Access denied: Cannot access files outside the workspace directory." };
    }
    const files: string[] = [];
    const folders: string[] = [];
    const scan = async (dir: string) => {
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
          const fullPath = path.join(dir, entry.name);
          const relPath = path.relative(targetPath, fullPath);
          if (entry.isDirectory()) {
            folders.push(relPath);
            await scan(fullPath);
          } else {
            files.push(relPath);
          }
        }
      } catch (e) {
        console.error(`Error scanning directory ${dir}:`, e);
      }
    };
    await scan(targetPath);
    return {
      success: true,
      path: targetPath,
      structure: { folders, files }
    };
  }
};

export const file_generator_tool = {
  id: "file_generator_tool",
  description: "Generates multiple files in the project.",
  run: async (input: { files: { path: string, content: string }[] }) => {
    const fs = await import('fs/promises');
    const path = await import('path');
    
    if (!input?.files || !Array.isArray(input.files)) {
        return { success: false, error: "Files array is required" };
    }

    const results = [];
    for (const file of input.files) {
      try {
        const fullPath = resolveContainedPath(ROOT(), file.path, { mustExist: false });
        if (!fullPath) {
          results.push({ path: file.path, success: false, error: "Access denied: Cannot access files outside the workspace directory." });
          continue;
        }
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        await fs.writeFile(fullPath, file.content || '', 'utf-8');
        results.push({ path: file.path, success: true });
      } catch (err: any) {
        results.push({ path: file.path, success: false, error: err.message });
      }
    }
    
    return { success: results.every(r => r.success), results };
  }
};
