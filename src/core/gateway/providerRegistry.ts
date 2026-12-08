import fs from "fs";
import path from "path";
import { ProviderRegistryEntry } from "../../types";

const TMP_DIR = path.join(process.cwd(), "tmp");
const REGISTRY_PLUGINS_PATH = path.join(TMP_DIR, "alo_provider_registry.json");

interface RegistryOverrideFile {
  disabledIds: string[];
  customProviders: ProviderRegistryEntry[];
}

export const BUILTIN_PROVIDER_REGISTRY: ProviderRegistryEntry[] = [
  {
    id: "google",
    name: "Google Gemini (Official API)",
    category: "commercial",
    adapterType: "google_native",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    modelsEndpoint: "https://generativelanguage.googleapis.com/v1beta/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding", "vision", "image", "video", "embeddings", "tts", "stt"],
    supportsOAuth: false,
    docsUrl: "https://ai.google.dev/gemini-api/docs",
    officialRestrictions: "Free tier subject to Google AI Studio RPM/RPD limits and content safety rules.",
    freeTierSummary: "Free tier available via Google AI Studio API key (rate-limited).",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["gemini-4-hydrogen", "gemini-3.1-flash-lite", "gemini-4-neon", "gemini-3.1-flash-image-preview"]
  },
  {
    id: "gemini-openai",
    name: "Google Gemini (OpenAI-Compatible API)",
    category: "commercial",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    modelsEndpoint: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding", "vision", "embeddings"],
    supportsOAuth: false,
    docsUrl: "https://ai.google.dev/gemini-api/docs/openai",
    officialRestrictions: "Uses Google's official /v1beta/openai endpoint with Bearer GEMINI_API_KEY.",
    freeTierSummary: "Same authorized Google AI Studio quota via standard OpenAI REST schema.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-flash-lite"]
  },
  {
    id: "openai",
    name: "OpenAI Platform",
    category: "commercial",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.openai.com/v1",
    modelsEndpoint: "https://api.openai.com/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding", "vision", "embeddings", "image", "tts", "stt"],
    supportsOAuth: false,
    docsUrl: "https://platform.openai.com/docs/api-reference",
    officialRestrictions: "Requires prepaid commercial API credits; ChatGPT Plus subscription is separate.",
    freeTierSummary: "Paid API (tiered RPM/TPM via x-ratelimit headers).",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["gpt-4o", "gpt-4o-mini", "o3-mini", "text-embedding-3-small", "tts-1", "whisper-1"]
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    category: "commercial",
    adapterType: "anthropic_messages",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    modelsEndpoint: "https://api.anthropic.com/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding", "vision"],
    supportsOAuth: false,
    docsUrl: "https://docs.anthropic.com/en/api/getting-started",
    officialRestrictions: "Requires Anthropic Console API key; exposes anthropic-ratelimit-* headers.",
    freeTierSummary: "Paid API (trial credits where eligible; rate limit headers reported per response).",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["claude-3-7-sonnet-20250219", "claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022"]
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    category: "free_tier",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    modelsEndpoint: "https://openrouter.ai/api/v1/models",
    authMethods: ["api_key", "oauth_proxy"],
    capabilities: ["chat", "reasoning", "coding", "vision", "embeddings"],
    supportsOAuth: true,
    docsUrl: "https://openrouter.ai/docs/api-reference",
    officialRestrictions: "Supports OAuth PKCE & API keys. Exposes real credit/limit telemetry at /api/v1/key.",
    freeTierSummary: "Hosts :free models (50–1,000 RPD depending on account balance).",
    quotaExposure: "provider_reported",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["openrouter/free", "deepseek/deepseek-r1:free", "qwen/qwen-2.5-coder-32b-instruct:free", "meta-llama/llama-3.3-70b-instruct:free"]
  },
  {
    id: "groq",
    name: "GroqCloud",
    category: "free_tier",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    modelsEndpoint: "https://api.groq.com/openai/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "coding", "stt"],
    supportsOAuth: false,
    docsUrl: "https://console.groq.com/docs/rate-limits",
    officialRestrictions: "Strict RPM/TPM/RPD/TPD free-tier limits enforced via x-ratelimit-* headers.",
    freeTierSummary: "Free developer tier with ultra-fast LPU inference & Whisper STT.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "whisper-large-v3-turbo"]
  },
  {
    id: "nvidia",
    name: "NVIDIA NIM",
    category: "free_tier",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://integrate.api.nvidia.com/v1",
    modelsEndpoint: "https://integrate.api.nvidia.com/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding", "vision", "embeddings"],
    supportsOAuth: false,
    docsUrl: "https://build.nvidia.com",
    officialRestrictions: "Developer trial credits & RPM rate limits enforced per NGC API key.",
    freeTierSummary: "Free trial API credits on build.nvidia.com.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["deepseek-ai/deepseek-r1", "meta/llama-3.1-405b-instruct"]
  },
  {
    id: "deepseek",
    name: "DeepSeek API",
    category: "commercial",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.deepseek.com",
    modelsEndpoint: "https://api.deepseek.com/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding"],
    supportsOAuth: false,
    docsUrl: "https://api-docs.deepseek.com/",
    officialRestrictions: "Pay-as-you-go API; supports /user/balance lookup.",
    freeTierSummary: "Low-cost reasoning & coding API.",
    quotaExposure: "provider_reported",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["deepseek-chat", "deepseek-reasoner"]
  },
  {
    id: "mistral",
    name: "Mistral AI",
    category: "commercial",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    modelsEndpoint: "https://api.mistral.ai/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "coding", "vision", "embeddings"],
    supportsOAuth: false,
    docsUrl: "https://docs.mistral.ai/api/",
    officialRestrictions: "Free Experiment plan requires phone verification; rate limited.",
    freeTierSummary: "Free Experiment tier (rate limited) + commercial plans.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["mistral-small-latest", "codestral-latest", "mistral-large-latest"]
  },
  {
    id: "xai",
    name: "xAI (Grok API)",
    category: "commercial",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.x.ai/v1",
    modelsEndpoint: "https://api.x.ai/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "reasoning", "coding", "vision", "image"],
    supportsOAuth: false,
    docsUrl: "https://docs.x.ai/api",
    officialRestrictions: "Requires xAI Console billing & API key.",
    freeTierSummary: "Commercial API.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["grok-3-mini", "grok-3"]
  },
  {
    id: "huggingface",
    name: "Hugging Face Inference Providers",
    category: "free_tier",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://router.huggingface.co/v1",
    modelsEndpoint: "https://huggingface.co/api/models?limit=20",
    authMethods: ["api_key"],
    capabilities: ["chat", "coding", "embeddings", "image"],
    supportsOAuth: false,
    docsUrl: "https://huggingface.co/docs/inference-providers",
    officialRestrictions: "Monthly free inference credit allowance per HF user token.",
    freeTierSummary: "Free monthly inference credits on router.huggingface.co.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["Qwen/Qwen2.5-Coder-32B-Instruct", "meta-llama/Llama-3.3-70B-Instruct"]
  },
  {
    id: "cerebras",
    name: "Cerebras Inference",
    category: "free_tier",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.cerebras.ai/v1",
    modelsEndpoint: "https://api.cerebras.ai/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "coding"],
    supportsOAuth: false,
    docsUrl: "https://inference-docs.cerebras.ai",
    officialRestrictions: "Free developer tier with daily token/RPM caps.",
    freeTierSummary: "Free tier available for Llama/Qwen ultra-high-throughput.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["llama-3.3-70b", "qwen-3-32b"]
  },
  {
    id: "together",
    name: "Together AI",
    category: "free_tier",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.together.xyz/v1",
    modelsEndpoint: "https://api.together.xyz/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "coding", "embeddings", "image"],
    supportsOAuth: false,
    docsUrl: "https://docs.together.ai/",
    officialRestrictions: "Free/trial models subject to Together RPM limits.",
    freeTierSummary: "Trial credits + selected serverless free endpoints.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["meta-llama/Llama-3.3-70B-Instruct-Turbo-Free"]
  },
  {
    id: "opencode",
    name: "OpenCode Zen / Coding Gateway",
    category: "coding_router",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://opencode.ai/zen/v1",
    modelsEndpoint: "https://opencode.ai/zen/v1/models",
    authMethods: ["api_key"],
    capabilities: ["chat", "coding", "reasoning"],
    supportsOAuth: false,
    docsUrl: "https://opencode.ai/docs/zen",
    officialRestrictions: "Official OpenCode Zen endpoint; requires user-issued OpenCode Zen key.",
    freeTierSummary: "Includes free coding models where published by OpenCode Zen.",
    quotaExposure: "unexposed",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["big-pickle", "grok-code"]
  },
  {
    id: "9router",
    name: "9Router / OmniRoute Local Sidecar",
    category: "coding_router",
    adapterType: "openai_compatible",
    defaultBaseUrl: "http://127.0.0.1:20128/v1",
    modelsEndpoint: "http://127.0.0.1:20128/v1/models",
    authMethods: ["keyless", "api_key", "oauth_proxy"],
    capabilities: ["chat", "coding", "reasoning", "vision", "image", "tts", "stt", "embeddings"],
    supportsOAuth: true,
    docsUrl: "https://github.com/decolua/9router",
    officialRestrictions: "User-hosted local gateway sidecar on port 20128.",
    freeTierSummary: "Local user-managed routing gateway.",
    quotaExposure: "unexposed",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["auto"]
  },
  {
    id: "ollama",
    name: "Ollama (Local GPU Server)",
    category: "local_gpu",
    adapterType: "ollama",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    modelsEndpoint: "http://127.0.0.1:11434/api/tags",
    authMethods: ["keyless", "custom_gpu"],
    capabilities: ["chat", "coding", "reasoning", "vision", "embeddings", "local"],
    supportsOAuth: false,
    docsUrl: "https://github.com/ollama/ollama/blob/main/docs/api.md",
    officialRestrictions: "Local/private Ubuntu GPU server; no cloud token cost.",
    freeTierSummary: "100% local hardware inference.",
    quotaExposure: "unexposed",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["qwen2.5-coder:14b", "deepseek-r1:14b", "llama3.1:8b"]
  },
  {
    id: "vllm",
    name: "vLLM (OpenAI-Compatible GPU Engine)",
    category: "local_gpu",
    adapterType: "openai_compatible",
    defaultBaseUrl: "http://127.0.0.1:8000/v1",
    modelsEndpoint: "http://127.0.0.1:8000/v1/models",
    authMethods: ["custom_gpu", "api_key", "keyless"],
    capabilities: ["chat", "coding", "reasoning", "embeddings", "local"],
    supportsOAuth: false,
    docsUrl: "https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html",
    officialRestrictions: "Self-hosted GPU cluster endpoint; optional VLLM_API_KEY.",
    freeTierSummary: "100% self-hosted GPU throughput.",
    quotaExposure: "unexposed",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["Qwen/Qwen2.5-Coder-32B-Instruct"]
  },
  {
    id: "lmstudio",
    name: "LM Studio Local Server",
    category: "local_gpu",
    adapterType: "openai_compatible",
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    modelsEndpoint: "http://127.0.0.1:1234/v1/models",
    authMethods: ["keyless", "custom_gpu"],
    capabilities: ["chat", "coding", "embeddings", "local"],
    supportsOAuth: false,
    docsUrl: "https://lmstudio.ai/docs/api",
    officialRestrictions: "Local desktop/workstation LM Studio server.",
    freeTierSummary: "100% local workstation inference.",
    quotaExposure: "unexposed",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["local-model"]
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs (Voice TTS)",
    category: "media_voice",
    adapterType: "custom_plugin",
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
    modelsEndpoint: "https://api.elevenlabs.io/v1/models",
    authMethods: ["api_key"],
    capabilities: ["tts"],
    supportsOAuth: false,
    docsUrl: "https://elevenlabs.io/docs/api-reference",
    officialRestrictions: "Character quota reported via /v1/user/subscription.",
    freeTierSummary: "Free tier (10k chars/mo) with official xi-api-key.",
    quotaExposure: "provider_reported",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["eleven_multilingual_v2"]
  },
  {
    id: "tavily",
    name: "Tavily Search API",
    category: "search_translation",
    adapterType: "custom_plugin",
    defaultBaseUrl: "https://api.tavily.com",
    authMethods: ["api_key"],
    capabilities: ["web_search", "web_fetch"],
    supportsOAuth: false,
    docsUrl: "https://docs.tavily.com/",
    officialRestrictions: "Monthly API credit limit enforced by Tavily.",
    freeTierSummary: "Free developer tier (1,000 searches/mo).",
    quotaExposure: "unexposed",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["tavily-search"]
  },
  {
    id: "custom",
    name: "Custom OpenAI-Compatible Plugin",
    category: "custom_plugin",
    adapterType: "openai_compatible",
    defaultBaseUrl: "https://api.openai.com/v1",
    authMethods: ["api_key", "custom_gpu", "keyless"],
    capabilities: ["chat", "coding", "embeddings"],
    supportsOAuth: false,
    docsUrl: "",
    officialRestrictions: "Any standard /v1/chat/completions compatible endpoint.",
    freeTierSummary: "Depends on endpoint operator.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: true,
    isEnabled: true,
    sampleModels: ["custom-model"]
  }
];

function loadOverrides(): RegistryOverrideFile {
  try {
    if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
    if (!fs.existsSync(REGISTRY_PLUGINS_PATH)) {
      return { disabledIds: [], customProviders: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(REGISTRY_PLUGINS_PATH, "utf-8"));
    return {
      disabledIds: Array.isArray(parsed.disabledIds) ? parsed.disabledIds : [],
      customProviders: Array.isArray(parsed.customProviders) ? parsed.customProviders : []
    };
  } catch {
    return { disabledIds: [], customProviders: [] };
  }
}

function saveOverrides(data: RegistryOverrideFile) {
  if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
  const tmpFile = `${REGISTRY_PLUGINS_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmpFile, REGISTRY_PLUGINS_PATH);
}

export function getProviderRegistry(): ProviderRegistryEntry[] {
  const overrides = loadOverrides();
  const disabledSet = new Set(overrides.disabledIds);
  const builtins = BUILTIN_PROVIDER_REGISTRY.map((p) => ({
    ...p,
    isEnabled: !disabledSet.has(p.id)
  }));
  const custom = overrides.customProviders.map((p) => ({
    ...p,
    isBuiltIn: false,
    isEnabled: !disabledSet.has(p.id)
  }));
  return [...builtins, ...custom];
}

export function findProviderSpec(providerId: string): ProviderRegistryEntry | undefined {
  const clean = providerId.trim().toLowerCase();
  return getProviderRegistry().find((p) => p.id.toLowerCase() === clean);
}

export function registerCustomProviderPlugin(entry: {
  id: string;
  name: string;
  defaultBaseUrl: string;
  modelsEndpoint?: string;
  capabilities?: ProviderRegistryEntry["capabilities"];
  adapterType?: ProviderRegistryEntry["adapterType"];
  officialRestrictions?: string;
  freeTierSummary?: string;
  sampleModels?: string[];
}): ProviderRegistryEntry {
  const cleanId = entry.id.trim().toLowerCase().replace(/[^a-z0-9._-]/g, "-");
  const overrides = loadOverrides();
  const baseUrlClean = entry.defaultBaseUrl.trim().replace(/\/+$/, "");
  const plugin: ProviderRegistryEntry = {
    id: cleanId,
    name: entry.name.trim() || cleanId.toUpperCase(),
    category: "custom_plugin",
    adapterType: entry.adapterType || "openai_compatible",
    defaultBaseUrl: baseUrlClean,
    modelsEndpoint:
      entry.modelsEndpoint?.trim() ||
      (baseUrlClean.endsWith("/v1") || baseUrlClean.endsWith("/openai")
        ? `${baseUrlClean}/models`
        : `${baseUrlClean}/v1/models`),
    authMethods: ["api_key", "custom_gpu", "keyless"],
    capabilities: entry.capabilities?.length ? entry.capabilities : ["chat", "coding", "embeddings"],
    supportsOAuth: false,
    officialRestrictions:
      entry.officialRestrictions?.trim() || "Custom OpenAI-compatible plugin adapter registered by admin.",
    freeTierSummary: entry.freeTierSummary?.trim() || "Operator-defined quota/pricing.",
    quotaExposure: "rate_limit_headers",
    isBuiltIn: false,
    isEnabled: true,
    sampleModels: entry.sampleModels?.length ? entry.sampleModels : []
  };

  const idx = overrides.customProviders.findIndex((p) => p.id === cleanId);
  if (idx >= 0) {
    overrides.customProviders[idx] = plugin;
  } else {
    overrides.customProviders.push(plugin);
  }
  overrides.disabledIds = overrides.disabledIds.filter((id) => id !== cleanId);
  saveOverrides(overrides);
  return plugin;
}

export function setProviderEnabled(providerId: string, enabled: boolean): boolean {
  const clean = providerId.trim().toLowerCase();
  const exists = getProviderRegistry().some((p) => p.id.toLowerCase() === clean);
  if (!exists) return false;
  const overrides = loadOverrides();
  if (enabled) {
    overrides.disabledIds = overrides.disabledIds.filter((id) => id !== clean);
  } else if (!overrides.disabledIds.includes(clean)) {
    overrides.disabledIds.push(clean);
  }
  saveOverrides(overrides);
  return true;
}

export function deleteCustomProviderPlugin(providerId: string): boolean {
  const clean = providerId.trim().toLowerCase();
  const overrides = loadOverrides();
  const before = overrides.customProviders.length;
  overrides.customProviders = overrides.customProviders.filter((p) => p.id !== clean);
  if (overrides.customProviders.length === before) return false;
  overrides.disabledIds = overrides.disabledIds.filter((id) => id !== clean);
  saveOverrides(overrides);
  return true;
}
