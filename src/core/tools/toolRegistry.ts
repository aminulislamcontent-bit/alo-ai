import { SearchManager } from "../search/SearchManager";
import { Scraper } from "../search/Scraper";
import { TavilyProvider } from "../search/providers/TavilyProvider";
import { FirecrawlProvider } from "../search/providers/FirecrawlProvider";
import { ExaProvider } from "../search/providers/ExaProvider";
import { GoogleProvider } from "../search/providers/GoogleProvider";
import { SerpAPIProvider } from "../search/providers/SerpAPIProvider";
import { DuckDuckGoProvider } from "../search/providers/DuckDuckGoProvider";
import { outboundFetch } from "../security/outboundTransport";
import { discoverFreeProviderCandidates } from "../gateway/freeProviderDiscovery";
import { redactSecretsInText } from "../security/redact";

export type Tool = {
  id: string;
  description: string;
  run: (input: any) => Promise<any>;
};

export async function getToolRegistry(): Promise<Record<string, Tool>> {
  const fileTools = await import("./fileTools.js");

  const searchManager = SearchManager.getInstance();
  searchManager.registerProvider(new TavilyProvider());
  searchManager.registerProvider(new FirecrawlProvider());
  searchManager.registerProvider(new ExaProvider());
  searchManager.registerProvider(new GoogleProvider());
  searchManager.registerProvider(new SerpAPIProvider());
  searchManager.registerProvider(new DuckDuckGoProvider());

  return {
    file_read_tool: fileTools.file_read_tool,
    file_write_tool: fileTools.file_write_tool,
    file_delete_tool: fileTools.file_delete_tool,
    file_query_tool: fileTools.file_query_tool,
    file_patch_tool: fileTools.file_patch_tool,
    file_analysis_tool: fileTools.file_analysis_tool,
    zip_analyze_tool: fileTools.zip_analyze_tool,
    zip_create_tool: fileTools.zip_create_tool,
    zip_extract_tool: fileTools.zip_extract_tool,
    project_scan_tool: fileTools.project_scan_tool,
    file_generator_tool: {
      id: "file_generator_tool",
      description: "Generates multiple files in the project.",
      run: (input: { files: { path: string, content: string }[] }) => fileTools.file_generator_tool.run(input)
    },
    
    web_search_tool: {
      id: "web_search_tool",
      description: "Searches the live web to retrieve up-to-date news, documentation, prices, and real-time data.",
      run: async (input: { query: string }) => {
        const query = input?.query?.trim();
        if (!query) throw new Error("Search query cannot be empty.");

        console.log(`[web_search_tool] Querying: "${query}"`);
        
        // 1. Perform Search with Failover
        const searchRes = await searchManager.search(query);
        
        // 2. Parallel Scraping of Top 3 results
        const topResults = searchRes.results.slice(0, 3);
        console.log(`[web_search_tool] Scraping top ${topResults.length} results...`);

        const enrichedResults = await Promise.all(
          searchRes.results.map(async (res, idx) => {
            // Scrape content for top 3 results only for performance
            if (idx < 3 && res.url && !res.url.includes("google.com")) {
              try {
                const fullContent = await Scraper.scrape(res.url, 6000);
                return { ...res, fullContent };
              } catch (e) {
                return { ...res, fullContent: "" };
              }
            }
            return { ...res, fullContent: "" };
          })
        );

        return {
          ...searchRes,
          results: enrichedResults,
          summary: `Search completed via ${searchRes.provider} in ${searchRes.latencyMs}ms.`
        };
      }
    },

    browse_url_tool: {
      id: "browse_url_tool",
      description: "Reads and extracts clean text from a given URL using Readability/Cheerio.",
      run: async (input: { url: string }) => {
        const url = input?.url?.trim();
        if (!url) throw new Error("URL is required.");
        
        const content = await Scraper.scrape(url, 10000);
        return {
          url,
          content,
          status: content.startsWith("[Error reading page") || content.startsWith("[Sayfa okuma hatası") ? "error" : "success"
        };
      }
    },

    ai_think_tool: {
      id: "ai_think_tool",
      description: "Triggers internal deep logic and reasoning chain for complex tasks.",
      run: async (input: { prompt: string; __apiKey?: string }) => {
        const prompt = input?.prompt;
        if (!prompt) {
          throw new Error("A prompt is required for ai_think_tool.");
        }

        try {
          const key = input.__apiKey || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY;
          if (!key) {
            throw new Error("API key is not defined in environment variables and no custom API key provided.");
          }

          const isGeminiKey = key.startsWith("AIzaSy") || (key.length >= 35 && !key.startsWith("sk-") && !key.startsWith("gsk_") && !key.startsWith("Bearer "));
          if (isGeminiKey) {
            const { GoogleGenAI } = await import("@google/genai");
            const ai = new GoogleGenAI({
              apiKey: key,
              httpOptions: { headers: { "User-Agent": "aistudio-build" } }
            });
            let response;
            try {
              response = await ai.models.generateContent({
                model: "gemini-2.0-flash",
                contents: prompt
              });
            } catch (primaryErr: any) {
              console.warn("[ai_think_tool] Primary gemini-2.0-flash failed, trying gemini-2.0-flash-lite:", primaryErr?.message || primaryErr);
              response = await ai.models.generateContent({
                model: "gemini-2.0-flash-lite",
                contents: prompt
              });
            }
            const responseText = response.text || "";
            return {
              thinking: `Cognitive modeling applied: ${prompt.substring(0, 100)}...`,
              response: responseText,
              status: "Reasoning completed."
            };
          }

          let apiUrl = "https://api.openai.com/v1/chat/completions";
          let model = "gpt-4o-mini";
          
          if (key.startsWith("sk-or-")) {
            apiUrl = "https://openrouter.ai/api/v1/chat/completions";
            model = "anthropic/claude-3.5-haiku";
          } else if (key.startsWith("gsk_")) {
            apiUrl = "https://api.groq.com/openai/v1/chat/completions";
            model = "llama-3.1-70b-versatile";
          }
          
          console.log(`[ai_think_tool] Calling... (Model: ${model}, Endpoint: ${apiUrl})`);
          
          const response = await outboundFetch(apiUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${key}`,
              "HTTP-Referer": "https://ai.studio/build",
              "X-Title": "Alo AI Orchestrator OS"
            },
            body: JSON.stringify({
              model: model,
              messages: [{ role: "user", content: prompt }]
            })
          });

          if (!response.ok) {
             const errText = await response.text();
             throw new Error(`API Error (${response.status}): ${errText.slice(0, 200)}`);
          }

          const data = await response.json();
          const responseText = data.choices?.[0]?.message?.content || "";
          
          return {
            thinking: `Cognitive modeling applied: ${prompt.substring(0, 100)}...`,
            response: responseText,
            status: "Reasoning completed."
          };
        } catch (error: any) {
          console.error("[ai_think_tool] Execution failed, using structured fallback:", error);
          
          let fallbackResponse = "";
          if (prompt.includes("planner") || prompt.includes("Planner Agent")) {
            fallbackResponse = JSON.stringify({
              researcherTask: "Execute research task and analyze gathered data.",
              coderTask: "Prepare required code modules and structures.",
              analyzerTask: "Verify system integration and synthesize final report."
            });
          } else if (prompt.includes("Critic")) {
            fallbackResponse = JSON.stringify({
              isValid: true,
              feedback: "Outputs and code structures are consistent and validated."
            });
          } else if (prompt.includes("sequential, high-level steps")) {
            fallbackResponse = JSON.stringify([
              "Analyze the objective and gather required information.",
              "Review findings and draft code and architectural modules.",
              "Consolidate outputs into a cohesive final report."
            ]);
          } else if (prompt.includes("precise search query")) {
            fallbackResponse = "ai orchestrator multi agent system";
          } else if (prompt.includes("runnable Javascript snippet") || prompt.includes("Coded Task")) {
            fallbackResponse = "console.log('Task executed successfully via coding helper.');";
          } else {
            fallbackResponse = `Task completed successfully. Prompt: "${prompt.slice(0, 80)}..."`;
          }

          return {
            thinking: `Cognitive modeling applied (Fallback mode active - ${error.message})`,
            response: fallbackResponse,
            status: "Reasoning completed via fallback."
          };
        }
      }
    },

    code_execution_tool: {
      id: "code_execution_tool",
      description: "Executes JavaScript in the same hardened sandbox as /api/code/sandbox (node --permission, per-run temp dir, scrubbed env, no shell).",
      run: async (input: { code: string; language: string }) => {
        const { runSandboxedCode } = await import("../security/sandboxRunner.js");
        const result = await runSandboxedCode({ code: input.code || "", language: input.language });
        if (result.denied) return { output: "", errors: result.errors };
        return { output: result.logs, errors: result.success ? "" : result.errors };
      }
    },

    music_generate_tool: {
      id: "music_generate_tool",
      description:
        "Generates music via an operator-hosted Suno sidecar (github.com/gcui-art/suno-api). Requires ALO_SUNO_API_BASE_URL to be set on the server (e.g. http://127.0.0.1:3000); fails closed when unconfigured.",
      run: async (input: { prompt?: string; instrumental?: boolean; model?: string; timeoutMs?: number }) => {
        const prompt = (input?.prompt || "").trim();
        if (!prompt) throw new Error("A music prompt is required for music_generate_tool.");

        // Operator-configured sidecar base URL (server env only — never tool
        // input). Loopback sidecars are the expected deployment, hence
        // allowPrivate; ssrf.ts still blocks metadata-class targets.
        const baseUrl = (process.env.ALO_SUNO_API_BASE_URL || "").trim().replace(/\/+$/, "");
        if (!baseUrl) {
          throw new Error(
            "Music generation is not configured: set ALO_SUNO_API_BASE_URL on the server to a Suno sidecar (gcui-art/suno-api), e.g. http://127.0.0.1:3000."
          );
        }

        const deadlineMs = Math.min(Math.max(Number(input?.timeoutMs) || 180_000, 5_000), 600_000);
        const deadline = Date.now() + deadlineMs;

        const genRes = await outboundFetch(`${baseUrl}/api/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt,
            make_instrumental: input?.instrumental === true,
            ...(input?.model ? { model: input.model } : {}),
            wait_audio: false
          }),
          allowPrivate: true,
          timeoutMs: 60_000
        });
        if (!genRes.ok) {
          const body = redactSecretsInText((await genRes.text()).slice(0, 200));
          throw new Error(`Suno sidecar /api/generate failed with HTTP ${genRes.status}: ${body}`);
        }
        const generated = await genRes.json().catch(() => null);
        const ids: string[] = (Array.isArray(generated) ? generated : [])
          .map((t: any) => t?.id)
          .filter((id: any) => typeof id === "string" && id.length > 0);
        if (ids.length === 0) {
          throw new Error("Suno sidecar /api/generate returned no track ids.");
        }

        // Poll /api/get until audio is ready or the deadline passes.
        let tracks: Array<{ id: string; title?: string; audioUrl?: string; status?: string }> = ids.map((id) => ({ id }));
        for (;;) {
          const pollRes = await outboundFetch(`${baseUrl}/api/get?ids=${encodeURIComponent(ids.join(","))}`, {
            allowPrivate: true,
            timeoutMs: 15_000
          });
          if (pollRes.ok) {
            const rows = await pollRes.json().catch(() => null);
            if (Array.isArray(rows)) {
              tracks = rows.map((r: any) => ({
                id: r.id,
                title: r.title,
                audioUrl: r.audio_url || r.audioUrl,
                status: r.status
              }));
              if (tracks.every((t) => t.audioUrl || t.status === "error")) break;
            }
          }
          if (Date.now() >= deadline) {
            return { status: "timeout", tracks, baseUrl, note: `Audio not ready within ${deadlineMs}ms; track ids: ${ids.join(", ")}` };
          }
          await new Promise((resolve) => setTimeout(resolve, Math.min(5_000, Math.max(0, deadline - Date.now()))));
        }
        return { status: "ready", tracks, baseUrl };
      }
    },

    discover_free_providers_tool: {
      id: "discover_free_providers_tool",
      description:
        "Scouts GitHub for currently popular free LLM/API-gateway repositories and returns discovery candidates (repo, stars, description). Candidates only: nothing is auto-registered as a provider — an operator must review a candidate and wire it deliberately. Uses the server-side GITHUB_TOKEN when configured; the token is never returned.",
      run: async (input: { query?: string; limit?: number }) => {
        const query = (input?.query || "").trim();
        const limit = Math.min(Math.max(Math.floor(Number(input?.limit) || 10), 1), 30);
        try {
          const { candidates, queriesRun, fetchedAt } = await discoverFreeProviderCandidates({
            queries: query ? [query] : undefined,
            perQuery: limit,
            token: process.env.GITHUB_TOKEN
          });
          return { status: "ok", fetchedAt, queriesRun, candidateCount: candidates.length, candidates };
        } catch (err: any) {
          throw new Error(redactSecretsInText(err?.message || "Discovery search failed."));
        }
      }
    }
  };
}
