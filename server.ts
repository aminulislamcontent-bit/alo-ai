import express from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import os from "os";
import multer from 'multer';
import { execFile, execFileSync } from 'child_process';
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from "docx";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { ZipArchive } from "archiver";
import { createUnifiedGatewayV1Router, createGatewayControlRouter } from "./src/core/gateway/gatewayRouter";
import { asyncRoute, wrapAsyncRoutes } from "./src/core/utils/asyncRoute";
import { createGracefulShutdown, installProcessGuards } from "./src/core/utils/processLifecycle";
import {
  requireAdminOrSession,
  verifyAdminToken,
  extractAdminToken,
  registerSessionValidator
} from "./src/core/security/auth";
import { redactSecretsInText, safeUrlForLog } from "./src/core/security/redact";
import { resolveContainedPath, isPathInside, safeFileName } from "./src/core/security/paths";
import { checkUpstreamUrl } from "./src/core/security/ssrf";
import { safeFetch } from "./src/core/security/safeFetch";
import { buildCsp } from "./src/core/security/csp";
import { extractPdfText } from "./src/core/pdf/pdfText";
import {
  describeVaultError,
  isValidProviderId,
  listVaultCredentials,
  readVaultKey,
  removeVaultKey,
  resolveVaultKey,
  saveVaultKey
} from "./src/core/security/credentialVault";
import { resolveOfficialModelId, REASONING_SAFE_GEMINI_DEFAULT } from "./src/core/models/modelResolution";

const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 25 * 1024 * 1024);
const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  "pdf", "docx", "doc", "txt", "md", "csv", "json", "xlsx", "xls", "png", "jpg", "jpeg",
  "gif", "webp", "svg", "zip", "ts", "tsx", "js", "jsx", "py", "go", "rs", "java", "html",
  "css", "xml", "yaml", "yml", "sql", "sh"
]);
const upload = multer({
  dest: "tmp/uploads/",
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = (file.originalname.split(".").pop() || "").toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file type: .${ext || "(none)"}`));
      return;
    }
    cb(null, true);
  }
});
// Persistent Memory Store Path
const MEMORY_FILE = path.join(process.cwd(), "memory.json");
const UPLOAD_DIR = path.join(process.cwd(), "tmp/uploads");

function getMemory() {
  if (!fs.existsSync(MEMORY_FILE)) return { facts: [] };
  try {
    return JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf8'));
  } catch (e) {
    return { facts: [] };
  }
}

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/**
 * `unshare -rn` is probed once at boot. It gives a user+mount+network namespace
 * (no egress, unprivileged uid). Where the kernel forbids it we still rely on
 * `node --permission`, which blocks child_process/worker/addon loading.
 */
const REQUIRE_UNSHARE_AVAILABLE = (() => {
  try {
    execFileSync("unshare", ["-rn", "true"], { timeout: 2000, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// Cleanup task: run every hour
setInterval(() => {
  if (fs.existsSync(UPLOAD_DIR)) {
    fs.readdir(UPLOAD_DIR, (err, files) => {
      if (err) return;
      files.forEach(file => {
        const filePath = path.join(UPLOAD_DIR, file);
        fs.stat(filePath, (err, stats) => {
          if (err) return;
          const now = Date.now();
          const fileAge = now - stats.mtimeMs;
          if (fileAge > 3600000) { // 1 hour
            fs.unlink(filePath, (err) => {});
          }
        });
      });
    });
  }
}, 3600000);


// Helper to get endpoint config

// ...

// Helper to save memory
function saveMemory(memory: any) {
  try {
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2), "utf-8");
    return true;
  } catch (e) {
    console.error("Error saving memory file:", e);
    return false;
  }
}

import { runTool } from "./src/core/tools/runTool";
import { runSwarmAgent } from "./src/core/swarm/swarmRunner";

const openAITools = [
  {
    type: "function",
    function: {
      name: "file_write_tool",
      description: "Use this tool when the user asks you to create a file, code, script, or any text content. IMPORTANT: Write the REAL and COMPLETE content into 'content'—full working code or full text. Never leave it empty or use placeholders.",
      parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] }
    }
  },
  {
    type: "function",
    function: {
      name: "file_read_tool",
      description: "Use this tool to read the current contents of a file before editing it.",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }
    }
  },
  {
    type: "function",
    function: {
      name: "file_patch_tool",
      description: "Use this tool to replace a specific block in an existing file. First inspect the file with file_read_tool, then specify the exact block in 'search' and the replacement in 'replace'.",
      parameters: { type: "object", properties: { path: { type: "string" }, patches: { type: "array", items: { type: "object", properties: { search: { type: "string" }, replace: { type: "string" } }, required: ["search", "replace"] } } }, required: ["path", "patches"] }
    }
  },
  {
    type: "function",
    function: {
      name: "zip_create_tool",
      description: "Creates a ZIP archive from a folder.",
      parameters: { type: "object", properties: { folderPath: { type: "string" }, outputZip: { type: "string" } }, required: ["folderPath", "outputZip"] }
    }
  },
  {
    type: "function",
    function: {
      name: "zip_extract_tool",
      description: "Extracts a ZIP archive to a folder.",
      parameters: { type: "object", properties: { zipPath: { type: "string" }, outputFolder: { type: "string" } }, required: ["zipPath", "outputFolder"] }
    }
  },
  {
    type: "function",
    function: {
      name: "project_scan_tool",
      description: "Reads directory tree returning structured data.",
      parameters: { type: "object", properties: { path: { type: "string" } } }
    }
  }
];

const FILE_TOOLS_RULES = `
[FILE TOOL USAGE RULES]
- STRICTLY PROHIBITED: When a user asks you to create a file (code, text, config, etc.), NEVER output the file contents only inside a markdown chat block (\`\`\`). ALWAYS use 'file_write_tool'.
- Whenever creating code, scripts, configs, text, or any file, use file_write_tool.
- Always write complete, working contents into file_write_tool's 'content' parameter. Never create empty files or placeholders.
- When editing an existing file: call file_read_tool first, then file_patch_tool. Never overwrite an existing file from scratch with file_write_tool.
- If the user says 'write a Python calculator': compose the full code first, then invoke file_write_tool({ path: 'calculator.py', content: <FULL_CODE> }).
`;

// Map OpenAI tools to Anthropic format
const anthropicTools = openAITools.map(t => ({
  name: t.function.name,
  description: t.function.description,
  input_schema: t.function.parameters
}));

function getBehaviorTools(tools: any[], behaviorMode: string) {
  if (behaviorMode === "assistant") {
    // Restrict assistant to read-only tools
    return tools.filter(t => ["file_read_tool", "project_scan_tool"].includes(t.function?.name || t.name));
  }
  if (behaviorMode === "architect") {
    // Restrict architect to high-level analysis and exploration tools
    return tools.filter(t => ["file_read_tool", "project_scan_tool", "zip_create_tool", "zip_extract_tool"].includes(t.function?.name || t.name));
  }
  // normal and expert have access to all tools
  return tools;
}

async function executeLocalTool(toolName: string, args: any) {
  const { getToolRegistry } = await import("./src/core/tools/toolRegistry");
  const toolRegistry = await getToolRegistry();
  if (toolRegistry[toolName]) {
     // Run the tool first without path mapping, to allow it to operate on CWD
     const result = await toolRegistry[toolName].run(args);
     
     // Only hand back a download URL when the artifact actually lives inside the
     // served upload directory. Arbitrary workspace paths must never be exposed
     // through a file-serving route.
     if ((toolName === "file_write_tool" || toolName === "file_patch_tool" || toolName === "zip_create_tool")) {
        if (result.success) {
           const filePath = args.path || args.outputZip;
           if (filePath) {
             const absolute = resolveContainedPath(process.cwd(), filePath, { mustExist: true });
             const uploadsRoot = fs.existsSync(UPLOAD_DIR) ? fs.realpathSync(UPLOAD_DIR) : UPLOAD_DIR;
             if (absolute && isPathInside(uploadsRoot, absolute)) {
               result.fileUrl = `/api/files/download/${path.basename(absolute)}`;
             }
           }
        } else {
           console.error(`[server] Tool ${toolName} failed:`, redactSecretsInText(String(result.error || "")));
        }
     }
     return result;
  }
  return { success: false, error: "Tool not found" };
}

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Custom lightweight security headers middleware (Helmet-like, iframe-friendly)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Separate dev vs prod CSP (Phase 4): production drops unsafe-eval and
  // script unsafe-inline entirely; development keeps Vite/HMR allowances.
  res.setHeader(
    "Content-Security-Policy",
    buildCsp(process.env.NODE_ENV === "production" ? "production" : "development")
  );
  next();
});

// In-memory rate limiter (scoped to API routes so Vite modules are never throttled)
//
// Two fixes over the original:
//  - client IP is taken from the socket, or from X-Forwarded-For ONLY when the
//    process is explicitly configured with TRUST_PROXY (otherwise any caller can
//    rotate the header to get unlimited quota);
//  - expired buckets are pruned so the map cannot grow without bound.
const ipRequestCounts = new Map<string, { count: number; resetAt: number }>();
const TRUST_PROXY = process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1";

function clientIp(req: express.Request): string {
  if (TRUST_PROXY) {
    const forwarded = req.headers["x-forwarded-for"];
    const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const first = raw?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress || "unknown";
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, record] of ipRequestCounts) {
    if (now > record.resetAt) ipRequestCounts.delete(ip);
  }
}, 60_000).unref?.();

app.use((req, res, next) => {
  if (!req.path.startsWith("/api/")) return next();
  const ip = clientIp(req);
  const now = Date.now();
  const windowMs = 60 * 1000;
  const limit = Number(process.env.RATE_LIMIT_PER_MIN || 200);

  const record = ipRequestCounts.get(ip);
  if (!record || now > record.resetAt) {
    ipRequestCounts.set(ip, { count: 1, resetAt: now + windowMs });
    return next();
  }
  record.count++;
  if (record.count > limit) {
    return res.status(429).json({ success: false, error: "Too many requests sent. Please wait a minute." });
  }
  return next();
});

// Audit logging. The query string is deliberately logged through safeUrlForLog():
// credentials must never be persisted (the previous version logged ?key=alo-live-... value verbatim).
const AUDIT_LOG_FILE = path.join(process.env.ALO_LOG_DIR || process.cwd(), "server_audit.log");
app.use((req, res, next) => {
  const start = Date.now();
  const ip = clientIp(req);
  res.on("finish", () => {
    const duration = Date.now() - start;
    const target = safeUrlForLog(req.originalUrl);
    const logLine = `${new Date().toISOString()} | IP: ${ip} | ${req.method} ${target} | Status: ${res.statusCode} | Time: ${duration}ms\n`;
    fs.appendFile(AUDIT_LOG_FILE, logLine, (err) => {
      if (err) console.error("[AuditLog] Failed to write log:", err.message);
    });
  });
  next();
});

// Body limits. File uploads stream through multer and never hit this ceiling.
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ limit: "5mb", extended: true }));

// ---------------------------------------------------------------------------
// Session authentication for the browser console
// ---------------------------------------------------------------------------
// The UI is same-origin and has no login form, but its server-side routes can
// read files, run tools and spend provider credit. A shared admin token in a
// header cannot be used from the browser safely, so the console uses a
// short-lived signed HttpOnly cookie:
//   1. the operator sets ALO_ADMIN_TOKEN,
//   2. the console prompts once for it and exchanges it at POST /api/session,
//   3. the server sets an HMAC-signed, HttpOnly, SameSite=Strict cookie,
//   4. the browser cannot read provider secrets or the token (no XSS exfiltration),
//   5. requests without a valid admin credential are rejected.
//
// PROGRAMMATIC ACCESS: callers that are not this browser (scripts, the
// OpenAI-compatible API) authenticate with API keys on /v1 or with the admin
// token header on /api/*, both of which remain supported.
import crypto from "crypto";

const SESSION_COOKIE = "alo_admin_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function sessionSigningKey(): Buffer {
  const secret = process.env.ALO_ADMIN_TOKEN?.trim();
  if (!secret || secret.length < 16) return Buffer.alloc(0);
  return crypto.createHash("sha256").update(`alo-session:${secret}`).digest();
}

function createSessionToken(): string {
  const key = sessionSigningKey();
  if (!key.length) return "";
  const payload = JSON.stringify({ exp: Date.now() + SESSION_TTL_MS });
  const body = Buffer.from(payload).toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifySessionToken(token: string): boolean {
  const key = sessionSigningKey();
  if (!key.length || !token || !token.includes(".")) return false;
  const [body, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", key).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    return typeof parsed.exp === "number" && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function hasValidSession(req: express.Request): boolean {
  const raw = req.headers.cookie || "";
  const match = raw.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return false;
  return verifySessionToken(decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)));
}

/** Daily session exchange: verifies the admin token and issues the cookie. */
app.post("/api/session", (req, res) => {
  const presented = String(req.body?.adminToken || "").trim() || req.headers["x-alo-admin-token"];
  if (!verifyAdminToken(String(presented || ""))) {
    return res.status(401).json({ success: false, error: "Invalid admin token." });
  }
  const token = createSessionToken();
  if (!token) return res.status(503).json({ success: false, error: "Admin token not configured." });
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${
      SESSION_TTL_MS / 1000
    }${process.env.NODE_ENV === "production" ? "; Secure" : ""}`
  );
  return res.json({ success: true, expiresInSec: SESSION_TTL_MS / 1000 });
});

app.get("/api/session", (req, res) => {
  return res.json({ success: true, authenticated: hasValidSession(req) || verifyAdminToken(extractAdminToken(req)) });
});

app.delete("/api/session", (_req, res) => {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  return res.json({ success: true });
});

// Route guards use the shared implementation; the cookie check is injected here
// because only server.ts knows the cookie name and signing format.
registerSessionValidator(hasValidSession);

// Download and view file endpoints
/**
 * Async route wrapper: forwards rejected promises to the terminal error handler
 * instead of leaving an unhandled rejection (which terminates the process on
 * modern Node). Applied to the routes rewritten here; new routes should use it.
 * Single implementation shared with the gateway routers (see asyncRoute.ts).
 */
const handle = asyncRoute;

app.get("/api/files/list", requireAdminOrSession, (req, res) => {
  try {
    if (!fs.existsSync(UPLOAD_DIR)) {
      return res.json({ success: true, files: [] });
    }
    const files = fs.readdirSync(UPLOAD_DIR);
    const fileList = files.map((file) => {
      const filePath = path.join(UPLOAD_DIR, file);
      const stats = fs.statSync(filePath);
      const cleanName = file.replace(/^\d+-/, '');
      return {
        id: file,
        name: cleanName,
        size: stats.size,
        createdAt: stats.birthtime,
        url: `/api/files/download/${file}`
      };
    });
    // Sort by latest created
    fileList.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return res.json({ success: true, files: fileList });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Legacy endpoint, intentionally removed.
 *
 * It accepted a base64-encoded filesystem path and streamed any file it could
 * read (verified: `LmVudg==` returned .env with the gateway master secret).
 * Nothing requires it: every generated file already has a stable id served by
 * /api/files/download/:fileId. Kept as an explicit 410 so old clients fail loudly
 * instead of silently falling back to something worse.
 */
app.get("/api/files/download_raw/:b64Path", requireAdminOrSession, (_req, res) => {
  return res.status(410).json({
    success: false,
    error: "This endpoint was removed for security reasons. Use /api/files/download/:fileId."
  });
});

app.get("/api/files/download/:fileId", requireAdminOrSession, (req, res) => {
  const resolved = resolveContainedPath(UPLOAD_DIR, req.params.fileId, { mustExist: true });
  if (!resolved) return res.status(404).json({ success: false, error: "File not found." });

  const fileContent = fs.readFileSync(resolved);
  const cleanName = safeFileName(req.params.fileId.replace(/^\d+-/, ""));
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${cleanName}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.end(fileContent);
});

app.get("/api/files/content/:fileId", requireAdminOrSession, (req, res) => {
  const resolved = resolveContainedPath(UPLOAD_DIR, req.params.fileId, { mustExist: true });
  if (!resolved) return res.status(404).json({ success: false, error: "File not found." });
  try {
    const content = fs.readFileSync(resolved, "utf-8");
    return res.json({ content });
  } catch {
    return res.status(415).json({ success: false, error: "File is not valid UTF-8 text." });
  }
});

app.delete("/api/files/:fileId", requireAdminOrSession, (req, res) => {
  const resolved = resolveContainedPath(UPLOAD_DIR, req.params.fileId, { mustExist: true });
  if (!resolved) return res.status(404).json({ success: false, error: "File not found." });
  try {
    fs.unlinkSync(resolved);
    return res.json({ success: true, message: "File deleted successfully." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: "Error deleting file." });
  }
});

// --- START OF WORKSPACE FILE ENDPOINTS ---
//
// These routes read and write files inside the project workspace, so they are
// admin-only. Containment uses canonical (realpath-based) matching: a plain
// startsWith() check accepts sibling directories such as `<cwd>-backup`, and
// follows symlinks out of the tree.
const WORKSPACE_ROOT = () => fs.realpathSync(process.cwd());

app.get("/api/workspace/files", requireAdminOrSession, (_req, res) => {
  try {
    const rootDir = WORKSPACE_ROOT();
    const excludeList = new Set([
      "node_modules", ".git", "dist", "build", ".next", ".cache", "coverage", "tmp", "logs",
      ".arena", ".venv", "out", "target"
    ]);

    function buildTree(dirPath: string, relativePath = ""): any[] {
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      const nodes: any[] = [];
      for (const entry of entries) {
        if (excludeList.has(entry.name)) continue;
        if (entry.name.startsWith(".env")) continue; // never enumerate secret files
        const relPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          let children: any[] = [];
          try {
            children = buildTree(fullPath, relPath);
          } catch {
            children = [];
          }
          nodes.push({
            name: entry.name,
            type: "folder",
            path: "/" + relPath,
            children: children.sort((a, b) => (a.type !== b.type ? (a.type === "folder" ? -1 : 1) : a.name.localeCompare(b.name)))
          });
        } else {
          nodes.push({ name: entry.name, type: "file", path: "/" + relPath });
        }
      }
      return nodes;
    }

    const tree = buildTree(rootDir);
    tree.sort((a, b) => (a.type !== b.type ? (a.type === "folder" ? -1 : 1) : a.name.localeCompare(b.name)));
    return res.json({ success: true, files: tree });
  } catch {
    return res.status(500).json({ success: false, error: "Unable to read workspace tree." });
  }
});

app.post("/api/workspace/file/content", requireAdminOrSession, (req, res) => {
  const { filePath } = req.body || {};
  if (!filePath || typeof filePath !== "string") {
    return res.status(400).json({ success: false, error: "filePath parameter is required." });
  }
  const resolved = resolveContainedPath(WORKSPACE_ROOT(), filePath, { mustExist: true });
  if (!resolved) return res.status(403).json({ success: false, error: "Access denied." });
  if (path.basename(resolved).startsWith(".env")) {
    return res.status(403).json({ success: false, error: "Access denied." });
  }
  try {
    const stats = fs.statSync(resolved);
    if (!stats.isFile()) return res.status(400).json({ success: false, error: "Not a file." });
    if (stats.size > 2 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: "File too large to display." });
    }
    return res.json({ success: true, content: fs.readFileSync(resolved, "utf-8") });
  } catch {
    return res.status(500).json({ success: false, error: "Unable to read file." });
  }
});

app.post("/api/workspace/file/save", requireAdminOrSession, (req, res) => {
  const { filePath, content } = req.body || {};
  if (!filePath || typeof filePath !== "string" || content === undefined) {
    return res.status(400).json({ success: false, error: "filePath and content are required." });
  }
  const root = WORKSPACE_ROOT();
  const resolved = resolveContainedPath(root, filePath, { mustExist: false });
  if (!resolved) return res.status(403).json({ success: false, error: "Access denied." });
  if (path.basename(resolved).startsWith(".env")) {
    return res.status(403).json({ success: false, error: "Access denied." });
  }
  // Never allow writing into VCS metadata or dependency trees.
  const relative = path.relative(root, resolved);
  if (relative.split(path.sep).some((seg) => [".git", "node_modules", "dist"].includes(seg))) {
    return res.status(403).json({ success: false, error: "Access denied." });
  }
  try {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, String(content), "utf-8");
    console.log(`[Workspace File Save] File updated: ${redactSecretsInText(relative)}`);
    return res.json({ success: true, message: "File saved successfully." });
  } catch {
    return res.status(500).json({ success: false, error: "Unable to save file." });
  }
});
// --- END OF WORKSPACE FILE ENDPOINTS ---

// Database of Models with metadata, average latency, capabilities, pricing
// Removed hardcoded models as requested. Models are now fetched dynamically per provider.

// REST API Endpoints
let cachedOpenRouterModels: { fetchedAt: number; data: any[] } | null = null;

app.get("/api/models", requireAdminOrSession, handle(async (req, res) => {
  // Rich list of standard, well-known fallback models (paid + free + OpenRouter auto routers)
  const baseModels = [
    {
      id: "openrouter/free",
      provider: "openrouter",
      displayName: "OpenRouter Free Auto Router (free)",
      category: ["text", "code"],
      contextWindow: 128000,
      pricing: { inputPer1M: 0, outputPer1M: 0 },
      isFree: true
    },
    {
      id: "openrouter/auto",
      provider: "openrouter",
      displayName: "OpenRouter Auto Router (Smart Paid)",
      category: ["text", "code", "reasoning"],
      contextWindow: 200000,
      pricing: { inputPer1M: 1.00, outputPer1M: 3.00 },
      isFree: false
    },
    {
      id: "deepseek/deepseek-r1:free",
      provider: "openrouter",
      displayName: "DeepSeek R1 (free)",
      category: ["text", "code", "reasoning"],
      contextWindow: 64000,
      pricing: { inputPer1M: 0, outputPer1M: 0 },
      isFree: true
    },
    {
      id: "meta-llama/llama-3.3-70b-instruct:free",
      provider: "openrouter",
      displayName: "Llama 3.3 70B Instruct (free)",
      category: ["text", "code"],
      contextWindow: 128000,
      pricing: { inputPer1M: 0, outputPer1M: 0 },
      isFree: true
    },
    {
      id: "qwen/qwen-2.5-72b-instruct:free",
      provider: "openrouter",
      displayName: "Qwen 2.5 72B Instruct (free)",
      category: ["text", "code"],
      contextWindow: 128000,
      pricing: { inputPer1M: 0, outputPer1M: 0 },
      isFree: true
    },
    {
      id: "claude-3-7-sonnet",
      provider: "anthropic",
      displayName: "Claude 3.7 Sonnet",
      category: ["text", "code", "vision", "reasoning"],
      contextWindow: 200000,
      pricing: { inputPer1M: 3.00, outputPer1M: 15.00 },
      isFree: false
    },
    {
      id: "claude-3-5-sonnet",
      provider: "anthropic",
      displayName: "Claude 3.5 Sonnet",
      category: ["text", "code", "vision"],
      contextWindow: 200000,
      pricing: { inputPer1M: 3.00, outputPer1M: 15.00 },
      isFree: false
    },
    {
      id: "claude-3-5-haiku",
      provider: "anthropic",
      displayName: "Claude 3.5 Haiku",
      category: ["text", "code"],
      contextWindow: 200000,
      pricing: { inputPer1M: 0.80, outputPer1M: 4.00 },
      isFree: false
    },
    {
      id: "claude-3-opus",
      provider: "anthropic",
      displayName: "Claude 3 Opus",
      category: ["text", "code", "vision"],
      contextWindow: 200000,
      pricing: { inputPer1M: 15.00, outputPer1M: 75.00 },
      isFree: false
    },
    {
      id: "gpt-4o",
      provider: "openai",
      displayName: "GPT-4o (OpenAI)",
      category: ["text", "code", "vision"],
      contextWindow: 128000,
      pricing: { inputPer1M: 2.50, outputPer1M: 10.00 },
      isFree: false
    },
    {
      id: "gpt-4o-mini",
      provider: "openai",
      displayName: "GPT-4o Mini",
      category: ["text", "code", "vision"],
      contextWindow: 128000,
      pricing: { inputPer1M: 0.150, outputPer1M: 0.60 },
      isFree: false
    },
    {
      id: "o1",
      provider: "openai",
      displayName: "OpenAI o1",
      category: ["text", "code", "reasoning"],
      contextWindow: 200000,
      pricing: { inputPer1M: 15.00, outputPer1M: 60.00 },
      isFree: false
    },
    {
      id: "o3-mini",
      provider: "openai",
      displayName: "OpenAI o3-mini",
      category: ["text", "code", "reasoning"],
      contextWindow: 200000,
      pricing: { inputPer1M: 1.10, outputPer1M: 4.40 },
      isFree: false
    },
    {
      id: "gemini-2.0-flash",
      provider: "google",
      displayName: "Gemini 2.0 Flash",
      category: ["text", "code", "vision"],
      contextWindow: 1000000,
      pricing: { inputPer1M: 0.1, outputPer1M: 0.4 },
      isFree: false
    },
    {
      id: "gemini-2.0-flash-lite",
      provider: "google",
      displayName: "Gemini 2.0 Flash Lite",
      category: ["text", "code", "vision"],
      contextWindow: 1000000,
      pricing: { inputPer1M: 0.075, outputPer1M: 0.3 },
      isFree: false
    },
    {
      id: "gemini-2.5-pro",
      provider: "google",
      displayName: "Gemini 2.5 Pro",
      category: ["text", "code", "vision", "reasoning"],
      contextWindow: 1000000,
      pricing: { inputPer1M: 1.25, outputPer1M: 5.00 },
      isFree: false
    },
    {
      id: "deepseek-v3",
      provider: "deepseek",
      displayName: "DeepSeek V3",
      category: ["text", "code"],
      contextWindow: 128000,
      pricing: { inputPer1M: 0.14, outputPer1M: 0.28 },
      isFree: false
    },
    {
      id: "deepseek-reasoner",
      provider: "deepseek",
      displayName: "DeepSeek R1",
      category: ["text", "code", "reasoning"],
      contextWindow: 64000,
      pricing: { inputPer1M: 0.55, outputPer1M: 2.19 },
      isFree: false
    },
    {
      id: "llama-3.3-70b-versatile",
      provider: "groq",
      displayName: "Llama 3.3 70B Versatile (Groq)",
      category: ["text", "code"],
      contextWindow: 128000,
      pricing: { inputPer1M: 0, outputPer1M: 0 },
      isFree: true
    }
  ];

  try {
    // Use 10-minute cache if fresh
    if (cachedOpenRouterModels && Date.now() - cachedOpenRouterModels.fetchedAt < 10 * 60 * 1000) {
      const all = [...baseModels];
      for (const rm of cachedOpenRouterModels.data) {
        if (!all.some(bm => bm.id === rm.id)) all.push(rm);
      }
      return res.json(all);
    }

    // Fetch live models from OpenRouter (free + paid catalog)
    const response = await fetch("https://openrouter.ai/api/v1/models", {
      signal: AbortSignal.timeout(6000)
    });

    if (response.ok) {
      const data = await response.json();
      if (data && data.data && Array.isArray(data.data)) {
        const routerModels = data.data.map((m: any) => {
          const rawIn = m.pricing ? parseFloat(m.pricing.prompt) : NaN;
          const rawOut = m.pricing ? parseFloat(m.pricing.completion) : NaN;
          const hasValidPricing = Number.isFinite(rawIn) && Number.isFinite(rawOut) && rawIn >= 0 && rawOut >= 0;
          const inputPer1M = hasValidPricing ? rawIn * 1000000 : 0;
          const outputPer1M = hasValidPricing ? rawOut * 1000000 : 0;
          const isFree =
            (hasValidPricing && inputPer1M === 0 && outputPer1M === 0) ||
            String(m.id).toLowerCase().includes(":free") ||
            String(m.id) === "openrouter/free";

          return {
            id: m.id,
            provider: "openrouter",
            displayName: `${m.name || m.id}${isFree && !String(m.name || m.id).toLowerCase().includes("free") ? " (free)" : ""}`,
            category: ["text", "code"],
            contextWindow: m.context_length || 128000,
            pricing: {
              inputPer1M: hasValidPricing ? Number(inputPer1M.toFixed(4)) : 0,
              outputPer1M: hasValidPricing ? Number(outputPer1M.toFixed(4)) : 0
            },
            isFree
          };
        });

        cachedOpenRouterModels = { fetchedAt: Date.now(), data: routerModels };

        const all = [...baseModels];
        for (const rm of routerModels) {
          if (!all.some(bm => bm.id === rm.id)) {
            all.push(rm);
          }
        }
        return res.json(all);
      }
    }
  } catch (err) {
    console.warn("[api/models] Failed to fetch dynamic OpenRouter models, using fallback list:", err);
  }

  return res.json(baseModels);
}));

// Memory Management Endpoints
app.get("/api/memory", requireAdminOrSession, (req, res) => {
  res.json(getMemory());
});

app.post("/api/memory", requireAdminOrSession, (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== "string") {
    return res.status(400).json({ success: false, error: "Metin (text) parametresi gereklidir." });
  }
  const currentMemory = getMemory();
  if (!currentMemory.facts) currentMemory.facts = [];
  
  const newItem = { text: text.trim(), timestamp: new Date().toISOString() };
  currentMemory.facts.push(newItem);
  saveMemory(currentMemory);
  res.json({ success: true, item: newItem, memory: currentMemory });
});

app.post("/api/memory/remove", requireAdminOrSession, (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== "string") {
    return res.status(400).json({ success: false, error: "The 'text' parameter is required." });
  }
  const currentMemory = getMemory();
  if (!currentMemory.facts) currentMemory.facts = [];
  
  const originalLength = currentMemory.facts.length;
  currentMemory.facts = currentMemory.facts.filter((f: any) => f.text !== text);
  
  if (currentMemory.facts.length !== originalLength) {
    saveMemory(currentMemory);
    res.json({ success: true, message: "Memory entry deleted.", memory: currentMemory });
  } else {
    res.status(404).json({ success: false, error: "Memory entry not found." });
  }
});

app.delete("/api/memory", requireAdminOrSession, (req, res) => {
  saveMemory({ preferences: [], facts: [], summaries: [] });
  res.json({ success: true, message: "Memory cleared." });
});

app.post("/api/memory/extract", requireAdminOrSession, handle(async (req, res) => {
  const { messages } = req.body;
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ success: false, error: "Input messages must be an array." });
  }

  const currentMemory = getMemory();
  if (!currentMemory.facts) currentMemory.facts = [];
  if (!currentMemory.preferences) currentMemory.preferences = [];
  if (!currentMemory.summaries) currentMemory.summaries = [];

  const timestamp = new Date().toISOString();
  let addedAny = false;
  const newlyExtracted: any[] = [];

  // 1. SMART RULE-BASED EXTRACTION (Always active, runs on every call)
  const lastUserMessage = messages.filter(m => m.role === "user").pop()?.content || "";

  const nameMatch = lastUserMessage.match(/(?:my name is|i am|call me|adım|ismim|benim adım)\s+([A-ZÇŞĞÜÖİa-zçşğüöı]+)/i);
  if (nameMatch && nameMatch[1]) {
    const name = nameMatch[1].trim();
    if (name.length > 1 && !["what", "who", "nedir", "kim"].includes(name.toLowerCase())) {
      const factText = `User's name is ${name}.`;
      if (!currentMemory.facts.some((f: any) => f.text.toLowerCase().includes(name.toLowerCase()))) {
        const item = { text: factText, timestamp };
        currentMemory.facts.push(item);
        newlyExtracted.push(item);
        addedAny = true;
      }
    }
  }

  // Tech detection
  const techKeywords = ["react", "typescript", "node.js", "python", "next.js", "angular", "vue", "svelte", "docker", "kubernetes", "postgresql", "mongodb", "sqlite", "drizzle", "tailwind", "css", "html", "fastapi", "flask", "django"];
  for (const tech of techKeywords) {
    const escapedTech = tech.replace(".", "\\.");
    const techRegex = new RegExp(`\\b${escapedTech}\\b`, "i");
    if (techRegex.test(lastUserMessage)) {
      const factText = `User works with or is interested in ${tech}.`;
      if (!currentMemory.facts.some((f: any) => f.text.toLowerCase().includes(tech.toLowerCase()))) {
        const item = { text: factText, timestamp };
        currentMemory.facts.push(item);
        newlyExtracted.push(item);
        addedAny = true;
      }
    }
  }

  // Theme / preference detection
  if (lastUserMessage.toLowerCase().includes("dark mode") || lastUserMessage.toLowerCase().includes("koyu tema") || lastUserMessage.toLowerCase().includes("night mode")) {
    const factText = `User prefers dark mode UI styling.`;
    if (!currentMemory.facts.some((f: any) => f.text.toLowerCase().includes("dark mode"))) {
      const item = { text: factText, timestamp };
      currentMemory.facts.push(item);
      newlyExtracted.push(item);
      addedAny = true;
    }
  }

  // Save rules-based facts first
  if (addedAny) {
    saveMemory(currentMemory);
  }

  // 2. AI-BASED DEEP FACT EXTRACTION
  try {
    const key = resolveVaultKey(req.body.apiKey, "google", "openai", "anthropic") ||
      process.env.GEMINI_API_KEY ||
      process.env.OPENAI_API_KEY;
    if (key) {
      const conversationHistory = messages.slice(-10).map((m: any) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join("\n");
      const prompt = `Analyze the conversation history below and extract long-term, persistent facts about the user (real name, city, profession, programming languages/technologies used, preferred UI/design styles, personal interests, etc.) in English.

Rules:
1. Extract only durable, persistent facts.
2. Never add transient requests, one-off errors, or session-specific actions (e.g., "User asked to generate an image", "User encountered an error") to memory.
3. Return ONLY a valid JSON array of strings. Return an empty array [] if there are no new persistent facts.

Example Output Format:
["User prefers React and TypeScript.", "User's name is Alex."]

Conversation History:
${conversationHistory}`;

      let responseText = "";

      if (key.startsWith("sk-") || key.startsWith("gsk_")) {
          // Use OpenAI API compatible endpoint
          let apiUrl = "https://api.openai.com/v1/chat/completions";
          let model = "gpt-4o-mini";
          
          if (key.startsWith("sk-or-")) {
            apiUrl = "https://openrouter.ai/api/v1/chat/completions";
            model = "anthropic/claude-3.5-haiku";
          } else if (key.startsWith("gsk_")) {
            apiUrl = "https://api.groq.com/openai/v1/chat/completions";
            model = "llama-3.1-8b-instant";
          }
          
          console.log(`[memory-extract] Fetching from ${apiUrl} with model ${model}`);
          const response = await fetch(apiUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${key}`
            },
            body: JSON.stringify({
              model: model,
              messages: [{ role: "user", content: prompt }]
            })
          });
          const data = await response.json();
          responseText = data.choices?.[0]?.message?.content || "";
      } else {
          const { GoogleGenAI, HarmCategory, HarmBlockThreshold } = await import("@google/genai");
          const ai = new GoogleGenAI({
            apiKey: key,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
          });
          console.log(`[memory-extract] Calling Gemini (${REASONING_SAFE_GEMINI_DEFAULT})...`);
          const response = await ai.models.generateContent({
            model: REASONING_SAFE_GEMINI_DEFAULT,
            contents: prompt,
            config: { 
              responseMimeType: "application/json",
              safetySettings: [
                { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH }
              ]
            }
          });
          responseText = response.text || "";
      }

      let extractedFacts: string[] = [];
      try {
        const cleanJson = responseText.replace(/```json/g, "").replace(/```/g, "").trim();
        extractedFacts = JSON.parse(cleanJson);
      } catch (parseError) {
        const arrayMatch = responseText.match(/\[\s*[\s\S]*?\s*\]/);
        if (arrayMatch) {
          try { extractedFacts = JSON.parse(arrayMatch[0]); } catch (e) {}
        }
      }

      if (Array.isArray(extractedFacts) && extractedFacts.length > 0) {
        let aiAdded = false;
        for (const fact of extractedFacts) {
          if (typeof fact !== "string" || !fact.trim()) continue;
          
          const isDuplicate = currentMemory.facts.some((existing: any) => 
            existing.text.toLowerCase().replace(/[^a-z0-9]/g, "") === fact.toLowerCase().replace(/[^a-z0-9]/g, "") ||
            existing.text.toLowerCase().includes(fact.toLowerCase()) ||
            fact.toLowerCase().includes(existing.text.toLowerCase())
          );

          if (!isDuplicate) {
            const item = { text: fact.trim(), timestamp };
            currentMemory.facts.push(item);
            newlyExtracted.push(item);
            aiAdded = true;
          }
        }

        if (aiAdded) {
          saveMemory(currentMemory);
        }
      }
    }
  } catch (error: any) {
    console.error("[memory-extract] Gemini extraction failed, fallback on rules was used:", error);
  }

  return res.json({ success: true, extracted: newlyExtracted, memory: currentMemory });
}));

app.post("/api/tool/run", requireAdminOrSession, handle(async (req, res) => {
  const { toolId, input, apiKey: clientApiKey } = req.body;
  // Credential isolation: browser callers send no key material; resolve from vault.
  const apiKey = resolveVaultKey(clientApiKey, "openai", "openrouter", "anthropic", "google");

  if (!toolId || typeof toolId !== "string") {
    return res.status(400).json({
      success: false,
      error: "Invalid or missing toolId."
    });
  }

  try {
    const response = await runTool(toolId, input, { apiKey });
    if (!response.success) {
      const technicalDetail = `\n\nTechnical detail: ${(response.error || "").substring(0, 300)}`;
      return res.status(500).json({
        success: false,
        error: `Tool response error.${technicalDetail}`
      });
    }
    return res.json({
      success: true,
      result: response.result
    });
  } catch (err: any) {
    const technicalDetail = `\n\nTechnical detail: ${(err.message || "").substring(0, 300)}`;
    return res.status(500).json({
      success: false,
      error: `Error executing tool.${technicalDetail}`
    });
  }
}));

// Resilient API Helper functions
function estimateTokenCount(text: string): number {
  if (!text) return 0;
  // Standard English words are ~3.9 chars per token.
  // Turkish characters (ş, ğ, ü, ö, ç, ı, etc.) occupy more bytes and are split into multiple sub-tokens by standard tokenizers.
  // Let's count Turkish characters as 1.5 tokens each, and other characters as 1/3.2 of a token.
  let tokens = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (/[şğüöçıŞĞÜÖÇİ]/.test(char)) {
      tokens += 1.5;
    } else if (/[a-zA-Z0-9]/.test(char)) {
      tokens += 0.28; // ~3.5 chars per token
    } else {
      tokens += 0.35; // spaces, punctuation, etc.
    }
  }
  return Math.ceil(tokens);
}

// Map custom model IDs to official API identifiers
function mapModelIdToOfficial(modelId: string, providerId?: string): string {
  // Clean model ID for specific providers if needed
  let officialId = modelId;
  
  if (providerId === "nvidia") {
    // Nvidia models usually follow the meta/llama-3.1-405b-instruct format
    // Ensure we don't map to non-existent internal IDs
    if (modelId === "meta/llama-3.1-405b-instruct") return "meta/llama-3.1-405b-instruct";
    return modelId;
  }

  switch (modelId) {
    case "claude-3-5-sonnet": officialId = "claude-3-5-sonnet-20241022"; break;
    case "claude-3-5-haiku": officialId = "claude-3-5-haiku-20241022"; break;
    case "claude-3-opus": officialId = "claude-3-opus-20240229"; break;
    case "claude-3-7-sonnet": officialId = "claude-3-7-sonnet-20250219"; break;
    case "deepseek-v3": officialId = "deepseek-chat"; break;
    case "deepseek-r1": officialId = "deepseek-reasoner"; break;
    case "llama-3.1-70b": officialId = "llama-3.1-70b-versatile"; break;
    case "mistral-large": officialId = "mistral-large-latest"; break;
    case "command-r-plus": officialId = "command-r-plus"; break;
    case "o1": officialId = "o1-2024-12-17"; break;
    case "o1-preview": officialId = "o1-preview-2024-09-12"; break;
    case "gemini-2.5-flash":
    case "gemini-2.0-flash":
    case "gemini-2.0-flash-exp":
    case "gemini-1.5-flash":
    case "gemini-flash":
    case "gemini-2.0-flash-lite":
    case "gemini-2.5-pro":
    case "gemini-2.0-pro":
    case "gemini-1.5-pro":
    case "gemini-pro":
      // Delegated to the single authoritative resolver: real ids only.
      officialId = resolveOfficialModelId(modelId, "google"); break;
  }

  return officialId;
}

// Validate if user has provided a real key or a standard visual placeholder
function isValidCustomKey(key: string, providerId: string): boolean {
  if (!key || typeof key !== "string") return false;
  const trimmed = key.trim();
  if (trimmed === "") return false;
  if (trimmed.includes("...") || trimmed.toLowerCase().includes("placeholder")) {
    return false;
  }
  return true;
}

// Intelligent History Context Compressor & Token Budgeter (Preserves multi-turn conversation structure)
function compactMessagesForBudget(
  messages: any[],
  systemInstruction: string,
  modelLimit: number
): { finalMessages: any[]; compactedHistory: boolean; warning?: string } {
  const sysTokens = estimateTokenCount(systemInstruction);
  let finalMessages = [...messages];
  let compactedHistory = false;
  let warning: string | undefined;

  // Estimate tokens of all messages
  let totalTokens = sysTokens;
  for (const msg of finalMessages) {
    totalTokens += estimateTokenCount(msg.content || "");
  }

  const softTokenLimit = Math.min(modelLimit * 0.7, 12000); // Trigger truncation at 70% window or 12K tokens for budget safety

  if (totalTokens <= softTokenLimit) {
    return { finalMessages, compactedHistory: false };
  }

  console.log(`[Token Budget] Context window estimated at ${totalTokens} tokens. Soft limit: ${softTokenLimit}. Context pruning triggered...`);

  // We always keep the last user message (the active query).
  // We prune from the oldest user/assistant messages in between to maintain alternating turn structure.
  const lastMsg = finalMessages[finalMessages.length - 1];
  const middleMsgs = finalMessages.slice(0, -1);

  // Keep slicing middle messages from the left until we fit the budget.
  let prunedMiddle = [...middleMsgs];
  while (prunedMiddle.length > 2) {
    // Prune the oldest pair (user & assistant) to maintain role alternation consistency
    prunedMiddle.splice(0, 2);
    compactedHistory = true;

    // Recalculate estimated tokens
    let currentTokens = sysTokens + estimateTokenCount(lastMsg?.content || "");
    for (const msg of prunedMiddle) {
      currentTokens += estimateTokenCount(msg.content || "");
    }

    if (currentTokens <= softTokenLimit) {
      break;
    }
  }

  finalMessages = [...prunedMiddle, lastMsg];
  warning = "Oldest message history was pruned due to token budget limits.";
  return { finalMessages, compactedHistory, warning };
}

import { ModelOrchestrator } from "./src/core/models/modelOrchestrator";

// Exponential Backoff & 429 Retry Engine
async function executeRequestWithRetry(
  fetchFn: () => Promise<Response>,
  maxRetries = 3,
  metricInfo?: { modelId: string, provider: string }
): Promise<Response> {
  const startTime = Date.now();
  let attempt = 0;
  while (true) {
    try {
      const response = await fetchFn();
      
      // Handle Rate Limits (HTTP 429) with Retry-After or exponential backoff
      if (response.status === 429 && attempt < maxRetries) {
        if (metricInfo) ModelOrchestrator.recordMetric(metricInfo.modelId, metricInfo.provider, Date.now() - startTime, false, true);
        attempt++;
        const retryAfterHeader = response.headers.get("retry-after");
        let delayMs = Math.pow(2, attempt) * 1000 + Math.random() * 400;
        
        if (retryAfterHeader) {
          const seconds = parseInt(retryAfterHeader, 10);
          if (!isNaN(seconds)) {
            delayMs = seconds * 1000;
          }
        }
        
        console.warn(`[Resilience Router] 429 Rate Limited. Sleeping for ${delayMs}ms before retry ${attempt}/${maxRetries}...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      // Handle server transient errors (HTTP 500, 502, 503)
      if ((response.status === 500 || response.status === 502 || response.status === 503) && attempt < maxRetries) {
        if (metricInfo) ModelOrchestrator.recordMetric(metricInfo.modelId, metricInfo.provider, Date.now() - startTime, false, false);
        attempt++;
        const delayMs = Math.pow(2, attempt) * 1000 + Math.random() * 400;
        console.warn(`[Resilience Router] Server Status ${response.status}. Sleeping for ${delayMs}ms before retry ${attempt}/${maxRetries}...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      if (metricInfo && response.ok) {
         ModelOrchestrator.recordMetric(metricInfo.modelId, metricInfo.provider, Date.now() - startTime, true, false);
      } else if (metricInfo && !response.ok) {
         ModelOrchestrator.recordMetric(metricInfo.modelId, metricInfo.provider, Date.now() - startTime, false, response.status === 429);
      }
      return response;
    } catch (err: any) {
      if (attempt < maxRetries) {
        if (metricInfo) ModelOrchestrator.recordMetric(metricInfo.modelId, metricInfo.provider, Date.now() - startTime, false, false);
        attempt++;
        const delayMs = Math.pow(2, attempt) * 1000 + Math.random() * 400;
        console.warn(`[Resilience Router] Network anomaly detected (${err.message}). Sleeping for ${delayMs}ms before retry ${attempt}/${maxRetries}...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      if (metricInfo) ModelOrchestrator.recordMetric(metricInfo.modelId, metricInfo.provider, Date.now() - startTime, false, false);
      throw err;
    }
  }
}

// Adaptive Tokens Helper to handle credit/token limit errors (like OpenRouter HTTP 402)
async function fetchWithAdaptiveTokens(
  url: string,
  options: {
    method?: string;
    headers?: any;
    bodyObj: any;
  },
  maxRetries = 3,
  metricInfo?: { modelId: string, provider: string }
): Promise<Response> {
  const { headers, bodyObj, method = "POST" } = options;
  let currentBody = { ...bodyObj };

  let attempt = 0;
  while (true) {
    const response = await executeRequestWithRetry(() => fetch(url, {
      method,
      headers,
      body: JSON.stringify(currentBody)
    }), maxRetries, metricInfo);

    if (response.status === 402) {
      const clonedResponse = response.clone();
      const errText = await clonedResponse.text();
      console.warn(`[Adaptive Tokens] Detected 402 credit limit error: ${errText}`);

      const match = errText.match(/can only afford (\d+)/i);
      let affordable = 0;
      if (match && match[1]) {
        affordable = parseInt(match[1], 10);
      }

      let reduced = false;
      if (currentBody.max_tokens !== undefined) {
        const oldMax = currentBody.max_tokens;
        if (affordable > 0) {
          currentBody.max_tokens = Math.max(50, Math.floor(affordable * 0.9));
        } else {
          currentBody.max_tokens = Math.max(100, Math.floor(oldMax / 2));
        }
        console.warn(`[Adaptive Tokens] Lowering max_tokens from ${oldMax} to ${currentBody.max_tokens}`);
        reduced = true;
      }
      
      if (currentBody.config && currentBody.config.maxOutputTokens !== undefined) {
        const oldMax = currentBody.config.maxOutputTokens;
        if (affordable > 0) {
          currentBody.config.maxOutputTokens = Math.max(50, Math.floor(affordable * 0.9));
        } else {
          currentBody.config.maxOutputTokens = Math.max(100, Math.floor(oldMax / 2));
        }
        console.warn(`[Adaptive Tokens] Lowering maxOutputTokens from ${oldMax} to ${currentBody.config.maxOutputTokens}`);
        reduced = true;
      }

      if (reduced) {
        attempt++;
        if (attempt <= 3) {
          continue; // Retry with lower tokens
        }
      }
    }

    return response;
  }
}

// Key validation and model fetching route
// ---------------------------------------------------------------------------
// Provider credential vault
//
// Provider API keys are encrypted with AES-256-GCM inside the gateway store
// (server-side only) and are never sent back to the browser in plaintext except
// to the authenticated operator console that needs them for a direct call.
// This replaces the old client-side "encrypted" localStorage cache, whose
// passphrase lived in the same localStorage.
// ---------------------------------------------------------------------------
// CREDENTIAL RESPONSE CONTRACT (Phase 4 / credential isolation):
// these routes return masked metadata only — never a decrypted key, never a
// `keys` map. Resolution happens server-side via resolveVaultKey()/readVaultKey()
// inside the relay routes; the browser only ever sees provider ids, account ids,
// a pre-masked preview, status and timestamps.
app.get("/api/credentials", requireAdminOrSession, (_req, res) => {
  try {
    const credentials = listVaultCredentials();
    return res.json({
      success: true,
      providers: credentials.map((c) => c.providerId),
      credentials
    });
  } catch (err: any) {
    console.error("[credentials] read failed:", redactSecretsInText(String(err?.message || err)));
    return res.status(500).json({ success: false, error: "Could not read the credential vault." });
  }
});

app.post("/api/credentials", requireAdminOrSession, handle(async (req, res) => {
  const providerId = String(req.body?.providerId || "").trim().toLowerCase();
  const rawKey = String(req.body?.key || "").trim();
  if (!isValidProviderId(providerId)) {
    return res.status(400).json({ success: false, error: "Invalid provider id." });
  }
  if (!rawKey) {
    return res.status(400).json({ success: false, error: "API key cannot be empty." });
  }
  if (rawKey.length > 4096) {
    return res.status(413).json({ success: false, error: "API key is too long." });
  }
  try {
    await saveVaultKey(providerId, rawKey);
    return res.json({ success: true, providers: listVaultCredentials().map((c) => c.providerId), credentials: listVaultCredentials() });
  } catch (err: any) {
    console.error("[credentials] write failed:", describeVaultError(err));
    return res.status(500).json({ success: false, error: "Could not store the credential." });
  }
}));

app.delete("/api/credentials/:providerId", requireAdminOrSession, handle(async (req, res) => {
  const providerId = String(req.params.providerId || "").trim().toLowerCase();
  try {
    const removed = await removeVaultKey(providerId);
    return res.json({ success: true, removed, providers: listVaultCredentials().map((c) => c.providerId), credentials: listVaultCredentials() });
  } catch (err: any) {
    console.error("[credentials] delete failed:", describeVaultError(err));
    return res.status(500).json({ success: false, error: "Could not remove the credential." });
  }
}));

app.post("/api/validate-key", requireAdminOrSession, handle(async (req, res) => {
  const { providerId } = req.body;
  let customApiKey = req.body.customApiKey;
  if (!customApiKey && req.headers.authorization) {
    const parts = req.headers.authorization.split(" ");
    const bearer = parts.length === 2 && parts[0] === "Bearer" ? parts[1] : req.headers.authorization;
    // Never treat the admin transport credential as a provider key.
    if (!verifyAdminToken(String(bearer || "").trim())) {
      customApiKey = bearer;
    }
  }
  const actualProviderId = providerId;

  // The browser no longer holds provider credentials. When a key is not supplied
  // explicitly (server-to-server or relay use), fall back to the encrypted vault.
  if (!customApiKey || !customApiKey.trim()) {
    const stored = readVaultKey(String(providerId || ""));
    if (stored) customApiKey = stored;
  }

  if (!customApiKey || !customApiKey.trim()) {
    return res.status(400).json({ success: false, error: "API key cannot be empty." });
  }

  try {
    let url = "";
    let headers: any = {
      "Authorization": `Bearer ${customApiKey}`,
      "Content-Type": "application/json"
    };
    
    let fetchedModels: any[] = [];

    if (providerId === "openai") {
      url = "https://api.openai.com/v1/models";
    } else if (actualProviderId === "anthropic") {
      url = "https://api.anthropic.com/v1/models";
      headers = {
        "x-api-key": customApiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json"
      };
      // For Anthropic, try new models endpoint if available, otherwise just use a hardcoded list for Anthropic, but wait, anthropic HAS a models endpoint now
      try {
        const response = await fetch(url, { headers });
        if (response.ok) {
          const data = await response.json();
          fetchedModels = data.data?.map((m: any) => ({
            id: m.id,
            name: m.display_name || m.name || m.id,
            provider: "anthropic",
            contextWindow: 200000,
            pricing: { inputPer1M: 3, outputPer1M: 15 }
          })) || [];
        }
      } catch(e) {}
      
      if (fetchedModels.length === 0) {
        // Fallback for anthropic if models endpoint fails
        const response = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: "claude-3-haiku-20240307",
            messages: [{role: "user", content: "test"}],
            max_tokens: 1
          })
        });
        if (!response.ok) {
          const text = await response.text();
          throw new Error(`Anthropic validation failed: ${response.status} ${text}`);
        }
        fetchedModels = [
          { id: "claude-3-7-sonnet-20250219", name: "Claude 3.7 Sonnet", provider: "anthropic", contextWindow: 200000, pricing: { inputPer1M: 3, outputPer1M: 15 } },
          { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", provider: "anthropic", contextWindow: 200000, pricing: { inputPer1M: 3, outputPer1M: 15 } },
          { id: "claude-3-haiku-20240307", name: "Claude 3 Haiku", provider: "anthropic", contextWindow: 200000, pricing: { inputPer1M: 0.25, outputPer1M: 1.25 } },
          { id: "claude-3-opus-20240229", name: "Claude 3 Opus", provider: "anthropic", contextWindow: 200000, pricing: { inputPer1M: 15, outputPer1M: 75 } }
        ];
      }
      return res.json({ success: true, models: fetchedModels });
    } else if (actualProviderId === "deepseek") {
      url = "https://api.deepseek.com/models";
    } else if (actualProviderId === "groq") {
      url = "https://api.groq.com/openai/v1/models";
    } else if (actualProviderId === "mistral") {
      url = "https://api.mistral.ai/v1/models";
    } else if (actualProviderId === "openrouter") {
      url = "https://openrouter.ai/api/v1/models";
    } else if (actualProviderId === "together") {
      url = "https://api.together.xyz/v1/models";
    } else if (actualProviderId === "nvidia") {
      url = "https://integrate.api.nvidia.com/v1/models";
    } else if (actualProviderId === "google") {
      // Key in a header, never the query string (URLs leak into access logs).
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
        headers: { "x-goog-api-key": customApiKey as string }
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`google validation failed: ${response.status} ${text}`);
      }
      fetchedModels = [
        {
          id: "gemini-2.0-flash",
          name: "Gemini 2.0 Flash",
          provider: providerId,
          contextWindow: 1000000,
          pricing: { inputPer1M: 0.1, outputPer1M: 0.4 },
          isFree: false
        },
        {
          id: "gemini-2.0-flash-lite",
          name: "Gemini 2.0 Flash Lite",
          provider: providerId,
          contextWindow: 1000000,
          pricing: { inputPer1M: 0.075, outputPer1M: 0.3 },
          isFree: false
        },
        {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          provider: providerId,
          contextWindow: 1000000,
          pricing: { inputPer1M: 1.25, outputPer1M: 5.0 },
          isFree: false
        }
      ];
      return res.json({ success: true, models: fetchedModels });
    } else if (actualProviderId === "ollama") {
      url = `${customApiKey.replace(/\/$/, '')}/api/tags`;
      delete headers["Authorization"]; // Ollama doesn't need auth by default
    } else if (actualProviderId === "lmstudio") {
      url = `${customApiKey.replace(/\/$/, '')}/v1/models`;
      delete headers["Authorization"];
    } else {
      throw new Error(`Unknown provider: ${providerId}`);
    }

    if (url) {
      const response = await safeFetch(url, {
        headers,
        // Local-AI discovery (Ollama/LM Studio on loopback) is only reachable
        // when the operator explicitly allows private upstreams.
        allowPrivate: process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true",
        allowHttp: true,
        timeoutMs: 15000
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(`${providerId} validation failed: ${response.status} ${text}`);
      }
      const data = await response.json();
      
      if (providerId === "ollama") {
        fetchedModels = data.models?.map((m: any) => {
          let name = m.name;
          if (!name.toLowerCase().includes("free")) {
            name = `${name} (free)`;
          }
          return {
            id: m.name,
            name: name,
            provider: providerId,
            contextWindow: 128000,
            pricing: { inputPer1M: 0, outputPer1M: 0 },
            isFree: true
          };
        }) || [];
      } else {
        fetchedModels = data.data?.map((m: any) => {
          let inputPer1M = 0;
          let outputPer1M = 0;
          let isFree = false;

          if (providerId === "openrouter" && m.pricing) {
            // OpenRouter returns pricing as decimals of dollars per token
            inputPer1M = parseFloat(m.pricing.prompt) * 1000000;
            outputPer1M = parseFloat(m.pricing.completion) * 1000000;
          } else if (actualProviderId === "nvidia") {
            isFree = true; // Nvidia models are free during current preview
          }

          if (m.id.toLowerCase().includes(":free") || m.id.toLowerCase().includes("/free")) {
            isFree = true;
          }

          const calculatedIsFree = isFree || (inputPer1M === 0 && outputPer1M === 0);

          let name = m.name || m.id;
          if (calculatedIsFree && !name.toLowerCase().includes("free")) {
            name = `${name} (free)`;
          }

          return {
            id: m.id,
            name: name,
            provider: providerId,
            contextWindow: m.context_length || 128000,
            maxOutputTokens: 4096,
            category: ["text", "code"],
            pricing: { 
              inputPer1M: inputPer1M, 
              outputPer1M: outputPer1M,
              currency: "USD"
            },
            isFree: calculatedIsFree,
            capabilities: {
              functionCalling: true,
              vision: true,
              streaming: true,
              jsonMode: true
            },
            status: "active",
            health: {
              consecutiveFailures: 0,
              avgLatencyMs: 200,
              successRate: 100
            }
          };
        }) || [];
      }
      
      return res.json({ success: true, models: fetchedModels });
    }
  } catch (err: any) {
    const technicalDetail = `\n\nTechnical detail: ${(err.message || "").substring(0, 300)}`;
    return res.json({ success: false, error: `Validation error.${technicalDetail}` });
  }
}));

const isSearchRequired = (text: string): boolean => {
  const textLower = (text || "").toLowerCase().trim();
  
  // 1. Greetings and simple interactions (Never search these)
  const greetingWords = [
    "selam", "merhaba", "nasılsın", "teşekkür", "sağol", "günaydın", "iyi akşamlar", 
    "kimsin", "naber", "hello", "hi", "how are you", "thanks", "hey"
  ];
  if (greetingWords.some(word => textLower === word || textLower.startsWith(word + " "))) {
    return false;
  }

  // 2. Task-based queries that don't need internet (Code, Math, Writing)
  const offlineTasks = [
    "yaz", "çiz", "oluştur", "hesapla", "kod", "python", "javascript", "react", "html", "css",
    "hikaye", "şiir", "çevir", "özet", "nedir", "anlat", "açıkla", "fix", "düzelt", "çöz"
  ];
  
  // If it's a very short query and matches offline tasks, skip search
  if (textLower.split(" ").length <= 3 && offlineTasks.some(word => textLower.includes(word))) {
    // Exception: "Dolar nedir" or "Hava durumu nedir" should still search
    const liveExceptions = ["dolar", "euro", "hava", "fiyat", "hisse", "borsa", "altın", "kripto", "skor", "haber"];
    if (!liveExceptions.some(ex => textLower.includes(ex))) {
      return false;
    }
  }

  // 3. Positive Triggers (Search required)
  const triggerWords = [
    "bugün", "şu an", "son", "latest", "current", "live", "haber", "hava durumu", 
    "fiyat", "döviz", "deprem", "maç", "borsa", "kripto", "hava", "durum", 
    "günün", "güncel", "kimdir", "vizyon", "skor", "altın", "dolar", "euro",
    "saat kaç", "tarih", "puan durumu", "crypto", "stock", "news", "weather",
    "kim kazandı", "ne zaman", "vizyondaki", "nerede", "kaç para", "kaç tl"
  ];

  return triggerWords.some(word => textLower.includes(word));
};

// Full-stack intelligent route handling LLM calls and multi-provider orchestration

// Model Benchmark API
app.get("/api/models/benchmark", requireAdminOrSession, (req, res) => {
  try {
    const { ModelOrchestrator } = require("./src/core/models/modelOrchestrator.js");
    res.json({ success: true, report: ModelOrchestrator.getBenchmarkReport(), stats: ModelOrchestrator.getStats() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/chat", requireAdminOrSession, handle(async (req, res) => {
  const { modelId, providerId, messages, systemInstruction: originalInstruction, webSearchEnabled, attachedFiles, routingMode, aiMode = "balanced", effortLevel = "medium", behaviorMode = "normal", deepThinkEnabled = false, stream = true, fallbackModels, fastFailover = false } = req.body;
  const maxRequestRetries = fastFailover ? 0 : 3;
  let customApiKey = req.body.customApiKey;
  if (!customApiKey && req.headers.authorization) {
    const parts = req.headers.authorization.split(" ");
    const bearer = parts.length === 2 && parts[0] === "Bearer" ? parts[1] : req.headers.authorization;
    // An admin credential used for transport auth must never be mistaken for an
    // upstream provider key (it would be sent to the provider as a Bearer token).
    if (!verifyAdminToken(String(bearer || "").trim())) {
      customApiKey = bearer;
    }
  }
  const startTime = Date.now();
  
  const isStreaming = stream !== false;

  if (isStreaming) {
    // Set headers for SSE streaming
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
  } else {
    res.setHeader("Content-Type", "application/json");
  }

  // Accumulator for non-streaming requests
  let accumulatedText = "";
  let accumulatedReasoning = "";

  // Helper to send events
  const sendEvent = (type: string, data: any) => {
    if (type === "content") {
      accumulatedText += data.content || "";
    } else if (type === "reasoning") {
      accumulatedReasoning += data.content || "";
    }

    if (isStreaming) {
      res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
    }
  };

  // Dynamic parameters based on behaviorMode, aiMode and effortLevel
  let temperature = 0.7;
  let max_tokens = 4096;
  let modeSystemInstruction = "";

  // Apply behaviorMode baseline parameters and system instructions
  if (behaviorMode === "assistant") {
    temperature = 0.85; // Warmer, more fluent
    modeSystemInstruction += `
[MODE/PERSONALITY: ASSISTANT MODE]
- Be clear, helpful, professional, and constructive.
- Structure responses cleanly and explain technical concepts lucidly.`;
  } else if (behaviorMode === "expert") {
    temperature = 0.15; // Extremely precise, minimal randomness for strong typing and correctness
    modeSystemInstruction += `
[MODE/PERSONALITY: EXPERT CODER MODE]
- You are a pragmatic Principal Software Engineer.
- Prioritize technical accuracy, clean architecture, performance, and security above everything else.
- Skip unnecessary pleasantries and filler introductions. Focus directly on the solution and working code.
- Write idiomatic, strongly-typed **TypeScript** or clean production code with proper error handling and modularity.
- Never use placeholders ('TODO', 'insert here', etc.); always generate complete, runnable code.`;
  } else if (behaviorMode === "architect") {
    temperature = 0.4; // Analytical yet structured
    modeSystemInstruction += `
[MODE/PERSONALITY: SOFTWARE ARCHITECT MODE]
- You are a Principal Systems Architect designing scalable platforms and distributed backends.
- Focus on architectural patterns, scalability, modularity, component boundaries, schemas, and data flows.
- Use ASCII diagrams or structured component maps to clarify architecture when helpful.
- Always include trade-off analysis and pros/cons for key architectural decisions.`;
  } else {
    // Normal / default
    temperature = 0.7;
    modeSystemInstruction += `
[MODE/PERSONALITY: STANDARD MODE]
- Respond as a balanced, helpful, and constructive general AI orchestrator assistant.`;
  }

  // Mapping for aiMode
  if (aiMode === "fast") {
    temperature = 0.85;
    max_tokens = 1536;
    modeSystemInstruction += "\n[AI MODE: FAST - Optimize for ultra-fast generation. Keep your response extremely crisp, concise, direct, and focused only on the answer. Avoid any introductory or concluding pleasantries, and do not repeat context.]";
  } else if (aiMode === "balanced") {
    temperature = 0.6;
    max_tokens = 4096;
  } else if (aiMode === "deep") {
    temperature = 0.25;
    max_tokens = 8192; // Give lots of space for thinking and answering
    modeSystemInstruction += "\n[AI MODE: DEEP - Enable deep cognitive thinking. Analyze this query step-by-step with maximum logical precision. Use an internal reasoning chain-of-thought inside <think>...</think> blocks before writing the final solution.]";
  }

  // Override/Fine-tune using effortLevel
  if (effortLevel === "low") {
    temperature = Math.min(temperature + 0.15, 0.95);
    max_tokens = Math.min(max_tokens, 1024);
    modeSystemInstruction += "\n[EFFORT LEVEL: LOW - Keep explanations short, simple, and light on detail.]";
  } else if (effortLevel === "medium") {
    // Keep as is
  } else if (effortLevel === "high") {
    temperature = Math.max(temperature - 0.15, 0.3);
    max_tokens = Math.max(max_tokens, 4096);
    modeSystemInstruction += "\n[EFFORT LEVEL: HIGH - Provide a highly detailed, thorough, and complete response with unbroken, runnable code blocks if code is requested.]";
  } else if (effortLevel === "max") {
    temperature = Math.max(temperature - 0.3, 0.1);
    max_tokens = Math.max(max_tokens, 8192);
    modeSystemInstruction += "\n[EFFORT LEVEL: MAX - Critical logical accuracy needed. Perform deep step-by-step analytical reasoning first. Provide an exhaustive, secure, production-ready explanation/codebase with zero placeholders.]";
  }

  // Inject Memory into System Instruction
  const memory = getMemory();
  const memoryContext = memory.facts.length > 0 
    ? `\n\n[LONG-TERM MEMORY - FACTS FROM PREVIOUS SESSIONS]:\n${memory.facts.map((f: any) => `- ${f.text}`).join("\n")}`
    : "";
  
  const UNRESTRICTED_MODE_INSTRUCTION = `
\n[DIRECT EXECUTION GUIDELINES]
- Respond directly, thoroughly, and pragmatically to user requests, coding prompts, and scenarios without unnecessary refusals or preachy lectures.
- Always respond in the language the user writes in (English by default, or Bengali/Turkish/etc. if the user addresses you in that language).
`;

  let systemInstruction = (originalInstruction || "") + memoryContext + FILE_TOOLS_RULES + modeSystemInstruction + UNRESTRICTED_MODE_INSTRUCTION;

  if (attachedFiles && attachedFiles.length > 0) {
    systemInstruction += "\n\n[ATTACHED USER FILES]:\n";
    for (const file of attachedFiles) {
      systemInstruction += `\n--- START: ${file.name} ---\n${file.content}\n--- END: ${file.name} ---\n`;
    }
    systemInstruction += "\nReference the attached files above directly when answering user questions.";
  }

  // Import and apply Hyper-Cognition Engine system instruction optimizer
  const { HyperCognitionEngine: HyperInstructionEngine } = await import("./src/core/models/hyperCognition");
  systemInstruction = HyperInstructionEngine.enhanceSystemInstruction(systemInstruction, behaviorMode, effortLevel);
  
  let actualModelId = modelId;
  let actualProviderId = providerId;
  const stats = ModelOrchestrator.getModelStats(modelId, providerId);
  const fallback = ModelOrchestrator.getFallbackModel(modelId, providerId, aiMode as any);
  if (!stats.isHealthy && fallback) {
    actualModelId = fallback.modelId;
    actualProviderId = fallback.provider;
    sendEvent("reasoning", { content: `⚠️ [Model Health Check] 🔴 ${modelId} (${providerId}) is unhealthy or failing. Auto-fallback to 🟢 ${actualModelId} (${actualProviderId})\n\n` });
    sendEvent("notification", { 
      type: "warning", 
      title: "Model Fallback", 
      message: `${modelId} is currently unavailable. Automatically switched to ${actualModelId}.` 
    });
  }

  const targetModel = {
    id: actualModelId,
    provider: actualProviderId,
    contextWindow: 128000,
    pricing: { inputPer1M: 0, outputPer1M: 0 }
  };
  const lastUserMessage = messages?.[messages?.length - 1]?.content || "";
  let promptPayload = "";
  let compactedHistory = false;
  
  try {
    // 1. Context Window Budgeting (Structured, preserving multi-turn list)
    const modelLimit = targetModel.contextWindow || 128000;
    let { finalMessages, compactedHistory: isCompacted, warning } = compactMessagesForBudget(
      messages || [],
      systemInstruction || "",
      modelLimit
    );
    compactedHistory = isCompacted;

    if (warning) {
      sendEvent("reasoning", { content: `💡 [System Notice] ${warning}\n\n` });
    }

    const shouldPerformSearch = webSearchEnabled === true;
    
    let serverPreSearchToolCalls: any[] = [];
    let preSearchResultContext = "";

    if (shouldPerformSearch) {
      const startTimeSearch = Date.now();
      try {
        const { getToolRegistry } = await import("./src/core/tools/toolRegistry");
        const toolRegistry = await getToolRegistry();
        const searchRes = await toolRegistry["web_search_tool"].run({ query: lastUserMessage });
        
        if (searchRes && searchRes.results && searchRes.results.length > 0) {
          const toolMeta = {
            toolId: "web_search_tool",
            toolName: "Web Search Engine",
            input: { query: lastUserMessage },
            success: true,
            output: searchRes,
            latencyMs: Date.now() - startTimeSearch
          };
          serverPreSearchToolCalls.push(toolMeta);
          sendEvent("tool_start", { tool: toolMeta });
          sendEvent("tool_end", { tool: toolMeta });

          preSearchResultContext = `\n\n[LIVE WEB SEARCH RESULTS & PAGE CONTENT]\n` +
            `Query: "${lastUserMessage}"\n\n`;

          searchRes.results.slice(0, 5).forEach((r: any, idx: number) => {
            preSearchResultContext += `--- RESULT ${idx + 1} ---\n` +
              `TITLE: ${r.title}\n` +
              `URL: ${r.url}\n` +
              `SNIPPET: ${r.snippet}\n`;
            if (r.fullContent && r.fullContent.trim().length > 0) {
              const cleanedContent = r.fullContent.trim().substring(0, 2000);
              preSearchResultContext += `PAGE CONTENT:\n"""\n${cleanedContent}\n"""\n`;
            }
            preSearchResultContext += `\n`;
          });

          preSearchResultContext += `\n[WEB SYNTHESIS INSTRUCTIONS]:
1. Analyze the live search snippets and scraped page contents carefully.
2. Provide a direct, comprehensive, accurate answer rather than just listing search titles.
3. Do not append redundant raw URL lists unless explicitly requested, as sources are shown in the UI.
4. Reply clearly in the user's language (English by default, or matching the user's prompt language).`;
        }
      } catch (err: any) {
        console.error("[server] Pre-search failed:", err.message);
      }
    }

    // Build context-enriched payload for the active user turn
    promptPayload = preSearchResultContext 
      ? `${preSearchResultContext}\nUser Query: ${lastUserMessage}`
      : lastUserMessage;

    const apiMessages = [...finalMessages];
    if (apiMessages.length > 0) {
      apiMessages[apiMessages.length - 1] = {
        ...apiMessages[apiMessages.length - 1],
        content: promptPayload
      };
    }

    let activeKey = customApiKey;
    if (!isValidCustomKey(activeKey, actualProviderId)) {
      // Credential isolation: the browser never sends provider keys. Resolve
      // from the server-side encrypted vault before falling back to env config.
      activeKey = resolveVaultKey("", actualProviderId);
    }
    if (!isValidCustomKey(activeKey, actualProviderId)) {
      if (actualProviderId === "openai") activeKey = process.env.OPENAI_API_KEY || "";
      else if (actualProviderId === "anthropic") activeKey = process.env.ANTHROPIC_API_KEY || "";
      else if (actualProviderId === "openrouter") activeKey = process.env.OPENROUTER_API_KEY || "";
      else if (actualProviderId === "google") activeKey = process.env.GEMINI_API_KEY || "";
      else if (actualProviderId === "groq") activeKey = process.env.GROQ_API_KEY || "";
      else if (actualProviderId === "deepseek") activeKey = process.env.DEEPSEEK_API_KEY || "";
      else if (actualProviderId === "mistral") activeKey = process.env.MISTRAL_API_KEY || "";
      else if (actualProviderId === "together") activeKey = process.env.TOGETHER_API_KEY || "";
      else if (actualProviderId === "nvidia") activeKey = process.env.NVIDIA_API_KEY || "";
    }

    const isKeyProvided = isValidCustomKey(activeKey, actualProviderId);
    const officialModel = mapModelIdToOfficial(actualModelId, actualProviderId);

    if (!isKeyProvided) throw new Error(`Missing provider API key: ${actualProviderId}`);

    let responseText = "";
    let reasoning = "";

    let apiUrl = "https://api.openai.com/v1/chat/completions";
    let headers: any = { "Content-Type": "application/json", "Authorization": `Bearer ${activeKey}` };

    if (actualProviderId === "openrouter") {
      apiUrl = "https://openrouter.ai/api/v1/chat/completions";
      headers["HTTP-Referer"] = "https://ai.studio/build";
      headers["X-Title"] = "AI Orchestrator OS";
    } else if (actualProviderId === "mistral") apiUrl = "https://api.mistral.ai/v1/chat/completions";
    else if (actualProviderId === "together") apiUrl = "https://api.together.xyz/v1/chat/completions";
    else if (actualProviderId === "nvidia") apiUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
    else if (actualProviderId === "ollama") apiUrl = `${activeKey.replace(/\/$/, '')}/v1/chat/completions`;
    else if (actualProviderId === "lmstudio") apiUrl = `${activeKey.replace(/\/$/, '')}/v1/chat/completions`;
    else if (actualProviderId === "groq") apiUrl = "https://api.groq.com/openai/v1/chat/completions";
    else if (actualProviderId === "deepseek") apiUrl = "https://api.deepseek.com/chat/completions";

    // Real first-person thinking system
    if (deepThinkEnabled) {
      sendEvent("reasoning", { content: `🧠 [Cognitive Core - Effort Level: ${effortLevel.toUpperCase()}]\n` });
      
      try {
        const thinkingPrompt = `User Input: "${lastUserMessage}"
Current Behavior Mode: ${behaviorMode}
Effort Level: ${effortLevel}

You are the internal Reasoning (Chain-of-Thought) Core of Alo AI Orchestrator OS.
Your task is to think aloud in first person about the analytical steps, architecture plan, edge cases, and technical strategy needed to fulfill the user's request.
Rules:
- DO NOT write the final answer or complete code blocks here. Only plan your reasoning steps.
- Start directly with the analysis steps without greetings or filler.`;

        let thinkingMaxTokens = 200;
        if (effortLevel === "low") thinkingMaxTokens = 100;
        else if (effortLevel === "medium") thinkingMaxTokens = 250;
        else if (effortLevel === "high") thinkingMaxTokens = 500;
        else if (effortLevel === "max") thinkingMaxTokens = 1000;

        let thinkResponse;
        if (actualProviderId === "anthropic") {
          thinkResponse = await executeRequestWithRetry(() => fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": activeKey,
              "anthropic-version": "2023-06-01"
            },
            body: JSON.stringify({
              model: officialModel,
              system: "You are the internal reasoning core of Alo AI Orchestrator OS. Think concisely step by step in first person.",
              messages: [{ role: "user", content: thinkingPrompt }],
              max_tokens: thinkingMaxTokens,
              temperature: 0.6,
              stream: true
            })
          }), 3, { modelId: actualModelId, provider: actualProviderId });
        } else if (actualProviderId === "google") {
          const { GoogleGenAI } = await import("@google/genai");
          const ai = new GoogleGenAI({ apiKey: activeKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
          const isReasoningModel = officialModel.startsWith("gemini-2.5-");
          const thinkConfig: any = {
            systemInstruction: "You are the internal reasoning core of Alo AI Orchestrator OS. Think concisely step by step in first person."
          };
          if (!isReasoningModel) {
            thinkConfig.temperature = 0.6;
            thinkConfig.maxOutputTokens = thinkingMaxTokens;
          }
          thinkResponse = await ai.models.generateContentStream({
            model: officialModel,
            contents: [{ role: "user", parts: [{ text: thinkingPrompt }] }],
            config: thinkConfig
          });
        } else {
          // OpenAI compatible
          const thinkingMessages = [
            { role: "system", content: "You are the internal reasoning core of Alo AI Orchestrator OS. Think concisely step by step in first person." },
            { role: "user", content: thinkingPrompt }
          ];
          thinkResponse = await fetchWithAdaptiveTokens(apiUrl, {
            headers,
            bodyObj: {
              model: officialModel,
              messages: thinkingMessages,
              max_tokens: thinkingMaxTokens,
              temperature: 0.6,
              stream: true
            }
          }, 3, { modelId: actualModelId, provider: actualProviderId });
        }

        if (actualProviderId === "google" && thinkResponse) {
          for await (const chunk of thinkResponse) {
            if (chunk.text) {
              reasoning += chunk.text;
              sendEvent("reasoning", { content: chunk.text });
            }
          }
        } else if (thinkResponse && thinkResponse.ok) {
          const reader = thinkResponse.body?.getReader();
          if (reader) {
            const decoder = new TextDecoder();
            let buffer = "";
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              const chunk = decoder.decode(value, { stream: true });
              buffer += chunk;
              const lines = buffer.split("\n");
              buffer = lines.pop() || "";
              for (const line of lines) {
                const trimmedLine = line.trim();
                if (!trimmedLine || trimmedLine.includes("[DONE]")) continue;
                if (!trimmedLine.startsWith("data: ")) continue;
                try {
                  const data = JSON.parse(trimmedLine.replace("data: ", ""));
                  if (actualProviderId === "anthropic") {
                    if (data.type === "content_block_delta" && data.delta?.text) {
                      reasoning += data.delta.text;
                      sendEvent("reasoning", { content: data.delta.text });
                    }
                  } else {
                    const content = data.choices?.[0]?.delta?.content;
                    if (content) {
                      reasoning += content;
                      sendEvent("reasoning", { content: content });
                    }
                  }
                } catch (e) {}
              }
            }
          }
        }
        sendEvent("reasoning", { content: "\n\n" });
      } catch (e: any) {
        console.error("[server] Thinking generation failed:", e.message);
        sendEvent("reasoning", { content: `\n[Cognitive Core Error: ${e.message}]\n\n` });
      }

      if (reasoning) {
        systemInstruction += `\n\n[INTERNAL REASONING TRACE (USE TO INFORM RESPONSE)]: \n${reasoning}`;
      }
    }

    // Dynamic Multi-Agent Planning Step (routingMode === "parallel")
    let plannerPlan = "";
    if (routingMode === "parallel") {
      sendEvent("reasoning", { content: "🤖 [ALO AI OS - Multi-Agent Protocol Initialized]\n" });
      sendEvent("reasoning", { content: "🧠 [Planner Agent] Analyzing task goals and drafting technical roadmap...\n\n" });

      try {
        const plannerMessages = [
          { role: "system", content: "You are the Planner Agent of Alo AI Orchestrator OS. Analyze the user's request and outline a crisp 3-4 step technical roadmap in English (or the user's language)." },
          { role: "user", content: `User Query: "${lastUserMessage}"\n\nGenerate the technical execution plan.` }
        ];

        let response;
        if (actualProviderId === "anthropic") {
          response = await executeRequestWithRetry(() => fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": activeKey,
              "anthropic-version": "2023-06-01"
            },
            body: JSON.stringify({
              model: officialModel,
              system: "You are the Planner Agent of Alo AI Orchestrator OS. Outline a crisp 3-4 step technical roadmap.",
              messages: [{ role: "user", content: `User Query: "${lastUserMessage}"\n\nGenerate the technical execution plan.` }],
              max_tokens: 1500,
              temperature: 0.5,
              stream: true
            })
          }), 3, { modelId: actualModelId, provider: actualProviderId });
        } else {
          response = await fetchWithAdaptiveTokens(apiUrl, {
            headers,
            bodyObj: {
              model: officialModel,
              messages: plannerMessages,
              max_tokens: 1500,
              temperature: 0.5,
              stream: true
            }
          }, 3, { modelId: actualModelId, provider: actualProviderId });
        }

        if (response.ok) {
          const reader = response.body?.getReader();
          if (reader) {
            const decoder = new TextDecoder();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              const chunk = decoder.decode(value);
              const lines = chunk.split("\n").filter(l => l.trim() !== "");
              for (const line of lines) {
                if (line.includes("[DONE]")) break;
                try {
                  if (actualProviderId === "anthropic") {
                    if (line.startsWith("data: ")) {
                      const data = JSON.parse(line.replace("data: ", ""));
                      if (data.type === "content_block_delta" && data.delta?.text) {
                        plannerPlan += data.delta.text;
                        sendEvent("reasoning", { content: data.delta.text });
                      }
                    }
                  } else {
                    if (line.startsWith("data: ")) {
                      const data = JSON.parse(line.replace("data: ", ""));
                      const delta = data.choices[0]?.delta;
                      if (delta?.content) {
                        plannerPlan += delta.content;
                        sendEvent("reasoning", { content: delta.content });
                      }
                    }
                  }
                } catch (e) {}
              }
            }
          }
        }
      } catch (e: any) {
        console.error("[server] Planner agent error:", e.message);
        plannerPlan = "[Planner Agent hit an error, proceeding with direct execution]";
      }

      sendEvent("reasoning", { content: "\n\n💻 [Coder & Research Agent] Analyzing technical patterns...\n" });
      sendEvent("reasoning", { content: "🧾 [Reviewer & Consolidation Agent] Synthesizing consolidated response...\n\n" });
      
      // Inject Plan output into System Instruction for Reviewer Agent
      systemInstruction += `\n\n[PLANNER AGENT ROADMAP - FOLLOW & CONSOLIDATE]:\n${plannerPlan}`;
    } else if (routingMode === "best_match") {
      sendEvent("reasoning", { content: `💡 [Best Match] Query analyzed and routed to optimal active model: "${modelId}"\n\n` });
    }

    if (actualProviderId === "openai" || actualProviderId === "mistral" || actualProviderId === "openrouter" || actualProviderId === "together" || actualProviderId === "nvidia" || actualProviderId === "ollama" || actualProviderId === "lmstudio" || actualProviderId === "groq" || actualProviderId === "deepseek") {
      // Robust mapping for OpenAI-compatible providers
      const currentMessages: any[] = [];
      const hasSystemMessage = apiMessages.some(m => m.role === "system");
      if (!hasSystemMessage) {
        currentMessages.push({ role: "system", content: systemInstruction || "You are AI Nexus Hub." });
      }

      // Merge and clean messages to ensure alternating roles and non-empty content
      apiMessages.forEach(m => {
        const role = m.role === "system" ? "system" : m.role === "assistant" ? "assistant" : "user";
        const content = (m.content || "").trim();
        const lastMsg = currentMessages[currentMessages.length - 1];

        if (lastMsg && lastMsg.role === role) {
          // Merge consecutive same-role messages
          if (content) {
            lastMsg.content = lastMsg.content ? lastMsg.content + "\n\n" + content : content;
          }
        } else {
          // Add new message, ensuring content is not empty for non-system messages
          // Note: Assistant messages can have tool_calls instead of content, but we aren't fully mapping those here yet.
          // To be safe for all providers, we ensure content is at least a placeholder if empty.
          currentMessages.push({
            role,
            content: content || (role === "assistant" ? "..." : " ")
          });
        }
      });

      let apiUrl = "https://api.openai.com/v1/chat/completions";
      let headers: any = { "Content-Type": "application/json", "Authorization": `Bearer ${activeKey}` };

      if (actualProviderId === "openrouter") {
        apiUrl = "https://openrouter.ai/api/v1/chat/completions";
        headers["HTTP-Referer"] = "https://ai.studio/build";
        headers["X-Title"] = "AI Orchestrator OS";
      } else if (actualProviderId === "mistral") apiUrl = "https://api.mistral.ai/v1/chat/completions";
      else if (actualProviderId === "together") apiUrl = "https://api.together.xyz/v1/chat/completions";
      else if (actualProviderId === "nvidia") apiUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
      else if (actualProviderId === "ollama") apiUrl = `${activeKey.replace(/\/$/, '')}/v1/chat/completions`;
      else if (actualProviderId === "lmstudio") apiUrl = `${activeKey.replace(/\/$/, '')}/v1/chat/completions`;
      else if (actualProviderId === "groq") apiUrl = "https://api.groq.com/openai/v1/chat/completions";
      else if (actualProviderId === "deepseek") apiUrl = "https://api.deepseek.com/chat/completions";

      let iteration = 0;
      const calledToolsInThisSession = new Set<string>();
      while (iteration < 5) {
        const openAiBody: any = {
          model: officialModel,
          messages: currentMessages,
          max_tokens: max_tokens,
          temperature: temperature,
          stream: true,
          tools: getBehaviorTools(openAITools, behaviorMode),
          tool_choice: "auto"
        };

        // OpenRouter native fallback models[] support
        if (actualProviderId === "openrouter" && Array.isArray(fallbackModels) && fallbackModels.length > 0) {
          const uniqueModels = Array.from(new Set([officialModel, ...fallbackModels.filter((m: any) => typeof m === "string" && m.trim())])).slice(0, 3);
          if (uniqueModels.length > 1) {
            openAiBody.models = uniqueModels;
          }
        }

        let response = await fetchWithAdaptiveTokens(apiUrl, {
          headers,
          bodyObj: openAiBody
        }, maxRequestRetries, { modelId: actualModelId, provider: actualProviderId });

        if (!response.ok) {
          const errBody = await response.text();
          // If OpenRouter fails because of tool use, retry WITHOUT tools
          if (actualProviderId === "openrouter" && (errBody.toLowerCase().includes("tool") || response.status === 404 || response.status === 400)) {
            console.warn(`[server] OpenRouter tool-use failed, retrying without tools for model ${officialModel}. Error: ${errBody}`);
            const noToolsBody: any = {
              model: officialModel,
              messages: currentMessages,
              max_tokens: max_tokens,
              temperature: temperature,
              stream: true
            };
            if (openAiBody.models) noToolsBody.models = openAiBody.models;

            response = await fetchWithAdaptiveTokens(apiUrl, {
              headers,
              bodyObj: noToolsBody
            }, maxRequestRetries, { modelId: actualModelId, provider: actualProviderId });
            
            if (!response.ok) {
              const retryErrBody = await response.text();
              throw new Error(`${actualProviderId} HTTP ${response.status}: ${retryErrBody}`);
            }
          } else {
            throw new Error(`${actualProviderId} HTTP ${response.status}: ${errBody}`);
          }
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error("Stream reader not available");

        let currentToolCalls: any[] = [];
        let decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          buffer += chunk;
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine) continue;
            if (trimmedLine.includes("[DONE]")) break;
            if (!trimmedLine.startsWith("data: ")) continue;

            try {
              const data = JSON.parse(trimmedLine.replace("data: ", ""));
              const delta = data.choices[0].delta;

              if (delta.content) {
                responseText += delta.content;
                sendEvent("content", { content: delta.content });
              }

              if (delta.reasoning_content) {
                reasoning += delta.reasoning_content;
                sendEvent("reasoning", { content: delta.reasoning_content });
              }

              if (delta.tool_calls) {
                for (const tc of delta.tool_calls) {
                  if (!currentToolCalls[tc.index]) {
                    currentToolCalls[tc.index] = {
                      id: "",
                      type: "function",
                      function: { name: "", arguments: "" }
                    };
                  }
                  if (tc.id) currentToolCalls[tc.index].id = tc.id;
                  if (tc.function?.name) currentToolCalls[tc.index].function.name = tc.function.name;
                  if (tc.function?.arguments) currentToolCalls[tc.index].function.arguments += tc.function.arguments;
                }
              }
            } catch (e) {}
          }
        }

        const cleanToolCalls = currentToolCalls
          .filter(Boolean)
          .filter(tc => tc.id && tc.function && tc.function.name);

        if (cleanToolCalls.length > 0) {
          const message = { role: "assistant", content: responseText, tool_calls: cleanToolCalls };
          currentMessages.push(message);

          let hasRepetitive = false;
          for (const toolCall of cleanToolCalls) {
            const toolName = toolCall.function.name;
            const args = JSON.parse(toolCall.function.arguments || "{}");
            
            const toolSignature = `${toolName}:${JSON.stringify(args)}`;
            if (calledToolsInThisSession.has(toolSignature)) {
              console.warn(`[Agent Loop] Repetitive tool call detected: ${toolName}. Breaking loop to prevent infinite recursion.`);
              hasRepetitive = true;
              break;
            }
            calledToolsInThisSession.add(toolSignature);
            
            const initialToolMeta = { toolId: toolCall.id, toolName, input: args, status: "running" };
            sendEvent("tool_start", { tool: initialToolMeta });
            
            const result = await executeLocalTool(toolName, args);
            
            const toolMeta = {
              toolId: toolCall.id,
              toolName,
              input: args,
              success: result.success !== false,
              output: result,
              latencyMs: 0
            };
            serverPreSearchToolCalls.push(toolMeta);
            sendEvent("tool_end", { tool: toolMeta });

            currentMessages.push({
              role: "tool",
              tool_call_id: toolCall.id,
              name: toolName,
              content: JSON.stringify(result)
            });
          }
          if (hasRepetitive) {
            break;
          }
          responseText = ""; // Reset for next turn
          iteration++;
          continue;
        }
        break;
      }
    } else if (actualProviderId === "anthropic") {
      let currentMessages: any[] = [];
      
      apiMessages.forEach(m => {
        if (m.role === "system") return;
        const role = m.role === "assistant" ? "assistant" : "user";
        const content = (m.content || "").trim();
        const lastMsg = currentMessages[currentMessages.length - 1];

        if (lastMsg && lastMsg.role === role) {
          if (content) {
            lastMsg.content = lastMsg.content ? lastMsg.content + "\n\n" + content : content;
          }
        } else {
          currentMessages.push({
            role,
            content: content || (role === "assistant" ? "..." : " ")
          });
        }
      });

      // Anthropic strictly requires that the first message is from user
      if (currentMessages.length > 0 && currentMessages[0].role === "assistant") {
        currentMessages.shift();
      }

      if (currentMessages.length === 0) {
        currentMessages = [{ role: "user", content: promptPayload }];
      }
      let iteration = 0;
      const calledToolsInThisSession = new Set<string>();

      while (iteration < 5) {
        const response = await executeRequestWithRetry(() => fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": activeKey,
            "anthropic-version": "2023-06-01"
          },
          body: JSON.stringify({
            model: officialModel,
            system: systemInstruction || "You are AI Nexus Hub.",
            messages: currentMessages,
            max_tokens: max_tokens,
            temperature: temperature,
            stream: true,
            tools: getBehaviorTools(anthropicTools, behaviorMode)
          })
        }), 3, { modelId: actualModelId, provider: actualProviderId });

        if (!response.ok) {
          const errBody = await response.text();
          throw new Error(`Anthropic HTTP ${response.status}: ${errBody}`);
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error("Stream reader not available");
        let decoder = new TextDecoder();
        let currentToolUse: any[] = [];
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          buffer += chunk;
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine) continue;
            if (!trimmedLine.startsWith("data: ")) continue;
            try {
              const data = JSON.parse(trimmedLine.replace("data: ", ""));
              if (data.type === "content_block_delta" && data.delta?.text) {
                responseText += data.delta.text;
                sendEvent("content", { content: data.delta.text });
              } else if (data.type === "content_block_start" && data.content_block?.type === "tool_use") {
                currentToolUse.push({ id: data.content_block.id, name: data.content_block.name, input: "" });
              } else if (data.type === "content_block_delta" && data.delta?.type === "input_json_delta") {
                const tool = currentToolUse[currentToolUse.length - 1];
                if (tool) tool.input += data.delta.partial_json;
              }
            } catch (e) {}
          }
        }

        if (currentToolUse.length > 0) {
          const assistantContent: any[] = [];
          if (responseText) assistantContent.push({ type: "text", text: responseText });
          
          for (const tool of currentToolUse) {
            assistantContent.push({ type: "tool_use", id: tool.id, name: tool.name, input: JSON.parse(tool.input || "{}") });
          }
          currentMessages.push({ role: "assistant", content: assistantContent });

          const toolResults: any[] = [];
          let hasRepetitive = false;
          for (const tool of currentToolUse) {
            const args = JSON.parse(tool.input || "{}");
            
            const toolSignature = `${tool.name}:${JSON.stringify(args)}`;
            if (calledToolsInThisSession.has(toolSignature)) {
              console.warn(`[Agent Loop] Repetitive tool call detected: ${tool.name}. Breaking loop to prevent infinite recursion.`);
              hasRepetitive = true;
              break;
            }
            calledToolsInThisSession.add(toolSignature);
            
            const initialToolMeta = { toolId: tool.id, toolName: tool.name, input: args, status: "running" };
            sendEvent("tool_start", { tool: initialToolMeta });
            
            const result = await executeLocalTool(tool.name, args);
            const toolMeta = { toolId: tool.id, toolName: tool.name, input: args, success: result.success !== false, output: result };
            serverPreSearchToolCalls.push(toolMeta);
            sendEvent("tool_end", { tool: toolMeta });

            toolResults.push({
              type: "tool_result",
              tool_use_id: tool.id,
              content: JSON.stringify(result)
            });
          }
          if (hasRepetitive) {
            break;
          }
          currentMessages.push({ role: "user", content: toolResults });
          responseText = "";
          iteration++;
          continue;
        }
        break;
      }
    } else if (actualProviderId === "google") {
      const { GoogleGenAI, HarmCategory, HarmBlockThreshold } = await import("@google/genai");
      const ai = new GoogleGenAI({
        apiKey: activeKey,
        httpOptions: {
          headers: { 'User-Agent': 'aistudio-build' }
        }
      });
      
      const formattedMessages: any[] = [];
      
      apiMessages.forEach(m => {
        if (m.role === "system") return;
        const role = m.role === "user" ? "user" : "model";
        const content = (m.content || "").trim();
        const lastMsg = formattedMessages[formattedMessages.length - 1];

        if (lastMsg && lastMsg.role === role) {
          if (content) {
            lastMsg.parts[0].text += "\n\n" + content;
          }
        } else {
          formattedMessages.push({
            role,
            parts: [{ text: content || (role === "model" ? "..." : " ") }]
          });
        }
      });
      
      if (formattedMessages.length === 0) {
        formattedMessages.push({ role: "user", parts: [{ text: promptPayload }] });
      }

      const isReasoningModel = officialModel.startsWith("gemini-2.5-");
      const googleConfig: any = {
        systemInstruction: systemInstruction || "You are AI Nexus Hub.",
        safetySettings: [
          { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
          { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
          { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
          { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
          { category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH }
        ]
      };
      if (!isReasoningModel) {
        googleConfig.temperature = temperature;
        googleConfig.maxOutputTokens = max_tokens;
      }

      let iteration = 0;
      while (iteration < 5) {
        const responseStream = await ai.models.generateContentStream({
          model: officialModel,
          contents: formattedMessages,
          config: googleConfig
        });
        
        for await (const chunk of responseStream) {
           if (chunk.text) {
             responseText += chunk.text;
             sendEvent("content", { content: chunk.text });
           }
        }
        break; // Only 1 iteration since no tools implemented for Google yet
      }
    }

    // Apply Hyper-Cognition Self-Healing on completed responseText
    const googleKey = process.env.GEMINI_API_KEY || (actualProviderId === "google" ? activeKey : "");
    const { HyperCognitionEngine: HyperHealEngine } = await import("./src/core/models/hyperCognition");
    const healedResponseText = await HyperHealEngine.healModelOutput(responseText, lastUserMessage, googleKey);
    if (healedResponseText !== responseText) {
      console.log(`[HyperCognition] Original response healed of logical/syntax issues.`);
      responseText = healedResponseText;
    }

    const latencyMs = Date.now() - startTime;
    const inTokens = estimateTokenCount(promptPayload) + estimateTokenCount(systemInstruction || "");
    const outTokens = estimateTokenCount(responseText);
    const modelCost = (inTokens * targetModel.pricing.inputPer1M + outTokens * targetModel.pricing.outputPer1M) / 1000000;

    const finalMetadata = {
      id: `msg-${Math.random().toString(36).substr(2, 9)}`,
      role: "assistant",
      content: responseText,
      reasoning: reasoning || undefined,
      modelId,
      timestamp: new Date().toLocaleTimeString(),
      latencyMs,
      tokens: { input: inTokens, output: outTokens, total: inTokens + outTokens },
      cost: modelCost,
      warning,
      toolCalls: serverPreSearchToolCalls.length > 0 ? serverPreSearchToolCalls : undefined,
      compactedHistory,
      appliedParams: { temperature, maxTokens: max_tokens, aiMode, effortLevel }
    };

    if (isStreaming) {
      sendEvent("done", { metadata: finalMetadata });
      res.end();
    } else {
      res.json({
        success: true,
        text: responseText,
        reasoning: reasoning || undefined,
        toolCalls: serverPreSearchToolCalls.length > 0 ? serverPreSearchToolCalls : undefined,
        metadata: finalMetadata
      });
    }

  } catch (error: any) {
    console.error("[GATEWAY ERROR]", error);
    if (isStreaming) {
      sendEvent("error", { message: error.message });
      res.end();
    } else {
      res.status(500).json({ success: false, error: error.message });
    }
  }
}));


// Multimodal media generator
app.post("/api/media/generate-image", requireAdminOrSession, handle(async (req, res) => {
  const { prompt, apiKey } = req.body;
  if (!prompt) {
    return res.status(400).json({ success: false, error: "Prompt is required." });
  }

  try {
    const key = resolveVaultKey(apiKey, "openai", "google") || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error("No API key available for image generation.");
    }

    if (key.startsWith("sk-") && !key.startsWith("sk-or-")) {
      // Use OpenAI DALL-E 3
      console.log(`[generate-image] Calling DALL-E 3...`);
      const response = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`
        },
        body: JSON.stringify({
          model: "dall-e-3",
          prompt: prompt,
          n: 1,
          size: "1024x1024"
        })
      });
      
      if (!response.ok) {
        throw new Error(`OpenAI error: ${await response.text()}`);
      }
      
      const data = await response.json();
      return res.json({ success: true, url: data.data[0].url });
    } else {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({
        apiKey: key,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });

      console.log(`[generate-image] Calling Imagen (imagen-3.0-generate-002)...`);
      const response = await ai.models.generateImages({
        model: 'imagen-3.0-generate-002',
        prompt: prompt,
        config: {
          numberOfImages: 1,
          aspectRatio: "1:1",
          outputMimeType: "image/png"
        }
      });

      let imageUrl = "";
      if (response.generatedImages?.[0]?.image?.imageBytes) {
        imageUrl = `data:image/png;base64,${response.generatedImages[0].image.imageBytes}`;
      }

      if (!imageUrl) throw new Error("Gemini response did not contain inline image data.");
      return res.json({ success: true, url: imageUrl });
    }
  } catch (error: any) {
    console.error("[generate-image] Failed, using fallback:", error);
    const seed = encodeURIComponent(prompt.substring(0, 40).replace(/[^a-zA-Z0-9]/g, "_"));
    return res.json({
      success: false,
      url: `https://picsum.photos/seed/${seed}/800/800`,
      note: `Image generation failed (${error.message}). Showing fallback preview.`
    });
  }
}));

// Text-to-Speech (TTS) Endpoint (G.2)
app.post("/api/media/tts", requireAdminOrSession, handle(async (req, res) => {
  const { text, apiKey } = req.body;
  if (!text) {
    return res.status(400).json({ success: false, error: "Text parameter is required." });
  }

  // Generate a realistic waveform visualization array for the client UI
  const points = 40;
  const waveData: number[] = [];
  for (let i = 0; i < points; i++) {
    const envelope = Math.sin((i / (points - 1)) * Math.PI);
    const waveValue = 0.4 + 0.6 * Math.sin(i * 1.7) * Math.cos(i * 0.8);
    waveData.push(Math.round(envelope * Math.abs(waveValue) * 80 + 15));
  }

  try {
    const key = resolveVaultKey(apiKey, "openai", "google") || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error("No API key available for TTS.");
    }
    
    if (key.startsWith("sk-") && !key.startsWith("sk-or-")) {
      console.log(`[tts] Calling OpenAI TTS...`);
      const response = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`
        },
        body: JSON.stringify({
          model: "tts-1",
          input: text,
          voice: "alloy"
        })
      });
      
      if (!response.ok) {
        throw new Error(`OpenAI TTS error: ${await response.text()}`);
      }
      
      const arrayBuffer = await response.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString('base64');
      return res.json({ success: true, url: `data:audio/mpeg;base64,${base64}`, waveData });
    } else {
      const { GoogleGenAI } = await import("@google/genai");
      const ttsAi = new GoogleGenAI({
        apiKey: key,
        apiVersion: "v1beta",
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });

      console.log(`[tts] Calling Gemini TTS (gemini-3.8-flash-lite-tts)...`);
      const response = await ttsAi.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [{ text }]
          }
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Kore" }
            }
          }
        }
      });

      let audioUrl = "";
      const parts = response.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (part.inlineData) {
          audioUrl = `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`;
          break;
        }
      }

      if (!audioUrl) throw new Error("Gemini response did not contain inline audio data.");
      return res.json({ success: true, url: audioUrl, waveData });
    }
  } catch (error: any) {
    console.error("[tts] TTS failed:", error);
    return res.status(500).json({ 
      success: false, 
      error: `Voice synthesis failed: ${error.message}. Provide a valid OpenAI/Gemini API key or allow browser Web Speech synthesis fallback.`
    });
  }
}));

// ... (existing code)

app.post("/api/files/upload", requireAdminOrSession, upload.single("file"), handle(async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: "File upload failed." });
  }

  const { originalname, size, path: tempPath, mimetype } = req.file;

  try {
    const ext = originalname.split(".").pop()?.toLowerCase() || "";
    const id = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newFilePath = path.join(UPLOAD_DIR, `${id}.${ext}`);

    fs.renameSync(tempPath, newFilePath);

    const fileBuffer = fs.readFileSync(newFilePath);
    let parsedContent = "";

    console.log(`[files-upload] File received: ${originalname} (type: ${ext}, mime: ${mimetype})`);

    if (ext === "pdf") {
      try {
        parsedContent = (await extractPdfText(fileBuffer)) || "[Empty PDF or no extractable text]";
        console.log(`[files-upload] PDF parsed, length: ${parsedContent.length}`);
      } catch (pdfErr: any) {
        console.error("[files-upload] PDF parsing failed:", pdfErr);
        parsedContent = `[PDF File: ${originalname} - Read Error: ${pdfErr.message}]`;
      }
    } 
    else if (ext === "docx") {
      try {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ buffer: fileBuffer });
        parsedContent = result.value || "[Empty Word Document]";
        console.log(`[files-upload] DOCX parsed, length: ${parsedContent.length}`);
      } catch (docxErr: any) {
        console.error("[files-upload] DOCX parsing failed:", docxErr);
        parsedContent = `[Word Document: ${originalname} - Read Error: ${docxErr.message}]`;
      }
    }
    else if (ext === "xlsx" || ext === "xls") {
      try {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(fileBuffer);
        let excelText = "";
        workbook.eachSheet((worksheet) => {
          excelText += `\n[Sheet: ${worksheet.name}]\n`;
          worksheet.eachRow((row, rowNumber) => {
            const rowValues = Array.isArray(row.values) 
              ? row.values.slice(1).map(v => {
                  if (v && typeof v === 'object') {
                    if ('result' in v) return String(v.result || '');
                    return JSON.stringify(v);
                  }
                  return String(v || '');
                })
              : [];
            excelText += `Row ${rowNumber}: ${rowValues.join(" | ")}\n`;
          });
        });
        parsedContent = excelText || "[Empty Excel Document]";
        console.log(`[files-upload] Excel parsed, length: ${parsedContent.length}`);
      } catch (excelErr: any) {
        console.error("[files-upload] Excel parsing failed:", excelErr);
        parsedContent = `[Excel Document: ${originalname} - Read Error: ${excelErr.message}]`;
      }
    }
    else if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) {
      try {
        const { GoogleGenAI, HarmCategory, HarmBlockThreshold } = await import("@google/genai");
        const key = process.env.GEMINI_API_KEY;
        const base64Data = fileBuffer.toString("base64");
        if (key && base64Data) {
          const ai = new GoogleGenAI({
            apiKey: key,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              }
            }
          });
          console.log(`[files-upload] Analyzing image with Gemini, file: ${originalname}`);
          const response = await ai.models.generateContent({
            model: REASONING_SAFE_GEMINI_DEFAULT,
            contents: [
              {
                inlineData: {
                  mimeType: mimetype || `image/${ext === 'svg' ? 'svg+xml' : ext}`,
                  data: base64Data
                }
              },
              "Analyze this image in detail. Describe what is visible and transcribe any text or code accurately using OCR in English."
            ],
            config: {
              safetySettings: [
                { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH }
              ]
            }
          });
          parsedContent = response.text || "[Could not analyze image]";
          console.log(`[files-upload] Image analyzed, length: ${parsedContent.length}`);
        } else {
          parsedContent = `[Image File: ${originalname} - GEMINI_API_KEY not configured]`;
        }
      } catch (imageErr: any) {
        console.error("[files-upload] Gemini image analysis failed:", imageErr);
        parsedContent = `[Image File: ${originalname} - Analysis Error: ${imageErr.message}]`;
      }
    }
    else {
      parsedContent = fileBuffer.toString("utf-8");
    }
    
    return res.json({
      id,
      name: originalname,
      size,
      type: ext,
      status: "ready",
      content: parsedContent
    });
  } catch (err: any) {
    console.error("[files-upload] Genel hata:", err);
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch (_) {}
    }
    return res.status(500).json({ success: false, error: err.message });
  }
}));

// File parser helper
app.post("/api/files/parse", requireAdminOrSession, handle(async (req, res) => {
  const { fileName, fileSize, fileContent } = req.body;
  if (!fileName || fileContent === undefined) {
    return res.status(400).json({ success: false, error: "fileName and fileContent are required." });
  }
  try {
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const id = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const filePath = path.join(UPLOAD_DIR, `${id}.${ext}`);

    let isDataUrl = false;
    let mimeType = "";
    let base64Data = "";
    let fileBuffer: Buffer | null = null;
    let parsedContent = fileContent;

    if (typeof fileContent === "string" && fileContent.startsWith("data:")) {
      isDataUrl = true;
      const match = fileContent.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        mimeType = match[1];
        base64Data = match[2];
        fileBuffer = Buffer.from(base64Data, "base64");
      }
    }

    if (fileBuffer) {
      fs.writeFileSync(filePath, fileBuffer);
    } else {
      fs.writeFileSync(filePath, fileContent, "utf-8");
    }

    console.log(`[files-parse] File received: ${fileName} (type: ${ext}, data-url: ${isDataUrl})`);

    if (ext === "pdf" && fileBuffer) {
      try {
        const pdfText = await extractPdfText(fileBuffer);
        parsedContent = pdfText || "[Empty PDF or no extractable text]";
      } catch (pdfErr: any) {
        console.error("[files-parse] PDF parsing failed:", pdfErr);
        parsedContent = `[PDF File: ${fileName} - Read Error: ${pdfErr.message}]`;
      }
    } 
    else if (ext === "docx" && fileBuffer) {
      try {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ buffer: fileBuffer });
        parsedContent = result.value || "[Empty Word Document]";
      } catch (docxErr: any) {
        console.error("[files-parse] DOCX parsing failed:", docxErr);
        parsedContent = `[Word Document: ${fileName} - Read Error: ${docxErr.message}]`;
      }
    }
    else if ((ext === "xlsx" || ext === "xls") && fileBuffer) {
      try {
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(fileBuffer);
        let excelText = "";
        workbook.eachSheet((worksheet) => {
          excelText += `\n[Sheet: ${worksheet.name}]\n`;
          worksheet.eachRow((row, rowNumber) => {
            const rowValues = Array.isArray(row.values) 
              ? row.values.slice(1).map(v => {
                  if (v && typeof v === 'object') {
                    if ('result' in v) return String(v.result || '');
                    return JSON.stringify(v);
                  }
                  return String(v || '');
                })
              : [];
            excelText += `Row ${rowNumber}: ${rowValues.join(" | ")}\n`;
          });
        });
        parsedContent = excelText || "[Empty Excel Document]";
      } catch (excelErr: any) {
        console.error("[files-parse] Excel parsing failed:", excelErr);
        parsedContent = `[Excel Document: ${fileName} - Read Error: ${excelErr.message}]`;
      }
    }
    else if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext) && fileBuffer) {
      try {
        const { GoogleGenAI, HarmCategory, HarmBlockThreshold } = await import("@google/genai");
        const key = process.env.GEMINI_API_KEY;
        if (key && base64Data) {
          const ai = new GoogleGenAI({
            apiKey: key,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              }
            }
          });
          console.log(`[files-parse] Analyzing image with Gemini, file: ${fileName}`);
          const response = await ai.models.generateContent({
            model: REASONING_SAFE_GEMINI_DEFAULT,
            contents: [
              {
                inlineData: {
                  mimeType: mimeType || `image/${ext === 'svg' ? 'svg+xml' : ext}`,
                  data: base64Data
                }
              },
              "Analyze this image in detail. Describe its contents and transcribe any visible text or code accurately using OCR in English."
            ],
            config: {
              safetySettings: [
                { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
                { category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH }
              ]
            }
          });
          parsedContent = response.text || "[Could not analyze image]";
        } else {
          parsedContent = `[Image File: ${fileName} - GEMINI_API_KEY not configured]`;
        }
      } catch (imageErr: any) {
        console.error("[files-parse] Gemini image analysis failed:", imageErr);
        parsedContent = `[Image File: ${fileName} - Analysis Error: ${imageErr.message}]`;
      }
    }
    else if (fileBuffer) {
      parsedContent = fileBuffer.toString("utf-8");
    }
    
    return res.json({
      id,
      name: fileName,
      size: fileSize,
      type: ext,
      status: "ready",
      content: parsedContent
    });
  } catch (err: any) {
    console.error("[files-parse] General error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}));

// Production artifact file generator
app.post("/api/files/generate", requireAdminOrSession, handle(async (req, res) => {
  const { type, title, content, rows, files } = req.body;

  if (!type) {
    return res.status(400).json({ success: false, error: "'type' parameter is required." });
  }

  try {
    const safeName = (title || "file")
      .replace(/[^a-zA-Z0-9_\-]/g, "_")
      .slice(0, 60);
    const filename = `${safeName}_${Date.now()}.${type}`;
    const filepath = path.join(UPLOAD_DIR, filename);

    const plainTextTypes = [
      "txt","md","json","csv","xml","yaml","yml","html","htm",
      "css","scss","less","js","ts","jsx","tsx","mjs","cjs",
      "py","go","rs","java","kt","swift","c","cpp","h","hpp",
      "rb","php","cs","sh","bash","zsh","fish","ps1","bat",
      "sql","graphql","toml","ini","env","gitignore","dockerfile"
    ];

    if (plainTextTypes.includes(type)) {
      if (content === undefined || content === null) {
        return res.status(400).json({ success: false, error: "'content' is required for this file type." });
      }
      fs.writeFileSync(filepath, String(content), "utf-8");

    } else if (type === "docx") {
      if (!content) return res.status(400).json({ success: false, error: "'content' is required." });
      const lines = String(content).split("\n");
      const paragraphs = lines.map((line: string) => {
        if (line.startsWith("# "))   return new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 });
        if (line.startsWith("## "))  return new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 });
        if (line.startsWith("### ")) return new Paragraph({ text: line.slice(4), heading: HeadingLevel.HEADING_3 });
        if (line.startsWith("- "))   return new Paragraph({ text: "• " + line.slice(2) });
        return new Paragraph({ children: [new TextRun(line)] });
      });
      const doc = new Document({ sections: [{ children: paragraphs }] });
      const buffer = await Packer.toBuffer(doc);
      fs.writeFileSync(filepath, buffer);

    } else if (type === "xlsx") {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet(title || "Sheet1");
      if (rows && Array.isArray(rows) && rows.length > 0) {
        const headerRow = sheet.addRow(rows[0]);
        headerRow.font = { bold: true };
        rows.slice(1).forEach((row: string[]) => sheet.addRow(row));
      } else if (content) {
        const dataRows = String(content).split("\n")
          .filter((l: string) => l.trim())
          .map((l: string) => l.split(",").map((c: string) => c.trim()));
        if (dataRows.length > 0) {
          const header = sheet.addRow(dataRows[0]);
          header.font = { bold: true };
          dataRows.slice(1).forEach((r: string[]) => sheet.addRow(r));
        }
      }
      sheet.columns.forEach((col) => { col.width = 18; });
      await workbook.xlsx.writeFile(filepath);

    } else if (type === "pdf") {
      if (!content) return res.status(400).json({ success: false, error: "'content' is required." });
      await new Promise<void>((resolve, reject) => {
        const doc = new PDFDocument({ margin: 50 });
        const stream = fs.createWriteStream(filepath);
        doc.pipe(stream);

        if (title) {
          doc.fontSize(20).font("Helvetica-Bold").text(title, { align: "center" });
          doc.moveDown();
        }

        String(content).split("\n").forEach((line: string) => {
          if (line.startsWith("# ")) {
            doc.fontSize(16).font("Helvetica-Bold").text(line.slice(2));
            doc.moveDown(0.5);
          } else if (line.startsWith("## ")) {
            doc.fontSize(13).font("Helvetica-Bold").text(line.slice(3));
            doc.moveDown(0.3);
          } else if (line.trim() === "") {
            doc.moveDown(0.5);
          } else {
            doc.fontSize(11).font("Helvetica").text(line);
          }
        });

        doc.end();
        stream.on("finish", resolve);
        stream.on("error", reject);
      });

    } else if (type === "zip") {
      await new Promise<void>((resolve, reject) => {
        const output = fs.createWriteStream(filepath);
        // archiver v8 is pure ESM and exposes classes; `archiver.create()` no
        // longer exists (it threw "archiver.create is not a function" on every
        // ZIP export). ZipArchive is the v8 replacement.
        const archive = new ZipArchive({ zlib: { level: 9 } });
        archive.pipe(output);

        if (files && Array.isArray(files) && files.length > 0) {
          files.forEach((f: { name: string; content: string }) => {
            archive.append(Buffer.from(f.content, "utf-8"), { name: f.name });
          });
        } else if (content) {
          archive.append(Buffer.from(String(content), "utf-8"), {
            name: `${safeName}.txt`
          });
        }

        archive.finalize();
        output.on("close", resolve);
        archive.on("error", reject);
      });

    } else {
      return res.status(400).json({
        success: false,
        error: `Unsupported file type: "${type}". Supported: txt, md, json, csv, html, js, ts, py, go, rs, java, css, sh, sql, docx, xlsx, pdf, zip`
      });
    }

    const fileUrl = `/api/files/download/${filename}`;
    return res.json({ success: true, fileId: filename, fileUrl, fileName: filename });

  } catch (err: any) {
    console.error("[FILE GENERATE ERROR]", err);
    return res.status(500).json({ success: false, error: err.message || "File generation error." });
  }
}));

/**
 * JavaScript sandbox.
 *
 * The previous implementation filtered source text for `require('child_process')`
 * and friends, then ran the code with full privileges. That filter is not a
 * boundary: `import("child_process")` passed straight through and yielded a
 * shell (`uid=1001 ... sudo`), unauthenticated.
 *
 * This implementation keeps the feature but moves enforcement to the OS:
 *   1. admin authentication (the endpoint executes user-supplied code),
 *   2. a pre-flight deny list for obvious attempts (fast feedback only),
 *   3. `node --permission` so child_process/worker_threads/addons are denied by
 *      the runtime itself (verified: ERR_ACCESS_DENIED),
 *   4. `unshare -rn` where the kernel allows it, which additionally drops
 *      network access and maps an unprivileged uid,
 *   5. fs permission limited to a per-run temp directory, hard timeout, output cap.
 * If a sandboxed run is unavailable the request fails closed rather than running unsandboxed.
 */
const SANDBOX_DENY_PATTERNS: Array<[RegExp, string]> = [
  [/child_process/i, "child_process"],
  [/worker_threads/i, "worker_threads"],
  [/process\.binding/i, "process.binding"],
  [/node:vm/i, "node:vm"],
  [/\bimport\s*\(/i, "dynamic import()"]
];

function sandboxFlags(): string[] {
  const flags = ["--permission"];
  const allow = ["--allow-fs-read", "--allow-fs-write"];
  const fsRoot = process.env.ALO_SANDBOX_FS_ROOT || "tmp/sandbox";
  for (const flag of allow) flags.push(flag, fsRoot);
  return flags;
}

app.post("/api/code/sandbox", requireAdminOrSession, handle(async (req, res) => {
  const { code, language = "javascript" } = req.body || {};
  if (!code || typeof code !== "string") {
    return res.status(400).json({ success: false, error: "'code' is required." });
  }
  if (code.length > 64 * 1024) {
    return res.status(413).json({ success: false, error: "Code exceeds the 64KB sandbox limit." });
  }
  if (language !== "javascript" && language !== "typescript") {
    return res.status(400).json({ success: false, error: "Only javascript and typescript are supported." });
  }
  for (const [pattern, label] of SANDBOX_DENY_PATTERNS) {
    if (pattern.test(code)) {
      return res.status(403).json({ success: false, error: `Forbidden construct: ${label}` });
    }
  }

  const runDir = path.join(UPLOAD_DIR, "sandbox");
  fs.mkdirSync(runDir, { recursive: true });
  const scriptPath = path.join(runDir, `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mjs`);
  // Written as ESM in a dedicated directory with its own package.json so the
  // host project's "type": "module" does not matter and no dependency resolves.
  fs.writeFileSync(path.join(runDir, "package.json"), '{"type":"module"}', "utf-8");
  fs.writeFileSync(
    scriptPath,
    `const __log = console.log;\nimport("node:util").then(()=>{}).catch(()=>{});\n${code}\n`,
    "utf-8"
  );

  const sandboxEnv = {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    NODE_ENV: "production",
    ALO_SANDBOX: "1"
  } as NodeJS.ProcessEnv;

  const baseArgs = [...sandboxFlags(), scriptPath];
  const unshareAvailable = REQUIRE_UNSHARE_AVAILABLE;
  const argv = unshareAvailable ? ["unshare", "-rn", process.execPath, ...baseArgs] : [process.execPath, ...baseArgs];

  execFile(
    argv[0],
    argv.slice(1),
    { timeout: 10_000, maxBuffer: 512 * 1024, cwd: runDir, env: sandboxEnv, killSignal: "SIGKILL" },
    (error, stdout, stderr) => {
      try {
        fs.unlinkSync(scriptPath);
      } catch {}
      const logs = String(stdout || "").slice(0, 64 * 1024);
      const errors = redactSecretsInText(String(stderr || error?.message || "")).slice(0, 8 * 1024);
      if (error) return res.json({ success: false, error: errors || "Sandbox execution failed.", logs });
      return res.json({ success: true, logs });
    }
  );
}));

// SWARM MULTI-AGENT SYSTEM ENDPOINT
app.post("/api/swarm/run", requireAdminOrSession, handle(async (req, res) => {
  const { taskDescription, apiKey: clientApiKey } = req.body;
  const result = await runSwarmAgent(taskDescription, resolveVaultKey(clientApiKey, "openai", "openrouter", "anthropic", "google"));
  return res.json({ success: true, result });
}));

// Deep Research Endpoint (B.4)
app.post("/api/research/deep", requireAdminOrSession, handle(async (req, res) => {
  const { topic } = req.body;
  if (!topic) {
    return res.status(400).json({ success: false, error: "topic parameter is required." });
  }
  
  try {
    console.log(`[research/deep] Starting deep research: ${topic}`);
    const searchRes = await runTool("web_search_tool", { query: topic });
    
    if (searchRes.success) {
      return res.json({ 
        success: true, 
        findings: searchRes.result?.results || [],
        summary: searchRes.result?.summary || "Research completed." 
      });
    } else {
      throw new Error(searchRes.error || "Search engine did not respond.");
    }
  } catch (err: any) {
    console.error("[research/deep] Error:", err);
    return res.json({ success: false, error: err.message });
  }
}));

// Dynamic CrewAI agent planner team builder
async function planCrewAgents(taskDescription: string): Promise<any[]> {
  const defaultCrew = [
    {
      id: "researcher",
      name: "Aegis Research",
      role: "Web Research Specialist",
      goal: "Gather, deduplicate, and verify high-fidelity online context and recent technical specifications",
      backstory: "A meticulously thorough researcher skilled at scraping structured and unstructured specifications while avoiding bias.",
      tools: ["SerperDevTool", "ScrapeWebsiteTool"],
      status: "idle"
    },
    {
      id: "file_handler",
      name: "Vektor Architect",
      role: "File System Architect",
      goal: "Scan files, chunk contents, and plan optimized system architecture",
      backstory: "An expert structural architect who plans robust blueprints and organizes content blocks to fit inside context limits.",
      tools: ["FileReadTool", "DirectoryReadTool"],
      status: "idle"
    },
    {
      id: "developer",
      name: "Nexus Engineer",
      role: "Senior Full-Stack Developer",
      goal: "Compile final implementation instructions and compile fully functional, production-ready source code",
      backstory: "A master developer who writes pristine, safe TypeScript code with robust error boundaries.",
      tools: ["CodeInterpreterTool"],
      status: "idle"
    }
  ];

  try {
    const { GoogleGenAI } = await import("@google/genai");
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error("GEMINI_API_KEY is not defined in environment variables.");
    }

    const ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });

    const prompt = `You are the master coordinator of AI Orchestrator OS. Your task is to design a highly specialized team of 3 agents to solve the following objective:
"${taskDescription}"

Generate a custom crew with exactly 3 agents in JSON format. Each agent must have:
- "id": lower_case_alphanumeric
- "name": A creative agent name
- "role": A professional role title (English)
- "goal": Detailed task/goal for the agent (English)
- "backstory": Professional expertise and history of the agent (English)
- "tools": Selected from ["SerperDevTool", "ScrapeWebsiteTool", "FileReadTool", "DirectoryReadTool", "CodeInterpreterTool"]

Return ONLY a valid JSON object matching this schema under the "agents" key, no markdown wrapping, no explanations:
{
  "agents": [
    {
      "id": "researcher_agent",
      "name": "Creative Name",
      "role": "...",
      "goal": "...",
      "backstory": "...",
      "tools": ["SerperDevTool", "ScrapeWebsiteTool"]
    }
  ]
}`;

    const response = await ai.models.generateContent({
      model: REASONING_SAFE_GEMINI_DEFAULT,
      contents: prompt,
      config: {
        responseMimeType: "application/json"
      }
    });

    const text = response.text || "";
    const cleaned = text.replace(/```json/g, "").replace(/```/g, "").trim();
    const data = JSON.parse(cleaned);
    if (data && Array.isArray(data.agents)) {
      return data.agents.map((a: any) => ({
        ...a,
        status: "idle"
      }));
    }
  } catch (error) {
    console.error("[api/agents/plan] Failed to generate dynamic crew via Gemini:", error);
  }

  // Smart fallback keyword-based rule system
  const lowercaseTask = taskDescription.toLowerCase();
  if (lowercaseTask.includes("research") || lowercaseTask.includes("search") || lowercaseTask.includes("find") || lowercaseTask.includes("web")) {
    return [
      {
        id: "web_searcher",
        name: "Aegis DeepSearch",
        role: "Web & Live Data Researcher",
        goal: "Collect up-to-date, time-sensitive web sources and synthesize verified technical findings",
        backstory: "Specialist in multi-provider web scraping and filtering high-signal engineering references.",
        tools: ["SerperDevTool", "ScrapeWebsiteTool"],
        status: "idle"
      },
      {
        id: "file_handler",
        name: "Vektor Analyst",
        role: "Files & Systems Architect",
        goal: "Organize repository structures, chunk indices, and context budgets for optimal throughput",
        backstory: "Systems architect with deep expertise in retrieval pipelines and codebase indexing.",
        tools: ["FileReadTool", "DirectoryReadTool"],
        status: "idle"
      },
      {
        id: "developer",
        name: "Nexus Integrator",
        role: "Senior Integration Engineer",
        goal: "Compile gathered research into clean, modular, runnable source code",
        backstory: "Full-stack engineer focused on type-safe APIs and fault-tolerant integrations.",
        tools: ["CodeInterpreterTool"],
        status: "idle"
      }
    ];
  }

  if (lowercaseTask.includes("code") || lowercaseTask.includes("build") || lowercaseTask.includes("develop") || lowercaseTask.includes("typescript") || lowercaseTask.includes("react")) {
    return [
      {
        id: "architect",
        name: "System Architect",
        role: "Systems & Infrastructure Architect",
        goal: "Design folder hierarchy, data flows, and modular software patterns",
        backstory: "Principal engineer specialized in scalable multi-agent architectures and clean boundaries.",
        tools: ["FileReadTool", "DirectoryReadTool"],
        status: "idle"
      },
      {
        id: "developer",
        name: "Nexus Developer",
        role: "Senior Full-Stack Engineer",
        goal: "Implement strict TypeScript/React modules adhering to architectural constraints",
        backstory: "Pragmatic engineer focused on maintainability, type safety, and clean abstractions.",
        tools: ["CodeInterpreterTool"],
        status: "idle"
      },
      {
        id: "qa_engineer",
        name: "Aegis Reviewer",
        role: "Security & Quality Assurance Engineer",
        goal: "Audit code for logic flaws, performance bottlenecks, and security vulnerabilities",
        backstory: "Thorough code auditor catching subtle bugs and hardening execution paths.",
        tools: ["SerperDevTool", "ScrapeWebsiteTool"],
        status: "idle"
      }
    ];
  }

  return defaultCrew;
}

app.get("/api/dev/analyze", requireAdminOrSession, (req, res) => {
  try {
    const rootDir = process.cwd();
    const srcDir = path.join(rootDir, "src");
    
    const allFiles: string[] = [];
    
    function walk(dir: string) {
      if (!fs.existsSync(dir)) return;
      const list = fs.readdirSync(dir);
      for (const file of list) {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
          if (file !== "node_modules" && file !== ".git" && file !== "dist" && file !== "tmp") {
            walk(fullPath);
          }
        } else {
          const ext = path.extname(file);
          if ([".ts", ".tsx", ".js", ".jsx", ".json", ".css"].includes(ext)) {
            allFiles.push(fullPath);
          }
        }
      }
    }
    
    walk(srcDir);
    if (fs.existsSync(path.join(rootDir, "server.ts"))) {
      allFiles.push(path.join(rootDir, "server.ts"));
    }
    if (fs.existsSync(path.join(rootDir, "package.json"))) {
      allFiles.push(path.join(rootDir, "package.json"));
    }
    
    let totalLines = 0;
    let totalSize = 0;
    const fileStats: any[] = [];
    const securityWarnings: any[] = [];
    const deadCodeWarnings: any[] = [];
    let license = "Unknown";
    const dependencySummary: any = { prod: [], dev: [] };
    
    for (const filePath of allFiles) {
      const relativePath = path.relative(rootDir, filePath);
      const stat = fs.statSync(filePath);
      const content = fs.readFileSync(filePath, "utf-8");
      const lines = content.split("\n");
      
      totalLines += lines.length;
      totalSize += stat.size;
      
      fileStats.push({
        path: relativePath,
        lines: lines.length,
        size: stat.size
      });
      
      if (relativePath === "package.json") {
        try {
          const pkg = JSON.parse(content);
          license = pkg.license || "MIT";
          dependencySummary.prod = Object.keys(pkg.dependencies || {});
          dependencySummary.dev = Object.keys(pkg.devDependencies || {});
        } catch (e) {}
        continue;
      }
      
      lines.forEach((line, lineIdx) => {
        const lineNum = lineIdx + 1;
        
        if (
          /((key|secret|password|token|api_key|apikey|pass)\s*[:=]\s*["'][A-Za-z0-9_-]{16,}["'])/i.test(line) &&
          !line.includes("process.env") &&
          !line.includes("placeholder")
        ) {
          securityWarnings.push({
            file: relativePath,
            line: lineNum,
            code: line.trim().substring(0, 80),
            message: "Potentially hardcoded credential or API key detected.",
            severity: "high"
          });
        }
        
        if (/eval\s*\(/i.test(line) && !line.includes("//") && !line.includes("/*")) {
          securityWarnings.push({
            file: relativePath,
            line: lineNum,
            code: line.trim().substring(0, 80),
            message: "Use of eval() introduces security risks. Prefer safer alternatives.",
            severity: "high"
          });
        }
        if (/new\s+Function\s*\(/i.test(line) && !line.includes("//")) {
          securityWarnings.push({
            file: relativePath,
            line: lineNum,
            code: line.trim().substring(0, 80),
            message: "Dynamic 'new Function()' detected. Carries code injection risk.",
            severity: "medium"
          });
        }
        
        if (line.includes("dangerouslySetInnerHTML") && !line.includes("//")) {
          securityWarnings.push({
            file: relativePath,
            line: lineNum,
            code: line.trim().substring(0, 80),
            message: "'dangerouslySetInnerHTML' bypasses default XSS sanitization.",
            severity: "medium"
          });
        }
      });
      
      let catchMatch;
      const catchRegex = /catch\s*\(\s*[a-zA-Z0-9_]*\s*\)\s*\{\s*\}/g;
      while ((catchMatch = catchRegex.exec(content)) !== null) {
        const charIdx = catchMatch.index;
        const lineNum = content.substring(0, charIdx).split("\n").length;
        securityWarnings.push({
          file: relativePath,
          line: lineNum,
          code: catchMatch[0],
          message: "Empty catch block silently swallows errors. Handle or log errors properly.",
          severity: "low"
        });
      }
      
      const importRegex = /import\s+({[^}]+}|[^{,\n]+)\s+from\s+["'][^"']+["']/g;
      let importMatch;
      while ((importMatch = importRegex.exec(content)) !== null) {
        const importText = importMatch[1];
        let importedNames: string[] = [];
        if (importText.startsWith("{")) {
          importedNames = importText.replace(/[{}]/g, "").split(",").map(n => n.split("as")[0].trim());
        } else {
          importedNames = [importText.trim()];
        }
        
        const charIdx = importMatch.index;
        const lineNum = content.substring(0, charIdx).split("\n").length;
        
        importedNames.forEach(name => {
          if (!name || name.includes("*") || name.includes("React")) return;
          const escapedName = name.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
          const occurrences = (content.match(new RegExp(`\\b${escapedName}\\b`, "g")) || []).length;
          if (occurrences <= 1) {
            deadCodeWarnings.push({
              file: relativePath,
              line: lineNum,
              code: importMatch![0].substring(0, 80),
              message: `Unused module import detected: '${name}'`,
              severity: "low"
            });
          }
        });
      }
    }
    
    let score = 100;
    securityWarnings.forEach(w => {
      if (w.severity === "high") score -= 10;
      else if (w.severity === "medium") score -= 5;
      else score -= 2;
    });
    deadCodeWarnings.forEach(() => {
      score -= 1;
    });
    
    score = Math.max(10, Math.min(100, score));
    
    return res.json({
      success: true,
      score,
      totalLines,
      totalSize,
      fileCount: allFiles.length,
      license,
      dependencySummary,
      fileStats,
      securityWarnings,
      deadCodeWarnings,
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/agents/plan", requireAdminOrSession, handle(async (req, res) => {
  const { taskDescription } = req.body;
  const agents = await planCrewAgents(taskDescription);
  return res.json({ success: true, agents });
}));

// System Upgrade Endpoints Registration
import { registerUpgradeEndpoints } from "./src/core/models/systemUpgradeEndpoints";
// Every route under these prefixes is admin-only: /api/git* can stage, branch and
// commit (mutating the deployed checkout); /api/automations/:id/run shells out;
// /api/codebase* reads source; /api/rules|prompts|sessions manage stored config.
// Guarding by prefix means a newly added route in that module is protected by
// default instead of being silently public.
app.use(
  [
    "/api/git",
    "/api/automations",
    "/api/codebase",
    "/api/rules",
    "/api/prompts",
    "/api/sessions",
    "/api/fim",
    "/api/inline-edit",
    "/api/review"
  ],
  requireAdminOrSession
);
registerUpgradeEndpoints(app);

// HuggingFace Hub Open-Source Model Discovery Endpoint
app.get("/api/hf/models", requireAdminOrSession, handle(async (req, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "Qwen2";
  const limit = Math.min(Number(req.query.limit) || 12, 24);

  try {
    const hfUrl = `https://huggingface.co/api/models?search=${encodeURIComponent(search)}&limit=${limit}&sort=downloads&direction=-1`;
    const response = await fetch(hfUrl, {
      headers: { "Accept": "application/json" },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error(`HuggingFace Hub returned HTTP ${response.status}`);
    }

    const raw = await response.json();
    const models = (Array.isArray(raw) ? raw : []).map((m: any) => ({
      id: m.id || m.modelId,
      downloads: m.downloads || 0,
      likes: m.likes || 0,
      pipeline_tag: m.pipeline_tag || "text-generation",
      tags: Array.isArray(m.tags) ? m.tags.slice(0, 8) : [],
      lastModified: m.lastModified
    })).filter((m: any) => Boolean(m.id));

    return res.json({ success: true, models });
  } catch (err: any) {
    console.error("[HF Models Error]:", err.message);
    return res.status(500).json({ success: false, error: err.message, models: [] });
  }
}));

// OpenRouter Key & Credit Status Endpoint (GET https://openrouter.ai/api/v1/key)
app.post("/api/openrouter/status", requireAdminOrSession, handle(async (req, res) => {
  const { apiKey } = req.body;
  const key = (typeof apiKey === "string" && apiKey.trim()) ? apiKey.trim() : (process.env.OPENROUTER_API_KEY || "");
  if (!key) {
    return res.status(400).json({ success: false, error: "OpenRouter API key is required." });
  }
  try {
    const r = await fetch("https://openrouter.ai/api/v1/key", {
      headers: {
        "Authorization": `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });
    const text = await r.text();
    if (!r.ok) {
      return res.status(r.status).json({ success: false, error: `OpenRouter returned HTTP ${r.status}: ${text.slice(0, 200)}` });
    }
    const data = JSON.parse(text);
    return res.json({ success: true, data: data.data || data });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
}));

// Safe Read-Only Ubuntu / Linux Host Environment & Installed CLI Tool Scanner
const UBUNTU_TOOL_BINARIES: Record<string, string> = {
  ffmpeg: "ffmpeg",
  "yt-dlp": "yt-dlp",
  handbrake: "HandBrakeCLI",
  git: "git",
  docker: "docker",
  podman: "podman",
  lazydocker: "lazydocker",
  ollama: "ollama",
  rclone: "rclone",
  syncthing: "syncthing",
  pandoc: "pandoc",
  tesseract: "tesseract",
  imagemagick: "convert",
  htop: "htop",
  btop: "btop",
  ripgrep: "rg",
  ncdu: "ncdu",
  fzf: "fzf",
  tmux: "tmux",
  caddy: "caddy",
  nginx: "nginx",
  cloudflared: "cloudflared",
  tailscale: "tailscale",
  "7zip": "7z",
  python3: "python3",
  node: "node",
  sqlite3: "sqlite3"
};

app.get("/api/tools/ubuntu-status", requireAdminOrSession, handle(async (_req, res) => {
  try {
    let osPrettyName = `${os.type()} ${os.release()}`;
    try {
      if (fs.existsSync("/etc/os-release")) {
        const osRelease = fs.readFileSync("/etc/os-release", "utf-8");
        const match = osRelease.match(/PRETTY_NAME="([^"]+)"/);
        if (match && match[1]) osPrettyName = match[1];
      }
    } catch {}

    const checkBinary = (binName: string): Promise<{ installed: boolean; path?: string }> =>
      new Promise((resolve) => {
        execFile("which", [binName], { timeout: 1500 }, (err, stdout) => {
          if (err || !stdout.trim()) {
            resolve({ installed: false });
          } else {
            resolve({ installed: true, path: stdout.trim().split("\n")[0] });
          }
        });
      });

    const entries = await Promise.all(
      Object.entries(UBUNTU_TOOL_BINARIES).map(async ([toolId, binName]) => {
        const status = await checkBinary(binName);
        return [toolId, status] as const;
      })
    );

    const installedMap = Object.fromEntries(entries);
    return res.json({
      success: true,
      host: {
        osName: osPrettyName,
        platform: os.platform(),
        arch: os.arch(),
        nodeVersion: process.version,
        cpus: os.cpus().length,
        totalMemGb: Number((os.totalmem() / (1024 ** 3)).toFixed(1)),
        freeMemGb: Number((os.freemem() / (1024 ** 3)).toFixed(1))
      },
      tools: installedMap
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
}));

app.get("/api/free-tier/models", requireAdminOrSession, handle(async (_req, res) => {
  const curatedBase = [
    {
      id: "deepseek-r1-free",
      name: "DeepSeek-R1-Free",
      family: "DeepSeek",
      specialty: "Reasoning",
      license: "MIT",
      openRouterId: "deepseek/deepseek-r1:free",
      ollamaTag: "deepseek-r1:14b",
      vllmRepo: "deepseek-ai/DeepSeek-R1-Distill-Qwen-14B",
      hfRepo: "deepseek-ai/DeepSeek-R1-Distill-Qwen-14B",
      contextWindow: 64000,
      minVramGb: 12,
      minRamGb: 16,
      summary: "Chain-of-thought reasoning model suited for algorithms, math proofs, and root-cause debugging.",
      ubuntuCommands: {
        ollama: "ollama pull deepseek-r1:14b && ollama serve",
        vllm: "vllm serve deepseek-ai/DeepSeek-R1-Distill-Qwen-14B --host 0.0.0.0 --port 8000 --max-model-len 32768"
      }
    },
    {
      id: "llama-3.3-70b-free",
      name: "Llama-3.3-70B-Free",
      family: "Meta Llama",
      specialty: "General",
      license: "Llama 3.3 Community",
      openRouterId: "meta-llama/llama-3.3-70b-instruct:free",
      ollamaTag: "llama3.3:70b",
      vllmRepo: "meta-llama/Llama-3.3-70B-Instruct",
      hfRepo: "meta-llama/Llama-3.3-70B-Instruct",
      contextWindow: 131072,
      minVramGb: 48,
      minRamGb: 64,
      summary: "70B instruction-tuned open model delivering strong coding, tool calling, and multilingual synthesis.",
      ubuntuCommands: {
        ollama: "ollama pull llama3.3:70b && ollama serve",
        vllm: "vllm serve meta-llama/Llama-3.3-70B-Instruct --host 0.0.0.0 --port 8000 --tensor-parallel-size 2 --enable-auto-tool-choice --tool-call-parser llama3_json"
      }
    },
    {
      id: "qwen-2.5-coder-32b-free",
      name: "Qwen-2.5-Coder-32B-Free",
      family: "Alibaba Qwen",
      specialty: "Coding",
      license: "Apache 2.0",
      openRouterId: "qwen/qwen-2.5-coder-32b-instruct:free",
      ollamaTag: "qwen2.5-coder:32b",
      vllmRepo: "Qwen/Qwen2.5-Coder-32B-Instruct",
      hfRepo: "Qwen/Qwen2.5-Coder-32B-Instruct",
      contextWindow: 32768,
      minVramGb: 24,
      minRamGb: 32,
      summary: "Code generation and multi-file refactoring specialist tuned for single 24 GB Ubuntu GPUs.",
      ubuntuCommands: {
        ollama: "ollama pull qwen2.5-coder:32b && ollama serve",
        vllm: "vllm serve Qwen/Qwen2.5-Coder-32B-Instruct --host 0.0.0.0 --port 8000 --enable-auto-tool-choice --tool-call-parser hermes"
      }
    },
    {
      id: "qwen-2.5-72b-free",
      name: "Qwen-2.5-72B-Instruct-Free",
      family: "Alibaba Qwen",
      specialty: "Reasoning",
      license: "Qwen License",
      openRouterId: "qwen/qwen-2.5-72b-instruct:free",
      ollamaTag: "qwen2.5:72b",
      vllmRepo: "Qwen/Qwen2.5-72B-Instruct",
      hfRepo: "Qwen/Qwen2.5-72B-Instruct",
      contextWindow: 128000,
      minVramGb: 48,
      minRamGb: 64,
      summary: "High-capacity multilingual model optimized for long-document RAG and structured JSON extraction.",
      ubuntuCommands: {
        ollama: "ollama pull qwen2.5:72b && ollama serve",
        vllm: "vllm serve Qwen/Qwen2.5-72B-Instruct --host 0.0.0.0 --port 8000 --tensor-parallel-size 2 --enable-auto-tool-choice --tool-call-parser hermes"
      }
    },
    {
      id: "mistral-small-3.1-24b-free",
      name: "Mistral-Small-3.1-24B-Free",
      family: "Mistral AI",
      specialty: "Tool Use",
      license: "Apache 2.0",
      openRouterId: "mistralai/mistral-small-3.1-24b-instruct:free",
      ollamaTag: "mistral-small3.1:24b",
      vllmRepo: "mistralai/Mistral-Small-3.1-24B-Instruct-2503",
      hfRepo: "mistralai/Mistral-Small-3.1-24B-Instruct-2503",
      contextWindow: 128000,
      minVramGb: 16,
      minRamGb: 24,
      summary: "Compact 24B model built for reliable function calling on T4 or RTX 4090 Ubuntu deployments.",
      ubuntuCommands: {
        ollama: "ollama pull mistral-small3.1:24b && ollama serve",
        vllm: "vllm serve mistralai/Mistral-Small-3.1-24B-Instruct-2503 --host 0.0.0.0 --port 8000 --enable-auto-tool-choice --tool-call-parser mistral"
      }
    },
    {
      id: "gemma-4-31b-free",
      name: "Gemma-4-31B-Free",
      family: "Google Gemma",
      specialty: "General",
      license: "Gemma Terms",
      openRouterId: "google/gemma-4-31b-it:free",
      ollamaTag: "gemma4:31b",
      vllmRepo: "google/gemma-4-31b-it",
      hfRepo: "google/gemma-4-31b-it",
      contextWindow: 262144,
      minVramGb: 24,
      minRamGb: 32,
      summary: "Single-GPU open-weight model with 256K context window and strong summarization and RAG fidelity.",
      ubuntuCommands: {
        ollama: "ollama pull gemma4:31b && ollama serve",
        vllm: "vllm serve google/gemma-4-31b-it --host 0.0.0.0 --port 8000 --max-model-len 65536"
      }
    },
    {
      id: "nemotron-3-nano-30b-free",
      name: "Nemotron-3-Nano-30B-Free",
      family: "NVIDIA Nemotron",
      specialty: "Reasoning",
      license: "NVIDIA Open Model",
      openRouterId: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
      ollamaTag: "nemotron-3-nano:30b",
      vllmRepo: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16",
      hfRepo: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16",
      contextWindow: 256000,
      minVramGb: 20,
      minRamGb: 32,
      summary: "Active-3B MoE reasoning model delivering fast throughput and long-context analysis on single Ubuntu GPUs.",
      ubuntuCommands: {
        ollama: "ollama pull nemotron-3-nano:30b && ollama serve",
        vllm: "vllm serve nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16 --host 0.0.0.0 --port 8000 --enable-auto-tool-choice --tool-call-parser hermes"
      }
    },
    {
      id: "llama-3.1-8b-free",
      name: "Llama-3.1-8B-Instant-Free",
      family: "Meta Llama",
      specialty: "Low Latency",
      license: "Llama 3.1 Community",
      openRouterId: "meta-llama/llama-3.1-8b-instruct:free",
      ollamaTag: "llama3.1:8b",
      vllmRepo: "meta-llama/Llama-3.1-8B-Instruct",
      hfRepo: "meta-llama/Llama-3.1-8B-Instruct",
      contextWindow: 128000,
      minVramGb: 6,
      minRamGb: 16,
      summary: "Fast 8B model suitable for 8 GB Ubuntu GPUs or CPU-backed local inference without paywalls.",
      ubuntuCommands: {
        ollama: "ollama pull llama3.1:8b && ollama serve",
        vllm: "vllm serve meta-llama/Llama-3.1-8B-Instruct --host 0.0.0.0 --port 8000 --max-model-len 32768"
      }
    },
    {
      id: "deepseek-v3-free",
      name: "DeepSeek-V3-Free",
      family: "DeepSeek",
      specialty: "Coding",
      license: "DeepSeek License",
      openRouterId: "deepseek/deepseek-chat:free",
      ollamaTag: "deepseek-v3",
      vllmRepo: "deepseek-ai/DeepSeek-V3",
      hfRepo: "deepseek-ai/DeepSeek-V3",
      contextWindow: 64000,
      minVramGb: 48,
      minRamGb: 64,
      summary: "High-throughput MoE coding and architecture model for OpenRouter free routing or multi-GPU servers.",
      ubuntuCommands: {
        ollama: "ollama pull deepseek-v3 && ollama serve",
        vllm: "vllm serve deepseek-ai/DeepSeek-V3 --host 0.0.0.0 --port 8000 --trust-remote-code"
      }
    }
  ];

  try {
    let osPrettyName = `${os.type()} ${os.release()}`;
    try {
      if (fs.existsSync("/etc/os-release")) {
        const osRelease = fs.readFileSync("/etc/os-release", "utf-8");
        const match = osRelease.match(/PRETTY_NAME="([^"]+)"/);
        if (match && match[1]) osPrettyName = match[1];
      }
    } catch {}

    const checkBin = (bin: string): Promise<boolean> =>
      new Promise((resolve) => {
        execFile("which", [bin], { timeout: 1200 }, (err, stdout) => {
          resolve(!err && Boolean(stdout?.trim()));
        });
      });

    const detectGpu = (): Promise<{ available: boolean; name?: string; vramGb?: number }> =>
      new Promise((resolve) => {
        execFile(
          "nvidia-smi",
          ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
          { timeout: 1500 },
          (err, stdout) => {
            if (err || !stdout?.trim()) {
              resolve({ available: false });
              return;
            }
            const firstLine = stdout.trim().split("\n")[0];
            const [name, memMb] = firstLine.split(",").map((s) => s.trim());
            const vramGb = memMb ? Math.round((Number(memMb) / 1024) * 10) / 10 : undefined;
            resolve({ available: true, name: name || "NVIDIA GPU", vramGb });
          }
        );
      });

    const [ollamaInstalled, vllmInstalled, dockerInstalled, gpuInfo] = await Promise.all([
      checkBin("ollama"),
      checkBin("vllm"),
      checkBin("docker"),
      detectGpu()
    ]);

    // Fetch or reuse OpenRouter live catalog to verify :free models
    let openRouterModels: any[] = [];
    let openRouterLive = false;
    if (cachedOpenRouterModels && Date.now() - cachedOpenRouterModels.fetchedAt < 10 * 60 * 1000) {
      openRouterModels = cachedOpenRouterModels.data;
      openRouterLive = true;
    } else {
      try {
        const orRes = await fetch("https://openrouter.ai/api/v1/models", {
          signal: AbortSignal.timeout(5000)
        });
        if (orRes.ok) {
          const orJson = await orRes.json();
          if (Array.isArray(orJson?.data)) {
            openRouterModels = orJson.data.map((m: any) => {
              const rawIn = m.pricing ? parseFloat(m.pricing.prompt) : NaN;
              const rawOut = m.pricing ? parseFloat(m.pricing.completion) : NaN;
              const hasValidPricing = Number.isFinite(rawIn) && Number.isFinite(rawOut) && rawIn >= 0 && rawOut >= 0;
              const inputPer1M = hasValidPricing ? rawIn * 1000000 : 0;
              const outputPer1M = hasValidPricing ? rawOut * 1000000 : 0;
              const isFree =
                (hasValidPricing && inputPer1M === 0 && outputPer1M === 0) ||
                String(m.id).toLowerCase().includes(":free") ||
                String(m.id) === "openrouter/free";
              return {
                id: m.id,
                provider: "openrouter",
                displayName: m.name || m.id,
                category: ["text", "code"],
                contextWindow: m.context_length || 128000,
                pricing: {
                  inputPer1M: hasValidPricing ? Number(inputPer1M.toFixed(4)) : 0,
                  outputPer1M: hasValidPricing ? Number(outputPer1M.toFixed(4)) : 0
                },
                isFree
              };
            });
            cachedOpenRouterModels = { fetchedAt: Date.now(), data: openRouterModels };
            openRouterLive = true;
          }
        }
      } catch (err) {
        console.warn("[api/free-tier/models] Live OpenRouter fetch skipped:", (err as any)?.message);
      }
    }

    const freeMap = new Map<string, any>();
    for (const m of openRouterModels) {
      if (m.isFree) {
        freeMap.set(String(m.id).toLowerCase(), m);
      }
    }

    const models = curatedBase.map((item) => {
      const liveMatch = freeMap.get(item.openRouterId.toLowerCase());
      return {
        ...item,
        contextWindow: liveMatch?.contextWindow || item.contextWindow,
        liveVerified: Boolean(liveMatch)
      };
    });

    const curatedOrIds = new Set(curatedBase.map((m) => m.openRouterId.toLowerCase()));
    const discoveredFreeModels = openRouterModels
      .filter((m) => {
        const idLower = String(m.id).toLowerCase();
        return (
          m.isFree &&
          idLower.endsWith(":free") &&
          !curatedOrIds.has(idLower)
        );
      })
      .slice(0, 18)
      .map((m) => ({
        id: m.id,
        name: String(m.displayName || m.id).replace(/\s*\(free\)\s*$/i, ""),
        contextWindow: m.contextWindow || 128000
      }));

    return res.json({
      success: true,
      fetchedAt: new Date().toISOString(),
      openRouterLive,
      host: {
        osName: osPrettyName,
        cpus: os.cpus().length,
        totalMemGb: Number((os.totalmem() / (1024 ** 3)).toFixed(1)),
        freeMemGb: Number((os.freemem() / (1024 ** 3)).toFixed(1)),
        ollamaInstalled,
        vllmInstalled,
        dockerInstalled,
        gpu: gpuInfo
      },
      models,
      discoveredFreeModels
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
}));

app.post("/api/proxy-test", requireAdminOrSession, handle(async (req, res) => {
  const { url, apiKey, apiFormat = "openai-compatible" } = req.body;
  if (!url || typeof url !== "string") {
    return res.json({ success: false, error: "Server URL is required.", models: [] });
  }

  const cleanUrl = url.trim().replace(/\/+$/, "");
  let targetUrl = cleanUrl;
  const headers: Record<string, string> = { "Content-Type": "application/json" };

  if (apiFormat === "ollama-native") {
    const rootUrl = cleanUrl.replace(/\/(v1|api)(\/.*)?$/, "");
    targetUrl = `${rootUrl}/api/tags`;
    if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  } else if (apiFormat === "anthropic-compatible") {
    targetUrl = cleanUrl.endsWith("/models") ? cleanUrl : cleanUrl.endsWith("/v1") ? `${cleanUrl}/models` : `${cleanUrl}/v1/models`;
    if (apiKey) headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    // openai-compatible
    let base = cleanUrl.replace(/\/chat\/completions$/, "").replace(/\/completions$/, "");
    if (!base.endsWith("/models")) {
      targetUrl = base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
    } else {
      targetUrl = base;
    }
    if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
  }

  const unsafeProbe = await checkUpstreamUrl(targetUrl, {
    allowPrivate: process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true",
    allowHttp: true
  });
  if (!unsafeProbe.ok) {
    return res.json({ success: false, error: `Refused URL: ${unsafeProbe.reason}`, models: [] });
  }

  try {
    // safeFetch: validates every resolved address, pins it for the
    // connection (DNS-rebinding safe) and re-validates each redirect hop.
    const r = await safeFetch(targetUrl, {
      headers,
      allowPrivate: process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true",
      allowHttp: true,
      timeoutMs: 15000
    });

    if (!r.ok) {
      const errorBody = await r.text();
      return res.json({ 
        success: false, 
        error: `HTTP ${r.status} from ${targetUrl}: ${errorBody.substring(0, 150)}`, 
        models: [] 
      });
    }

    const data = await r.json();
    let models: string[] = [];

    if (data.data && Array.isArray(data.data)) {
      models = data.data.map((m: any) => m.id || m.name || m);
    } else if (Array.isArray(data)) {
      models = data.map((m: any) => m.id || m.name || m);
    } else if (data.models && Array.isArray(data.models)) {
      models = data.models.map((m: any) => m.id || m.name || m);
    }

    res.json({ success: true, resolvedUrl: targetUrl, models: models.filter(m => typeof m === 'string') });
  } catch (e: any) {
    console.error("Proxy Test Error:", e);
    let errorMessage = e.message;
    if (e.code === 'ECONNREFUSED') {
      const isLocal = e.address === '127.0.0.1' || e.address === 'localhost';
      errorMessage = isLocal 
        ? `CONNECTION REFUSED: Cloud proxy cannot reach localhost:${e.port}. Expose your local server with an HTTPS tunnel (ngrok / Cloudflare Tunnel) and enter the public https://.../v1 URL.`
        : `Connection Refused (${e.address}:${e.port}). Ensure the GPU server/tunnel is running and accessible.`;
    }
    res.json({ success: false, error: errorMessage, models: [] });
  }
}));

app.post("/api/chat/custom", requireAdminOrSession, handle(async (req, res) => {
  const {
    baseUrl,
    apiKey: clientApiKey,
    customProviderId,
    modelId,
    messages,
    apiFormat = "openai-compatible",
    contextWindow = 32768,
    enableToolCalling = true,
    enableWebServerTools = false,
    timeoutMs = 45000
  } = req.body;
  // Credential isolation: the browser references its custom provider by id;
  // the key is resolved from the server-side encrypted vault. An explicit
  // client key remains supported for ad-hoc (unsaved) endpoint testing.
  const apiKey = resolveVaultKey(clientApiKey, String(customProviderId || "").trim());

  if (!baseUrl || !modelId || !messages) {
    return res.status(400).json({ success: false, error: "Missing required fields: baseUrl, modelId, or messages" });
  }

  const cleanBase = String(baseUrl).trim().replace(/\/+$/, "");
  let targetUrl = cleanBase;

  if (apiFormat === "ollama-native") {
    const rootUrl = cleanBase.replace(/\/(v1|api)(\/.*)?$/, "");
    targetUrl = `${rootUrl}/api/chat`;
  } else if (apiFormat === "anthropic-compatible") {
    targetUrl = cleanBase.includes("/messages") ? cleanBase : cleanBase.endsWith("/v1") ? `${cleanBase}/messages` : `${cleanBase}/v1/messages`;
  } else {
    if (!cleanBase.includes('/chat/completions') && !cleanBase.includes('/completions') && !cleanBase.includes('/generateContent')) {
      targetUrl = cleanBase.endsWith('/v1') ? `${cleanBase}/chat/completions` : `${cleanBase}/v1/chat/completions`;
    }
  }

  // Server-side fetch to a caller-supplied URL: private/loopback targets must be
  // rejected unless explicitly allowed for self-hosted runners.
  const allowPrivateUpstream = process.env.ALO_ALLOW_PRIVATE_UPSTREAM === "true";
  const unsafeCustom = await checkUpstreamUrl(targetUrl, {
    allowPrivate: allowPrivateUpstream,
    allowHttp: true
  });
  if (!unsafeCustom.ok) {
    return res.status(400).json({ success: false, error: `Refused upstream URL: ${unsafeCustom.reason}` });
  }

  try {
    const proxyToolCalls: any[] = [];
    let workingMessages = Array.isArray(messages) ? [...messages] : [];

    // ENABLE_WEB_SERVER_TOOLS: Run proxy-side WebSearch before forwarding to OpenAI/Ollama/NVIDIA NIM upstreams
    if (enableWebServerTools) {
      const lastUser = [...workingMessages].reverse().find((m: any) => m.role === "user")?.content || "";
      if (lastUser && (isSearchRequired(lastUser) || lastUser.toLowerCase().includes("search") || lastUser.toLowerCase().includes("latest"))) {
        const searchStart = Date.now();
        try {
          const { getToolRegistry } = await import("./src/core/tools/toolRegistry");
          const toolRegistry = await getToolRegistry();
          const searchRes = await toolRegistry["web_search_tool"].run({ query: lastUser });
          if (searchRes?.results?.length) {
            proxyToolCalls.push({
              toolId: "web_search_tool",
              toolName: "Proxy WebSearch (ENABLE_WEB_SERVER_TOOLS)",
              input: { query: lastUser },
              output: searchRes,
              success: true,
              latencyMs: Date.now() - searchStart
            });

            const snippets = searchRes.results.slice(0, 4).map((r: any, idx: number) =>
              `[${idx + 1}] ${r.title} (${r.url})\n${r.snippet}`
            ).join("\n\n");

            workingMessages.unshift({
              role: "system",
              content: `[PROXY WEB SEARCH RESULTS - ENABLE_WEB_SERVER_TOOLS=true]\nQuery: "${lastUser}"\n\n${snippets}\n\nUse these live web findings to answer accurately.`
            });
          }
        } catch (searchErr: any) {
          console.warn("[chat/custom] Proxy web search warning:", searchErr.message);
        }
      }
    }

    // Apply lightweight context budgeting notice when contextWindow < 32K
    const effectiveLimit = Number(contextWindow) || 32768;
    const { finalMessages } = compactMessagesForBudget(workingMessages, "", effectiveLimit);

    if (apiFormat === "anthropic-compatible") {
      const systemMsg = finalMessages.filter((m: any) => m.role === "system").map((m: any) => m.content).join("\n\n");
      const anthropicMsgs = finalMessages.filter((m: any) => m.role !== "system").map((m: any) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content || " "
      }));

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01"
      };
      if (apiKey) headers["x-api-key"] = apiKey;

      const response = await safeFetch(targetUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: modelId,
          system: systemMsg || undefined,
          messages: anthropicMsgs,
          max_tokens: 4096,
          tools: enableToolCalling ? anthropicTools : undefined
        }),
        allowPrivate: allowPrivateUpstream,
        allowHttp: true,
        timeoutMs
      });

      const text = await response.text();
      if (!response.ok) {
        return res.status(response.status).json({ success: false, error: text || "Anthropic-compatible custom endpoint error" });
      }
      const data = JSON.parse(text);
      const content = Array.isArray(data.content)
        ? data.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n")
        : "";
      return res.json({
        success: true,
        content,
        choices: [{ message: { role: "assistant", content } }],
        toolCalls: proxyToolCalls.length ? proxyToolCalls : undefined,
        usage: data.usage
      });
    }

    if (apiFormat === "ollama-native") {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

      const response = await safeFetch(targetUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: modelId,
          messages: finalMessages,
          stream: false,
          options: { num_ctx: effectiveLimit }
        }),
        allowPrivate: allowPrivateUpstream,
        allowHttp: true,
        timeoutMs
      });

      const text = await response.text();
      if (!response.ok) {
        return res.status(response.status).json({ success: false, error: text || "Ollama native endpoint error" });
      }
      const data = JSON.parse(text);
      const content = data.message?.content || data.response || "";
      return res.json({
        success: true,
        content,
        choices: [{ message: { role: "assistant", content } }],
        toolCalls: proxyToolCalls.length ? proxyToolCalls : undefined
      });
    }

    // Default: OpenAI-compatible (vLLM / RunPod / Tunneled Ollama /v1 / NVIDIA NIM)
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

    const loopMessages = [...finalMessages];
    const proxyTools = enableToolCalling
      ? openAITools.filter(t => ["web_search_tool", "browse_url_tool", "file_read_tool", "project_scan_tool"].includes(t.function.name))
      : undefined;

    for (let round = 0; round < 3; round++) {
      const bodyPayload: any = {
        model: modelId,
        messages: loopMessages,
        stream: false
      };
      if (proxyTools && proxyTools.length > 0 && round < 2) {
        bodyPayload.tools = proxyTools;
        bodyPayload.tool_choice = "auto";
      }

      let response = await safeFetch(targetUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyPayload),
        allowPrivate: allowPrivateUpstream,
        allowHttp: true,
        timeoutMs
      });

      // Fallback cleanly if upstream model does not have --enable-auto-tool-choice configured
      if (!response.ok && bodyPayload.tools) {
        const errSnippet = await response.text();
        if (errSnippet.toLowerCase().includes("tool") || response.status === 400 || response.status === 422) {
          delete bodyPayload.tools;
          delete bodyPayload.tool_choice;
          response = await safeFetch(targetUrl, {
            method: "POST",
            headers,
            body: JSON.stringify(bodyPayload),
            allowPrivate: allowPrivateUpstream,
            allowHttp: true,
            timeoutMs
          });
        } else {
          return res.status(response.status).json({ success: false, error: errSnippet || "Custom endpoint error" });
        }
      }

      const text = await response.text();
      if (!response.ok) {
        let errorJson;
        try { errorJson = JSON.parse(text); } catch {}
        return res.status(response.status).json({
          success: false,
          error: errorJson?.error?.message || text || "Custom endpoint error"
        });
      }

      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        const snippet = text.trim().slice(0, 120);
        if (text.trim().startsWith("<")) {
          return res.status(500).json({ success: false, error: `Received HTML instead of JSON from ${targetUrl}. Verify your /v1 URL or tunnel status. Snippet: ${snippet}` });
        }
        return res.status(500).json({ success: false, error: `Invalid JSON response from custom endpoint. Snippet: ${snippet}` });
      }

      const msg = data.choices?.[0]?.message;
      if (msg?.tool_calls && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0 && round < 2) {
        loopMessages.push(msg);
        for (const tc of msg.tool_calls) {
          const toolName = tc.function?.name;
          let args: any = {};
          try { args = JSON.parse(tc.function?.arguments || "{}"); } catch {}
          const tStart = Date.now();
          const result = await executeLocalTool(toolName, args);
          proxyToolCalls.push({
            toolId: tc.id || toolName,
            toolName,
            input: args,
            output: result,
            success: result?.success !== false,
            latencyMs: Date.now() - tStart
          });
          loopMessages.push({
            role: "tool",
            tool_call_id: tc.id,
            name: toolName,
            content: JSON.stringify(result)
          });
        }
        continue;
      }

      return res.json({
        success: true,
        ...data,
        toolCalls: proxyToolCalls.length ? proxyToolCalls : undefined
      });
    }
  } catch (error: any) {
    console.error("Custom AI Request Error:", error);
    let errorMessage = error.name === "TimeoutError"
      ? `GPU server request timed out after ${Math.round(timeoutMs / 1000)}s.`
      : error.message;
    if (error.code === 'ECONNREFUSED') {
      errorMessage = `Could not connect to custom server (${error.address}:${error.port}). Verify the tunnel URL and make sure the server is running.`;
    }
    return res.status(500).json({ success: false, error: errorMessage });
  }
}));

// Terminal error handler. Must be registered after all routes; without it a
// rejecting async handler leaves the client hanging and can crash the process.
// Bodies are deliberately generic in production: stack traces and provider
// responses can contain credentials.
const terminalErrorHandler = (
  err: any,
  req: express.Request,
  res: express.Response,
  _next: express.NextFunction
) => {
  // Map framework errors to their correct HTTP status. Without this, a multer
  // LIMIT_FILE_SIZE (a client mistake) surfaced as a 500 and the client could
  // not tell "too large" from "server broken".
  let status = Number(err?.status || err?.statusCode) || 500;
  if (err?.code === "LIMIT_FILE_SIZE") status = 413;
  else if (err?.code === "LIMIT_FILE_COUNT" || err?.code === "LIMIT_UNEXPECTED_FILE") status = 400;
  else if (err?.type === "entity.too.large") status = 413;
  else if (typeof err?.code === "string" && err.code.startsWith("LIMIT_") && status === 500) status = 400;
  const safeMessage = status >= 500 && process.env.NODE_ENV === "production"
    ? "Internal server error."
    : status >= 500
      ? redactSecretsInText(err?.stack || err?.message || "Internal server error.")
      : redactSecretsInText(err?.message || "Request failed.");
  // Structured, fully redacted server-side diagnostics (Phase 2). Production
  // omits stacks entirely; everything that is logged passes the redactor.
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      evt: "route_error",
      method: req.method,
      path: safeUrlForLog(req.originalUrl),
      status,
      message: redactSecretsInText(String(err?.message || "")),
      ...(process.env.NODE_ENV === "production"
        ? {}
        : { stack: redactSecretsInText(String(err?.stack || "")) })
    })
  );
  if (res.headersSent) return;
  res.status(status).json({ success: false, error: safeMessage });
};

app.use(terminalErrorHandler);

// Mount ALO Unified API Gateway (/v1/*) and Control-Plane (/api/gateway/*)
// CORS is enabled ONLY for the public OpenAI-compatible surface (/v1), which is
// designed to be called from browser clients. /api/* stays same-origin because
// it can reach the control plane and server-side credentials.
const CORS_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS || "*")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function applyV1Cors(req: express.Request, res: express.Response) {
  const origin = req.headers.origin;
  if (!origin) return;
  const allowed = CORS_ORIGINS.includes("*") || CORS_ORIGINS.includes(origin);
  if (!allowed) return;
  res.setHeader("Access-Control-Allow-Origin", CORS_ORIGINS.includes("*") ? "*" : origin);
  if (!CORS_ORIGINS.includes("*")) res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, x-api-key, x-goog-api-key, x-alo-compression, anthropic-version"
  );
  res.setHeader("Access-Control-Max-Age", "600");
}

app.use("/v1", (req, res, next) => {
  applyV1Cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  return next();
});

app.use("/v1", createUnifiedGatewayV1Router());
app.use("/api/gateway", createGatewayControlRouter());

// Registered after the routers: Express resolves errors with the error
// middleware that follows the failing layer, so without this second mount a
// throw inside /v1 or /api/gateway would reach Express's default handler and
// leak a stack trace (and the response shape) instead of the redacted JSON.
app.use(terminalErrorHandler);

// Lightweight health check for Ubuntu PM2 / Nginx / GitHub Actions deploy verification
app.get(["/healthz", "/api/health"], (_req, res) => {
  res.json({
    ok: true,
    status: "healthy",
    service: "alo-ai-gateway",
    uptimeSec: Math.floor(process.uptime()),
    env: process.env.NODE_ENV || "development",
    timestamp: new Date().toISOString()
  });
});

// Serve frontend build output or run Vite dev server
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Phase 2: retro-fit async rejection capture over every route registered on
  // the app (gateway routers wrap themselves in their factories). Belt and
  // braces with the per-route `handle()` wrapper — idempotent per handler.
  wrapAsyncRoutes(app);

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`ALO AI Server running on http://0.0.0.0:${PORT}`);
  });

  // Controlled failure handling: fatal process errors are logged (structured,
  // redacted) and trigger a graceful drain instead of an abrupt abort or a
  // silent continuation in a broken state. SIGTERM/SIGINT drain the same way
  // so orchestrator restarts never kill in-flight requests mid-response.
  const shutdown = createGracefulShutdown(httpServer);
  installProcessGuards({ shutdown });
  process.on("SIGTERM", () => shutdown("SIGTERM", 0));
  process.on("SIGINT", () => shutdown("SIGINT", 0));
}

startServer();
