export type EcosystemCategory =
  | "9Router & OmniRoute"
  | "Free-Tier Aggregators"
  | "CLI & OAuth Proxies"
  | "General AI Gateways";

export interface EcosystemGatewayItem {
  id: string;
  name: string;
  repo: string;
  category: EcosystemCategory;
  language: string;
  bestFor: string;
  standoutFeature: string;
  defaultPort?: number;
  defaultBaseUrl: string;
  providerSlug: string;
  supportsCompression?: boolean;
  supportsMitm?: boolean;
  supportsOAuthPool?: boolean;
  sampleModels: string[];
  quickLaunchCmd: string;
}

export const ECOSYSTEM_GATEWAYS: EcosystemGatewayItem[] = [
  // 1. Direct 9Router & OmniRoute Ecosystem
  {
    id: "omniroute",
    name: "OmniRoute",
    repo: "cheaper-inference/OmniRoute",
    category: "9Router & OmniRoute",
    language: "TypeScript / Next.js",
    bestFor: "Maximum free provider coverage & coding agents",
    standoutFeature: "375–423 providers (150+ free), 4-tier auto-fallback, stacked RTK + Caveman (15–95% token savings), 110 MCP tools, A2A",
    defaultPort: 20128,
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    providerSlug: "omniroute",
    supportsCompression: true,
    supportsMitm: true,
    sampleModels: ["openrouter/free", "deepseek/deepseek-r1:free", "qwen/qwen-2.5-coder-32b-instruct:free"],
    quickLaunchCmd: "npx omniroute@latest --port 20128"
  },
  {
    id: "9router",
    name: "9Router",
    repo: "decolua/9router",
    category: "9Router & OmniRoute",
    language: "JavaScript / Node.js",
    bestFor: "All-in-one coding + media + MITM bridge",
    standoutFeature: "16+ coding tools to 60+ providers across 9 service kinds (Chat, Image, Video, Vision, TTS, STT, Embeddings, Search, Fetch), Cloud Tunnel, Proxy Pools",
    defaultPort: 20128,
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    providerSlug: "9router",
    supportsCompression: true,
    supportsMitm: true,
    sampleModels: ["if/qwen3-coder-plus", "gc/gemini-2.5-pro", "cc/claude-sonnet-4"],
    quickLaunchCmd: "npx 9router --port 20128"
  },
  {
    id: "9routerx",
    name: "9RouterX",
    repo: "9routerx/9routerx",
    category: "9Router & OmniRoute",
    language: "Go (Single Binary)",
    bestFor: "Low-RAM, ultra-fast local routing",
    standoutFeature: "Single-binary Go rewrite with 20–40% token compression, semantic cache, 394 providers & 248 free models (24 keyless)",
    defaultPort: 20128,
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    providerSlug: "9routerx",
    supportsCompression: true,
    sampleModels: ["auto/free", "deepseek-r1", "llama-3.3-70b"],
    quickLaunchCmd: "./9routerx serve --port 20128"
  },
  {
    id: "vansrouter",
    name: "VansRouter",
    repo: "Vanszs/VansRouter",
    category: "9Router & OmniRoute",
    language: "TypeScript (MIT Fork)",
    bestFor: "Hardened routing with LoopGuard & ACL keys",
    standoutFeature: "150+ providers, RTK compression, Caveman/Ponytail modes, LoopGuard, circuit breakers, proxy pools, scoped ACL keys",
    defaultPort: 20128,
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    providerSlug: "vansrouter",
    supportsCompression: true,
    supportsMitm: true,
    sampleModels: ["combo/coding-cascade", "openrouter/free"],
    quickLaunchCmd: "npx vansrouter --port 20128"
  },

  // 2. Free-Tier Aggregators & Multi-Provider Routers
  {
    id: "freellmapi",
    name: "FreeLLMAPI",
    repo: "tashfeenahmed/freellmapi",
    category: "Free-Tier Aggregators",
    language: "TypeScript / Node.js",
    bestFor: "Pure free-tier key pooling",
    standoutFeature: "87 free providers & 1,313 free endpoints (~10.1B free tokens/mo) across chat, embedding, image & audio with encrypted key storage",
    defaultPort: 3456,
    defaultBaseUrl: "http://127.0.0.1:3456/v1",
    providerSlug: "freellmapi",
    sampleModels: ["auto/best-free", "groq/llama-3.3-70b-versatile", "nvidia/llama-3.1-405b"],
    quickLaunchCmd: "npx freellmapi start --port 3456"
  },
  {
    id: "free-llm-router",
    name: "Free-LLM Router",
    repo: "nejib1/Free-LLM",
    category: "Free-Tier Aggregators",
    language: "TypeScript / Python",
    bestFor: "Daily-verified free provider directory + failover",
    standoutFeature: "77+ free LLM API providers and 450+ free models paired with an OpenAI/Anthropic-compatible auto-failover router",
    defaultPort: 8787,
    defaultBaseUrl: "http://127.0.0.1:8787/v1",
    providerSlug: "free-llm",
    sampleModels: ["free-llm/auto", "cerebras/llama-3.3-70b"],
    quickLaunchCmd: "npm run start -- --port 8787"
  },
  {
    id: "free-llm-gateway",
    name: "free-llm-gateway",
    repo: "malda231125/free-llm-gateway",
    category: "Free-Tier Aggregators",
    language: "NestJS / TypeScript",
    bestFor: "Prompt-aware free-tier routing",
    standoutFeature: "Inspects each prompt & routes to best free tier across Gemini, Groq, Cerebras, NVIDIA NIM, Mistral, OpenRouter & GitHub Models",
    defaultPort: 3001,
    defaultBaseUrl: "http://127.0.0.1:3001/v1",
    providerSlug: "free-llm-gateway",
    sampleModels: ["smart/coding", "smart/reasoning", "smart/fast"],
    quickLaunchCmd: "docker compose up -d"
  },
  {
    id: "freelane",
    name: "Freelane",
    repo: "freelane-dev/freelane",
    category: "Free-Tier Aggregators",
    language: "TypeScript",
    bestFor: "Zero-friction OpenCode & terminal chat",
    standoutFeature: "Bundled top free models behind one OpenAI-compatible endpoint with one-command setup for OpenCode and terminal workflows",
    defaultPort: 4141,
    defaultBaseUrl: "http://127.0.0.1:4141/v1",
    providerSlug: "freelane",
    sampleModels: ["freelane/auto", "qwen2.5-coder-32b"],
    quickLaunchCmd: "npx freelane"
  },
  {
    id: "openrouter-free",
    name: "OpenRouter Auto",
    repo: "OpenRouter (Hosted Cloud)",
    category: "Free-Tier Aggregators",
    language: "Cloud Hosted API",
    bestFor: "Zero-install cloud free router",
    standoutFeature: "Hosted openrouter/free auto-router across 25+ free models (50 req/day free, or 1,000 req/day with one-time $10 deposit)",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    providerSlug: "openrouter",
    sampleModels: ["openrouter/free", "deepseek/deepseek-r1:free", "meta-llama/llama-3.3-70b-instruct:free"],
    quickLaunchCmd: "curl https://openrouter.ai/api/v1/models"
  },

  // 3. CLI Subscription & OAuth Account Proxies
  {
    id: "cliproxyapi",
    name: "CLIProxyAPI",
    repo: "router-for-me/CLIProxyAPI",
    category: "CLI & OAuth Proxies",
    language: "Go + Tauri GUI",
    bestFor: "Turning CLI logins into HTTP APIs",
    standoutFeature: "Wraps Antigravity, ChatGPT Codex, Claude Code, Grok, Kimi & Devin into OpenAI/Gemini/Claude endpoints with multi-account round-robin",
    defaultPort: 8317,
    defaultBaseUrl: "http://127.0.0.1:8317/v1",
    providerSlug: "cliproxyapi",
    supportsOAuthPool: true,
    sampleModels: ["claude-sonnet-4", "gpt-5-codex", "gemini-2.5-pro"],
    quickLaunchCmd: "cliproxyapi --port 8317"
  },
  {
    id: "aiclient2api",
    name: "AIClient2API",
    repo: "justlovemaki/AIClient2API",
    category: "CLI & OAuth Proxies",
    language: "Node.js / TypeScript",
    bestFor: "Self-hosted multi-protocol OAuth conversion",
    standoutFeature: "Converts Antigravity, Codex, Grok, Kiro, OpenAI & Claude OAuth sessions into unified HTTP API endpoints",
    defaultPort: 3000,
    defaultBaseUrl: "http://127.0.0.1:3002/v1",
    providerSlug: "aiclient2api",
    supportsOAuthPool: true,
    sampleModels: ["claude-3-7-sonnet", "kiro-sonnet", "codex-mini"],
    quickLaunchCmd: "node dist/server.js --port 3002"
  },
  {
    id: "magpie",
    name: "Magpie",
    repo: "yetone/magpie",
    category: "CLI & OAuth Proxies",
    language: "Go",
    bestFor: "Pooling paid coding subscriptions",
    standoutFeature: "Pools Claude, ChatGPT, Copilot, GLM Coding Plan & Kimi Code subscriptions and exposes them to any coding agent",
    defaultPort: 8080,
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    providerSlug: "magpie",
    supportsOAuthPool: true,
    sampleModels: ["claude-sonnet-4", "copilot-gpt-4o", "glm-4.5"],
    quickLaunchCmd: "magpie serve --listen :8080"
  },

  // 4. General Open-Source AI Gateways & Smart Routers
  {
    id: "litellm",
    name: "LiteLLM Proxy",
    repo: "BerriAI/litellm",
    category: "General AI Gateways",
    language: "Python + Rust",
    bestFor: "Production apps & team spend budgets",
    standoutFeature: "100+ LLM APIs, virtual keys, spend budgets, Redis semantic caching & latency/fallback routing",
    defaultPort: 4000,
    defaultBaseUrl: "http://127.0.0.1:4000/v1",
    providerSlug: "litellm",
    sampleModels: ["gpt-4o", "claude-3-5-sonnet", "deepseek-chat"],
    quickLaunchCmd: "litellm --port 4000 --config config.yaml"
  },
  {
    id: "gomodel",
    name: "GoModel",
    repo: "ENTERPILOT/GoModel",
    category: "General AI Gateways",
    language: "Go",
    bestFor: "High-speed dual OpenAI/Anthropic control plane",
    standoutFeature: "Lightweight high-speed Go gateway serving unified OpenAI and Anthropic-compatible APIs",
    defaultPort: 8088,
    defaultBaseUrl: "http://127.0.0.1:8088/v1",
    providerSlug: "gomodel",
    sampleModels: ["openai/gpt-4o", "anthropic/claude-3-7-sonnet"],
    quickLaunchCmd: "gomodel --port 8088"
  },
  {
    id: "routellm",
    name: "RouteLLM",
    repo: "lm-sys/RouteLLM",
    category: "General AI Gateways",
    language: "Python (LMSYS)",
    bestFor: "Prompt complexity cost/quality routing",
    standoutFeature: "Dynamically scores prompt complexity to route easy queries to free/cheap models and hard queries to frontier models",
    defaultPort: 6060,
    defaultBaseUrl: "http://127.0.0.1:6060/v1",
    providerSlug: "routellm",
    sampleModels: ["router-mf-0.11593"],
    quickLaunchCmd: "python -m routellm.openai_server --routers mf --port 6060"
  },
  {
    id: "clawrouter",
    name: "ClawRouter",
    repo: "BlockRunAI/ClawRouter",
    category: "General AI Gateways",
    language: "TypeScript",
    bestFor: "Sub-millisecond agent-native routing",
    standoutFeature: "Agent-native TypeScript LLM router with sub-millisecond local routing overhead",
    defaultPort: 8402,
    defaultBaseUrl: "http://127.0.0.1:8402/v1",
    providerSlug: "clawrouter",
    sampleModels: ["claw/auto", "claw/coding"],
    quickLaunchCmd: "npx clawrouter start"
  },
  {
    id: "orcarouter-lite",
    name: "OrcaRouter-Lite",
    repo: "Continuum-AI-Corp/OrcaRouter-Lite",
    category: "General AI Gateways",
    language: "TypeScript / Node.js",
    bestFor: "Self-hosted BYOK failover safety net",
    standoutFeature: "Self-hosted BYOK OpenAI-compatible router with built-in multi-provider failover safety nets",
    defaultPort: 3100,
    defaultBaseUrl: "http://127.0.0.1:3100/v1",
    providerSlug: "orcarouter",
    sampleModels: ["orca/auto"],
    quickLaunchCmd: "npx orcarouter-lite"
  },
  {
    id: "bifrost-kong",
    name: "Bifrost / Kong AI Gateway",
    repo: "maximhq/bifrost & Kong/kong",
    category: "General AI Gateways",
    language: "Go / Lua / Nginx",
    bestFor: "High-throughput enterprise & MCP routing",
    standoutFeature: "Enterprise AI gateway supporting MCP tool routing, semantic caching, guardrails & multi-provider load balancing",
    defaultPort: 8080,
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    providerSlug: "bifrost",
    sampleModels: ["openai/gpt-4o", "anthropic/claude-sonnet-4"],
    quickLaunchCmd: "docker run -p 8080:8080 maximhq/bifrost"
  }
];
