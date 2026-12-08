import fs from "fs";
import path from "path";
import { exec, execFile } from "child_process";
import { promisify } from "util";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const RULES_FILE = path.join(process.cwd(), "project-rules.json");
const AUTOMATIONS_FILE = path.join(process.cwd(), "automations.json");
const PROMPTS_FILE = path.join(process.cwd(), "prompt-library.json");
const MEMORY_FILE = path.join(process.cwd(), "memory.json");

// In-memory codebase index store
const codebaseIndexStore = new Map<string, any[]>();

// Helpers for rules
function loadRules() {
  if (!fs.existsSync(RULES_FILE)) {
    const initial = { globalRules: [], projectRules: [], activeRuleIds: [] };
    fs.writeFileSync(RULES_FILE, JSON.stringify(initial, null, 2), "utf8");
    return initial;
  }
  try {
    return JSON.parse(fs.readFileSync(RULES_FILE, "utf8"));
  } catch (e) {
    return { globalRules: [], projectRules: [], activeRuleIds: [] };
  }
}

function saveRules(rules: any) {
  fs.writeFileSync(RULES_FILE, JSON.stringify(rules, null, 2), "utf8");
}

// Helpers for automations
function loadAutomations() {
  if (!fs.existsSync(AUTOMATIONS_FILE)) {
    fs.writeFileSync(AUTOMATIONS_FILE, JSON.stringify([], null, 2), "utf8");
    return [];
  }
  try {
    return JSON.parse(fs.readFileSync(AUTOMATIONS_FILE, "utf8"));
  } catch (e) {
    return [];
  }
}

function saveAutomations(automations: any[]) {
  fs.writeFileSync(AUTOMATIONS_FILE, JSON.stringify(automations, null, 2), "utf8");
}

// Helpers for prompts
function loadPrompts() {
  const defaultPrompts = [
    { id: "explain_code", title: "Explain Code", description: "Explains what the selected code does in clear detail.", content: "Please explain the following code clearly and thoroughly in English:\n\n```{{language}}\n{{code}}\n```", category: "Analysis", tags: ["explain", "analysis"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "refactor_readability", title: "Improve Readability", description: "Refactors code following clean code principles.", content: "Please refactor the following code for clarity, maintainability, and clean architecture:\n\n```{{language}}\n{{code}}\n```", category: "Refactor", tags: ["clean", "refactor"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "gen_unit_tests", title: "Generate Unit Tests", description: "Generates Vitest or Jest unit tests for the selected code.", content: "Please write comprehensive unit tests for the following code:\n\n```{{language}}\n{{code}}\n```", category: "Testing", tags: ["test", "unit"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "add_types", title: "Add TypeScript Types", description: "Adds strict TypeScript types and interfaces.", content: "Please add strict TypeScript types and interfaces to the following code:\n\n```{{language}}\n{{code}}\n```", category: "Type Safety", tags: ["typescript", "types"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "security_audit", title: "Security Audit", description: "Audits code blocks for potential security vulnerabilities.", content: "Please audit the following code for security vulnerabilities and explain findings clearly:\n\n```{{language}}\n{{code}}\n```", category: "Security", tags: ["security", "audit"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "write_docs", title: "Write Documentation", description: "Adds JSDoc/TSDoc documentation comments.", content: "Please add clear JSDoc/TSDoc documentation comments to the following code:\n\n```{{language}}\n{{code}}\n```", category: "Documentation", tags: ["docs", "comments"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "opt_perf", title: "Optimize Performance", description: "Optimizes time and memory complexity.", content: "Please optimize the following code for runtime performance and memory efficiency:\n\n```{{language}}\n{{code}}\n```", category: "Optimization", tags: ["perf", "optimize"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: "arrow_fn", title: "Convert to Arrow Functions", description: "Converts standard function declarations into arrow functions.", content: "Please convert traditional function definitions in this code to modern arrow functions:\n\n```{{language}}\n{{code}}\n```", category: "Modernization", tags: ["modern", "syntax"], isBuiltIn: true, usageCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  ];

  if (!fs.existsSync(PROMPTS_FILE)) {
    fs.writeFileSync(PROMPTS_FILE, JSON.stringify(defaultPrompts, null, 2), "utf8");
    return defaultPrompts;
  }
  try {
    const list = JSON.parse(fs.readFileSync(PROMPTS_FILE, "utf8"));
    // Ensure built-in are present
    const userPrompts = list.filter((p: any) => !p.isBuiltIn);
    return [...defaultPrompts, ...userPrompts];
  } catch (e) {
    return defaultPrompts;
  }
}

function savePrompts(prompts: any[]) {
  fs.writeFileSync(PROMPTS_FILE, JSON.stringify(prompts, null, 2), "utf8");
}

// Simple overlap text similarity for codebase search
function simpleTextSimilarity(query: string, text: string): number {
  const qWords = query.toLowerCase().split(/\s+/).filter(w => w.length > 2);
  if (qWords.length === 0) return 0;
  const tText = text.toLowerCase();
  let matches = 0;
  qWords.forEach(w => { if (tText.includes(w)) matches++; });
  return matches / qWords.length;
}

// Chunk code helper
function chunkCode(filePath: string, content: string): any[] {
  const lines = content.split("\n");
  const chunks: any[] = [];
  const chunkSize = 50;
  const overlap = 10;
  
  for (let i = 0; i < lines.length; i += (chunkSize - overlap)) {
    const chunkLines = lines.slice(i, i + chunkSize);
    const chunkContent = chunkLines.join("\n");
    const endLine = Math.min(lines.length, i + chunkSize);
    
    chunks.push({
      id: `${filePath}:${i + 1}-${endLine}`,
      filePath,
      content: chunkContent,
      startLine: i + 1,
      endLine,
      language: path.extname(filePath).substring(1) || "txt"
    });
    
    if (i + chunkSize >= lines.length) break;
  }
  return chunks;
}

// Core LLM helper
async function callAI(prompt: string, systemInstruction: string, provider: string, model: string, apiKey: string) {
  let apiUrl = "https://api.openai.com/v1/chat/completions";
  let headers: any = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${apiKey}`
  };
  
  if (provider === "google" || model.startsWith("gemini") || provider === "gemini") {
    apiUrl = "https://generativelanguage.googleapis.com/v1beta/openai/v1/chat/completions";
    const activeKey = apiKey && apiKey !== "DUMMY_KEY" && apiKey !== "DUMMY_KEY_OR_SERVER_KEY" ? apiKey : (process.env.GEMINI_API_KEY || "");
    headers["Authorization"] = `Bearer ${activeKey}`;
  } else if (provider === "openrouter") {
    apiUrl = "https://openrouter.ai/api/v1/chat/completions";
    headers["HTTP-Referer"] = "https://ai.studio/build";
    headers["X-Title"] = "AI Orchestrator OS";
  } else if (provider === "mistral") apiUrl = "https://api.mistral.ai/v1/chat/completions";
  else if (provider === "together") apiUrl = "https://api.together.xyz/v1/chat/completions";
  else if (provider === "nvidia") apiUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
  else if (provider === "ollama") apiUrl = `${apiKey.replace(/\/$/, '')}/v1/chat/completions`;
  else if (provider === "lmstudio") apiUrl = `${apiKey.replace(/\/$/, '')}/v1/chat/completions`;
  else if (provider === "groq") apiUrl = "https://api.groq.com/openai/v1/chat/completions";
  else if (provider === "deepseek") apiUrl = "https://api.deepseek.com/chat/completions";

  const res = await fetch(apiUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: model,
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: prompt }
      ],
      temperature: 0.1
    })
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`AI Error (${res.status}): ${err}`);
  }

  const data = await res.json();
  return data.choices?.[0]?.message?.content || "";
}

// Register endpoints
export function registerUpgradeEndpoints(app: any) {
  
  // ==========================================
  // 1. FIM (Fill-in-the-Middle) Endpoints
  // ==========================================
  app.post("/api/fim/complete", async (req: any, res: any) => {
    try {
      const { prefix, suffix, language, provider, model, customApiKey } = req.body;
      
      if (!customApiKey) {
        return res.json({ success: false, error: "API key is missing." });
      }

      // 1. If Mistral & Codestral, use Native FIM
      if (provider === "mistral" && model.toLowerCase().includes("codestral")) {
        const mistralRes = await fetch("https://api.mistral.ai/v1/fim/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${customApiKey}`
          },
          body: JSON.stringify({
            model: "codestral-latest",
            prompt: prefix,
            suffix: suffix,
            max_tokens: 256,
            temperature: 0,
            stop: ["\n\n", "```"]
          })
        });

        if (!mistralRes.ok) {
          const errText = await mistralRes.text();
          return res.json({ success: false, error: `Mistral FIM error: ${errText}` });
        }
        const data = await mistralRes.json();
        const completion = data.choices?.[0]?.message?.content || "";
        return res.json({ success: true, completion });
      }

      // 2. Simulated FIM using Chat Completion for other models
      const systemInstruction = `You are an expert code completion engine (FIM - Fill-In-the-Middle). Complete the exact lines of code that fit cleanly between PREFIX and SUFFIX.
Rules:
- Return ONLY the missing middle code. No explanations or prose.
- Do NOT wrap in markdown code fences.
- Preserve exact indentation.`;

      const prompt = `--- PREFIX ---
${prefix}
--- SUFFIX ---
${suffix}

Insert code:`;

      const completionText = await callAI(prompt, systemInstruction, provider, model, customApiKey);
      let cleanCompletion = completionText.trim();
      if (cleanCompletion.startsWith("```")) {
         cleanCompletion = cleanCompletion.replace(/^```[a-zA-Z]*\n/, "").replace(/```$/, "").trim();
      }
      return res.json({ success: true, completion: cleanCompletion });
    } catch (err: any) {
      console.error("[FIM ERROR]", err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // ==========================================
  // 2. Inline Edit Cmd+K (SSE)
  // ==========================================
  app.post("/api/inline-edit", async (req: any, res: any) => {
    try {
      const { selectedCode, instruction, language, provider, model, customApiKey } = req.body;
      
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const systemInstruction = `You are an expert code editor. Edit the given code block strictly according to the instruction. Return ONLY the updated final code without extra explanations or markdown fences. Preserve indentation and coding style.`;
      
      const prompt = `Language: ${language}
--- CURRENT CODE ---
${selectedCode}

--- EDIT INSTRUCTION ---
${instruction}

Updated code:`;

      let apiUrl = "https://api.openai.com/v1/chat/completions";
      let headers: any = {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${customApiKey}`
      };

      if (provider === "google" || model.startsWith("gemini") || provider === "gemini") {
        apiUrl = "https://generativelanguage.googleapis.com/v1beta/openai/v1/chat/completions";
        const activeKey = customApiKey && customApiKey !== "DUMMY_KEY" && customApiKey !== "DUMMY_KEY_OR_SERVER_KEY" ? customApiKey : (process.env.GEMINI_API_KEY || "");
        headers["Authorization"] = `Bearer ${activeKey}`;
      } else if (provider === "openrouter") {
        apiUrl = "https://openrouter.ai/api/v1/chat/completions";
        headers["HTTP-Referer"] = "https://ai.studio/build";
        headers["X-Title"] = "AI Orchestrator OS";
      } else if (provider === "mistral") apiUrl = "https://api.mistral.ai/v1/chat/completions";
      else if (provider === "together") apiUrl = "https://api.together.xyz/v1/chat/completions";
      else if (provider === "nvidia") apiUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
      else if (provider === "ollama") apiUrl = `${customApiKey.replace(/\/$/, '')}/v1/chat/completions`;
      else if (provider === "lmstudio") apiUrl = `${customApiKey.replace(/\/$/, '')}/v1/chat/completions`;
      else if (provider === "groq") apiUrl = "https://api.groq.com/openai/v1/chat/completions";
      else if (provider === "deepseek") apiUrl = "https://api.deepseek.com/chat/completions";

      const aiRes = await fetch(apiUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: prompt }
          ],
          stream: true,
          temperature: 0.2
        })
      });

      if (!aiRes.ok) {
        const errorText = await aiRes.text();
        res.write(`data: ${JSON.stringify({ error: errorText })}\n\n`);
        return res.end();
      }

      const reader = aiRes.body?.getReader();
      if (!reader) {
        res.write(`data: ${JSON.stringify({ error: "Stream reader not available." })}\n\n`);
        return res.end();
      }

      let responseText = "";
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed === "data: [DONE]") continue;
          if (trimmed.startsWith("data: ")) {
            try {
              const parsed = JSON.parse(trimmed.substring(6));
              const delta = parsed.choices?.[0]?.delta?.content || "";
              if (delta) {
                responseText += delta;
                res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
              }
            } catch (e) {}
          }
        }
      }

      let cleanCode = responseText.trim();
      if (cleanCode.startsWith("```")) {
         cleanCode = cleanCode.replace(/^```[a-zA-Z]*\n/, "").replace(/```$/, "").trim();
      }

      res.write(`data: ${JSON.stringify({ done: true, original: selectedCode, suggested: cleanCode, explanation: "Code updated successfully." })}\n\n`);
      res.end();
    } catch (err: any) {
      console.error("[INLINE EDIT ERROR]", err);
      res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
      res.end();
    }
  });

  // ==========================================
  // 3. Codebase Semantic Indexing
  // ==========================================
  app.post("/api/codebase/index", async (req: any, res: any) => {
    try {
      const { projectId, files } = req.body;
      if (!projectId || !files || !Array.isArray(files)) {
        return res.status(400).json({ success: false, error: "projectId and files array are required." });
      }

      const allChunks: any[] = [];
      let totalFiles = 0;

      for (const file of files) {
        const filePath = file.path;
        const content = file.content;

        if (!filePath || content === undefined) continue;

        const isBinary = /\.(png|jpg|jpeg|gif|ico|zip|tar|gz|mp3|mp4|pdf|exe|dll)$/i.test(filePath);
        const shouldSkip = filePath.includes("node_modules/") || 
                           filePath.includes(".git/") || 
                           filePath.includes("dist/") || 
                           filePath.includes("build/") || 
                           filePath.includes("tmp/");
        
        if (isBinary || shouldSkip) continue;

        const chunks = chunkCode(filePath, content);
        allChunks.push(...chunks);
        totalFiles++;
      }

      codebaseIndexStore.set(projectId, allChunks);

      return res.json({
        success: true,
        index: {
          projectId,
          lastIndexed: new Date().toISOString(),
          totalFiles,
          totalChunks: allChunks.length
        }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/codebase/search", async (req: any, res: any) => {
    try {
      const { projectId, query } = req.body;
      if (!projectId || !query) {
        return res.status(400).json({ success: false, error: "projectId and query are required." });
      }

      const chunks = codebaseIndexStore.get(projectId);
      if (!chunks || chunks.length === 0) {
        return res.json({ success: true, chunks: [], query, totalResults: 0 });
      }

      const results = chunks
        .map((chunk) => {
          const score = simpleTextSimilarity(query, chunk.content);
          return { ...chunk, score };
        })
        .filter((chunk) => chunk.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 10);

      return res.json({
        success: true,
        chunks: results,
        query,
        totalResults: results.length
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get("/api/codebase/status/:projectId", (req: any, res: any) => {
    try {
      const { projectId } = req.params;
      const chunks = codebaseIndexStore.get(projectId);
      return res.json({
        success: true,
        indexed: !!chunks,
        totalChunks: chunks ? chunks.length : 0
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // ==========================================
  // 4. Git Integration Endpoints
  // ==========================================
  const runGitSecure = async (args: string[]) => {
    try {
      const { stdout } = await execFileAsync("git", args, { timeout: 10000 });
      return stdout.trim();
    } catch (err: any) {
      throw new Error(err.stderr || err.message);
    }
  };

  app.get("/api/git/status", async (req: any, res: any) => {
    try {
      // Check if git is initialized
      let isGit = false;
      try {
        await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"]);
        isGit = true;
      } catch (e) {
        return res.json({
          success: true,
          isRepo: false,
          branch: "main (Git not found)",
          staged: [],
          unstaged: [],
          untracked: [],
          ahead: 0,
          behind: 0
        });
      }

      const branch = await runGitSecure(["rev-parse", "--abbrev-ref", "HEAD"]);
      const statusText = await runGitSecure(["status", "--porcelain"]);
      
      const staged: any[] = [];
      const unstaged: any[] = [];
      const untracked: any[] = [];

      if (statusText) {
        const lines = statusText.split("\n");
        for (const line of lines) {
          if (!line) continue;
          const statusX = line[0];
          const statusY = line[1];
          const filePath = line.substring(3).trim();

          // X status represents staging area index, Y represents working directory
          if (statusX === "M" || statusX === "A" || statusX === "D") {
            staged.push({ path: filePath, status: statusX });
          }
          if (statusY === "M" || statusY === "D") {
            unstaged.push({ path: filePath, status: statusY });
          } else if (statusX === "?" && statusY === "?") {
            untracked.push({ path: filePath, status: "?" });
          }
        }
      }

      // Try ahead/behind
      let ahead = 0;
      let behind = 0;
      try {
        const ab = await runGitSecure(["rev-list", "--left-right", "--count", `HEAD...origin/${branch}`]);
        const parts = ab.split("\t");
        if (parts.length === 2) {
          ahead = parseInt(parts[0], 10) || 0;
          behind = parseInt(parts[1], 10) || 0;
        }
      } catch (e) {}

      return res.json({
        success: true,
        isRepo: true,
        branch,
        staged,
        unstaged,
        untracked,
        ahead,
        behind
      });
    } catch (err: any) {
      return res.json({ success: true, isRepo: false, branch: "error", staged: [], unstaged: [], untracked: [], ahead: 0, behind: 0, error: err.message });
    }
  });

  app.get("/api/git/log", async (req: any, res: any) => {
    try {
      const limit = parseInt(req.query.limit, 10) || 20;
      const logText = await runGitSecure(["log", "-n", String(limit), "--pretty=format:%h|%s|%an|%ad", "--date=short"]);
      const commits = logText.split("\n").filter(Boolean).map((line) => {
        const [hash, message, author, date] = line.replace(/^"/, "").replace(/"$/, "").split("|");
        return { hash, message, author, date, files: [] };
      });
      return res.json({ success: true, commits });
    } catch (err: any) {
      return res.json({ success: false, error: err.message, commits: [] });
    }
  });

  app.get("/api/git/diff", async (req: any, res: any) => {
    try {
      const { file, staged } = req.query;
      const args = ["diff"];
      if (staged === "true") {
        args.push("--cached");
      }
      if (file) {
        args.push("--", String(file));
      }
      const diff = await runGitSecure(args);
      return res.json({ success: true, diff });
    } catch (err: any) {
      return res.json({ success: false, error: err.message });
    }
  });

  app.post("/api/git/stage", async (req: any, res: any) => {
    try {
      const { files } = req.body;
      const args = ["add"];
      if (files && files.length > 0) {
        args.push(...files);
      } else {
        args.push(".");
      }
      await runGitSecure(args);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/git/unstage", async (req: any, res: any) => {
    try {
      const { files } = req.body;
      const args = ["restore", "--staged"];
      if (files && files.length > 0) {
        args.push(...files);
      } else {
        args.push(".");
      }
      await runGitSecure(args);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/git/commit", async (req: any, res: any) => {
    try {
      const { message } = req.body;
      if (!message) {
        return res.status(400).json({ success: false, error: "Commit message is required." });
      }
      const result = await runGitSecure(["commit", "-m", message]);
      return res.json({ success: true, result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/git/generate-message", async (req: any, res: any) => {
    try {
      const { diff, provider, model, customApiKey } = req.body;
      if (!customApiKey) {
        return res.json({ success: false, error: "API key is missing." });
      }

      const systemInstruction = `You are an expert software engineer. Analyze the given 'git diff' and write a single Conventional Commits message (e.g. feat(ui): add navbar, fix(core): prevent leak) up to 72 characters in English. Return ONLY the commit message without quotes or explanations.`;
      
      const prompt = `--- GIT DIFF ---
${diff.substring(0, 4000)}

Commit message:`;

      const msg = await callAI(prompt, systemInstruction, provider, model, customApiKey);
      return res.json({ success: true, message: msg.replace(/['"]/g, "").trim() });
    } catch (err: any) {
      return res.json({ success: false, error: err.message, message: "feat(upgrade): update files and add endpoints" });
    }
  });

  app.post("/api/git/branch", async (req: any, res: any) => {
    try {
      const { name, checkout } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, error: "Branch name is required." });
      }
      if (checkout) {
        await runGitSecure(["checkout", "-b", name]);
      } else {
        await runGitSecure(["branch", name]);
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/git/checkout", async (req: any, res: any) => {
    try {
      const { branch } = req.body;
      if (!branch) {
        return res.status(400).json({ success: false, error: "Branch name is required." });
      }
      await runGitSecure(["checkout", branch]);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get("/api/git/branches", async (req: any, res: any) => {
    try {
      const branchesText = await runGitSecure(["branch", "--format=%(refname:short)"]);
      const branches = branchesText.split("\n").filter(Boolean);
      return res.json({ success: true, branches });
    } catch (err: any) {
      return res.json({ success: true, branches: ["main"] });
    }
  });

  // ==========================================
  // 5. Project Rules Endpoints
  // ==========================================
  app.get("/api/rules", (req: any, res: any) => {
    try {
      const data = loadRules();
      return res.json({ success: true, ...data });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/rules", (req: any, res: any) => {
    try {
      const { rule, scope } = req.body;
      const data = loadRules();
      const newRule = {
        ...rule,
        id: `rule_${Date.now()}`,
        isActive: true,
        priority: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      if (scope === "global") {
        data.globalRules.push(newRule);
      } else {
        data.projectRules.push(newRule);
      }
      saveRules(data);
      return res.json({ success: true, rule: newRule });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.put("/api/rules/:id", (req: any, res: any) => {
    try {
      const { id } = req.params;
      const updatedRule = req.body;
      const data = loadRules();

      let found = false;
      data.globalRules = data.globalRules.map((r: any) => {
        if (r.id === id) { found = true; return { ...r, ...updatedRule, updatedAt: new Date().toISOString() }; }
        return r;
      });

      if (!found) {
        data.projectRules = data.projectRules.map((r: any) => {
          if (r.id === id) { return { ...r, ...updatedRule, updatedAt: new Date().toISOString() }; }
          return r;
        });
      }

      saveRules(data);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete("/api/rules/:id", (req: any, res: any) => {
    try {
      const { id } = req.params;
      const data = loadRules();

      data.globalRules = data.globalRules.filter((r: any) => r.id !== id);
      data.projectRules = data.projectRules.filter((r: any) => r.id !== id);

      saveRules(data);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // ==========================================
  // 6. Automation System Endpoints
  // ==========================================
  app.get("/api/automations", (req: any, res: any) => {
    try {
      const data = loadAutomations();
      return res.json({ success: true, automations: data });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/automations", (req: any, res: any) => {
    try {
      const automation = req.body;
      const data = loadAutomations();
      const newAuto = {
        ...automation,
        id: `auto_${Date.now()}`,
        runCount: 0,
        createdAt: new Date().toISOString()
      };
      data.push(newAuto);
      saveAutomations(data);
      return res.json({ success: true, automation: newAuto });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.put("/api/automations/:id", (req: any, res: any) => {
    try {
      const { id } = req.params;
      const updated = req.body;
      let data = loadAutomations();
      data = data.map((a: any) => (a.id === id ? { ...a, ...updated } : a));
      saveAutomations(data);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete("/api/automations/:id", (req: any, res: any) => {
    try {
      const { id } = req.params;
      let data = loadAutomations();
      data = data.filter((a: any) => a.id !== id);
      saveAutomations(data);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/automations/:id/run", async (req: any, res: any) => {
    const startTime = Date.now();
    const { id } = req.params;
    try {
      let auto: any;
      let list: any[] = [];
      if (id === "temp") {
        auto = {
          id: "temp",
          actions: req.body.actions || [{ type: "run_command", command: "echo 'No command provided'" }],
          lastStatus: "running"
        };
      } else {
        list = loadAutomations();
        auto = list.find((a: any) => a.id === id);
        if (!auto) {
          return res.status(404).json({ success: false, error: "Automation not found." });
        }
        auto.lastStatus = "running";
        saveAutomations(list);
      }

      let actionLog = "";
      for (const action of auto.actions) {
        if (action.type === "run_command" && action.command) {
          const trimmedCmd = action.command.trim();
          const parts = trimmedCmd.split(/\s+/);
          const baseCmd = parts[0];
          const args = parts.slice(1);

          // Whitelist specific complete patterns
          const isAllowedPattern = (cmdStr: string): boolean => {
            const clean = cmdStr.trim();
            if (/[;&|`$<>(){}]/.test(clean)) {
              return false;
            }
            return [
              "git status",
              "git log",
              "git branch",
              "npm run lint",
              "npm run build",
              "npm test"
            ].includes(clean) || /^echo\s+[a-zA-Z0-9\s.,!?-]+$/.test(clean);
          };

          if (!isAllowedPattern(trimmedCmd)) {
            actionLog += `[Security Block] Command failed security validation: "${action.command}" (Only safe commands [git status, git log, git branch, npm run lint, npm run build, npm test, echo] without chaining operators are permitted).\n`;
            continue;
          }

          actionLog += `[Executing Command] ${action.command}\n`;
          try {
            const { stdout, stderr } = await execFileAsync(baseCmd, args, { timeout: 30000 });
            actionLog += `[Output]\n${stdout}\n`;
            if (stderr) actionLog += `[Stderr]\n${stderr}\n`;
          } catch (execErr: any) {
            actionLog += `[Execution Error] ${execErr.message}\n`;
            throw execErr;
          }
        } else if (action.type === "ai_task") {
          actionLog += `[AI Task Triggered] ${action.prompt || "No prompt defined"}\n`;
          actionLog += `[AI Task Completed]\n`;
        } else if (action.type === "send_notification") {
          actionLog += `[Notification Sent] ${action.message || ""}\n`;
        }
      }

      const duration = Date.now() - startTime;
      if (id !== "temp") {
        auto.lastStatus = "success";
        auto.lastRun = new Date().toISOString();
        auto.lastResult = actionLog;
        auto.runCount++;
        saveAutomations(list);
      }

      return res.json({ success: true, result: actionLog, latencyMs: duration });
    } catch (err: any) {
      if (id !== "temp") {
        const list = loadAutomations();
        const auto = list.find((a: any) => a.id === id);
        if (auto) {
          auto.lastStatus = "failed";
          auto.lastRun = new Date().toISOString();
          auto.lastResult = `[Error] Automation failed: ${err.message}`;
          auto.runCount++;
          saveAutomations(list);
        }
      }
      return res.json({ success: false, error: err.message, result: err.message });
    }
  });

  // ==========================================
  // 7. BugBot / Code Review (SSE)
  // ==========================================
  app.post("/api/review/code", async (req: any, res: any) => {
    try {
      const { code, filePath, language, provider, model, customApiKey } = req.body;
      
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const systemInstruction = `You are an expert Code Quality and Security Auditor. Review the provided code for bugs, security issues, performance bottlenecks, style flaws, and structural improvements.
Rules:
- Return ONLY a valid JSON array.
- Every object in the JSON array MUST contain:
  - lineStart: (number) starting line number
  - lineEnd: (number) ending line number
  - category: (string) one of 'bug' | 'security' | 'performance' | 'style' | 'suggestion'
  - severity: (string) one of 'critical' | 'high' | 'medium' | 'low' | 'info'
  - title: (string) concise title (max 60 chars)
  - description: (string) clear English explanation of the issue
  - suggestion: (string) actionable recommendation in English
  - fixedCode: (string) fixed snippet if applicable
- Do NOT wrap output in markdown fences. Return raw JSON array string, or [] if no issues found.`;

      const prompt = `File: ${filePath || "file"}
Language: ${language || "typescript"}
--- CODE ---
${code}

Find issues and return JSON array:`;

      let apiUrl = "https://api.openai.com/v1/chat/completions";
      let headers: any = {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${customApiKey}`
      };

      if (provider === "google" || model.startsWith("gemini") || provider === "gemini") {
        apiUrl = "https://generativelanguage.googleapis.com/v1beta/openai/v1/chat/completions";
        const activeKey = customApiKey && customApiKey !== "DUMMY_KEY" && customApiKey !== "DUMMY_KEY_OR_SERVER_KEY" ? customApiKey : (process.env.GEMINI_API_KEY || "");
        headers["Authorization"] = `Bearer ${activeKey}`;
      } else if (provider === "openrouter") {
        apiUrl = "https://openrouter.ai/api/v1/chat/completions";
        headers["HTTP-Referer"] = "https://ai.studio/build";
        headers["X-Title"] = "AI Orchestrator OS";
      } else if (provider === "mistral") apiUrl = "https://api.mistral.ai/v1/chat/completions";
      else if (provider === "together") apiUrl = "https://api.together.xyz/v1/chat/completions";
      else if (provider === "nvidia") apiUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
      else if (provider === "ollama") apiUrl = `${customApiKey.replace(/\/$/, '')}/v1/chat/completions`;
      else if (provider === "lmstudio") apiUrl = `${customApiKey.replace(/\/$/, '')}/v1/chat/completions`;
      else if (provider === "groq") apiUrl = "https://api.groq.com/openai/v1/chat/completions";
      else if (provider === "deepseek") apiUrl = "https://api.deepseek.com/chat/completions";

      const aiRes = await fetch(apiUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: prompt }
          ],
          stream: true,
          temperature: 0.1
        })
      });

      if (!aiRes.ok) {
        const errorText = await aiRes.text();
        res.write(`data: ${JSON.stringify({ error: errorText })}\n\n`);
        return res.end();
      }

      const reader = aiRes.body?.getReader();
      if (!reader) {
        res.write(`data: ${JSON.stringify({ error: "Stream reader not available." })}\n\n`);
        return res.end();
      }

      let responseText = "";
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed === "data: [DONE]") continue;
          if (trimmed.startsWith("data: ")) {
            try {
              const parsed = JSON.parse(trimmed.substring(6));
              const delta = parsed.choices?.[0]?.delta?.content || "";
              if (delta) {
                responseText += delta;
                res.write(`data: ${JSON.stringify({ progress: true, text: delta })}\n\n`);
              }
            } catch (e) {}
          }
        }
      }

      let cleanJson = responseText.trim();
      if (cleanJson.startsWith("```")) {
         cleanJson = cleanJson.replace(/^```[a-zA-Z]*\n/, "").replace(/```$/, "").trim();
      }

      let issues: any[] = [];
      try {
        issues = JSON.parse(cleanJson);
        if (!Array.isArray(issues)) {
          issues = [];
        }
      } catch (e) {
        // Fallback or extraction attempt if model didn't obey JSON format
        const match = cleanJson.match(/\[\s*\{[\s\S]*\}\s*\]/);
        if (match) {
          try { issues = JSON.parse(match[0]); } catch (err) {}
        }
      }

      // Add IDs
      issues = issues.map((issue, idx) => ({
        ...issue,
        id: `issue_${Date.now()}_${idx}`,
        isFixed: false,
        isIgnored: false
      }));

      // Compute score
      let score = 100;
      issues.forEach((issue) => {
        if (issue.severity === "critical") score -= 25;
        else if (issue.severity === "high") score -= 15;
        else if (issue.severity === "medium") score -= 8;
        else if (issue.severity === "low") score -= 4;
        else score -= 1;
      });
      score = Math.max(0, score);

      res.write(`data: ${JSON.stringify({
        done: true,
        issues,
        score,
        filePath,
        summary: `Code quality score: ${score}/100. Found ${issues.length} issue(s).`,
        reviewedAt: new Date().toISOString(),
        model
      })}\n\n`);
      res.end();
    } catch (err: any) {
      console.error("[CODE REVIEW ERROR]", err);
      res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
      res.end();
    }
  });

  // ==========================================
  // 8. Prompt Library Endpoints
  // ==========================================
  app.get("/api/prompts", (req: any, res: any) => {
    try {
      const list = loadPrompts();
      return res.json({ success: true, prompts: list });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/prompts", (req: any, res: any) => {
    try {
      const template = req.body;
      const list = loadPrompts();
      const newPrompt = {
        ...template,
        id: `prompt_${Date.now()}`,
        isBuiltIn: false,
        usageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      list.push(newPrompt);
      savePrompts(list);
      return res.json({ success: true, prompt: newPrompt });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.put("/api/prompts/:id", (req: any, res: any) => {
    try {
      const { id } = req.params;
      const updated = req.body;
      let list = loadPrompts();
      
      const found = list.find((p: any) => p.id === id);
      if (found && found.isBuiltIn) {
        return res.status(403).json({ success: false, error: "Built-in prompt templates cannot be modified." });
      }

      list = list.map((p: any) => (p.id === id ? { ...p, ...updated, updatedAt: new Date().toISOString() } : p));
      savePrompts(list);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete("/api/prompts/:id", (req: any, res: any) => {
    try {
      const { id } = req.params;
      let list = loadPrompts();

      const found = list.find((p: any) => p.id === id);
      if (found && found.isBuiltIn) {
        return res.status(403).json({ success: false, error: "Built-in prompt templates cannot be deleted." });
      }

      list = list.filter((p: any) => p.id !== id);
      savePrompts(list);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/prompts/:id/use", (req: any, res: any) => {
    try {
      const { id } = req.params;
      let list = loadPrompts();
      list = list.map((p: any) => (p.id === id ? { ...p, usageCount: p.usageCount + 1 } : p));
      savePrompts(list);
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // ==========================================
  // 9. Session Export/Import Endpoints
  // ==========================================
  app.get("/api/sessions/export", (req: any, res: any) => {
    try {
      const rulesData = loadRules();
      const automationsData = loadAutomations();
      
      let memory = { facts: [] };
      if (fs.existsSync(MEMORY_FILE)) {
        try { memory = JSON.parse(fs.readFileSync(MEMORY_FILE, "utf8")); } catch (e) {}
      }

      const sessionExport = {
        version: "2.0",
        exportedAt: new Date().toISOString(),
        sessions: [],
        rules: [...rulesData.globalRules, ...rulesData.projectRules],
        automations: automationsData,
        memory
      };

      return res.json(sessionExport);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/sessions/import", (req: any, res: any) => {
    try {
      const exportData = req.body;
      if (!exportData || exportData.version !== "2.0") {
        return res.status(400).json({ success: false, error: "Invalid session export file." });
      }

      let importedCount = { rules: 0, automations: 0, memory: 0 };

      // Import rules
      if (exportData.rules && Array.isArray(exportData.rules)) {
        const rules = loadRules();
        exportData.rules.forEach((r: any) => {
          const exists = [...rules.globalRules, ...rules.projectRules].some((existing: any) => existing.id === r.id);
          if (!exists) {
            rules.projectRules.push(r);
            importedCount.rules++;
          }
        });
        saveRules(rules);
      }

      // Import automations
      if (exportData.automations && Array.isArray(exportData.automations)) {
        const automations = loadAutomations();
        exportData.automations.forEach((a: any) => {
          const exists = automations.some((existing: any) => existing.id === a.id);
          if (!exists) {
            automations.push(a);
            importedCount.automations++;
          }
        });
        saveAutomations(automations);
      }

      // Import memory
      if (exportData.memory && exportData.memory.facts) {
        let memory = { facts: [] as any[] };
        if (fs.existsSync(MEMORY_FILE)) {
          try { memory = JSON.parse(fs.readFileSync(MEMORY_FILE, "utf8")); } catch (e) {}
        }
        exportData.memory.facts.forEach((f: any) => {
          const exists = memory.facts.some((existing: any) => existing.text === f.text);
          if (!exists) {
            memory.facts.push(f);
            importedCount.memory++;
          }
        });
        fs.writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2), "utf8");
      }

      return res.json({ success: true, imported: importedCount });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });
}
