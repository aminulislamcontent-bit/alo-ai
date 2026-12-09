import crypto from "crypto";
import {
  AccountHealthStatus,
  AccountRotationStrategy,
  AttemptTrace,
  CompressionMode,
  ConfirmedProviderQuota,
  ProviderAccount,
  ServiceKind,
  SmartCombo
} from "../../types";
import {
  applyGatewayCompression,
  estimateTextTokens,
  NormalizedMessage
} from "./compressor";
import { findProviderSpec } from "./providerRegistry";
import { checkUpstreamUrl, checkUpstreamUrlSyntax } from "../security/ssrf";
export { checkUpstreamUrlSyntax, checkUpstreamUrl };
import {
  appendAuditLog,
  getCandidateAccountsForProvider,
  getStoredAccountSecret,
  loadGatewayStore,
  recordAccountOutcome,
  recordQuotaLedgerEntry,
  redactSecretsInText,
  updateAccountVerification
} from "./gatewayStore";

export interface GatewayExecutionRequest {
  model: string;
  messages: NormalizedMessage[];
  temperature?: number;
  maxTokens?: number;
  compression?: CompressionMode;
  protocol: "openai" | "anthropic" | "gemini" | "playground";
  serviceKind?: ServiceKind;
  aloKeyId: string;
  aloKeyName: string;
  projectScope?: string;
}

export interface GatewayExecutionResponse {
  success: boolean;
  id: string;
  model: string;
  provider: string;
  accountId?: string;
  accountLabel?: string;
  comboId?: string;
  content: string;
  reasoning?: string;
  inputTokens: number;
  outputTokens: number;
  tokenSource: "provider_reported" | "estimated";
  tokensSaved: number;
  savingsPercent: number;
  latencyMs: number;
  estimatedCostUsd: number;
  savedCostUsd: number;
  failoverAttempts: number;
  trace: AttemptTrace[];
  error?: string;
  statusCode?: number;
}

const DEFAULT_PROVIDER_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  "gemini-openai": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  nvidia: "https://integrate.api.nvidia.com/v1/chat/completions",
  deepseek: "https://api.deepseek.com/chat/completions",
  mistral: "https://api.mistral.ai/v1/chat/completions",
  xai: "https://api.x.ai/v1/chat/completions",
  huggingface: "https://router.huggingface.co/v1/chat/completions",
  cerebras: "https://api.cerebras.ai/v1/chat/completions",
  together: "https://api.together.xyz/v1/chat/completions",
  opencode: "https://opencode.ai/zen/v1/chat/completions",
  ollama: "http://127.0.0.1:11434/v1/chat/completions",
  vllm: "http://127.0.0.1:8000/v1/chat/completions",
  lmstudio: "http://127.0.0.1:1234/v1/chat/completions",
  omniroute: "http://127.0.0.1:20128/v1/chat/completions",
  "9router": "http://127.0.0.1:20128/v1/chat/completions",
  "9routerx": "http://127.0.0.1:20128/v1/chat/completions",
  vansrouter: "http://127.0.0.1:20128/v1/chat/completions",
  freellmapi: "http://127.0.0.1:3456/v1/chat/completions",
  "free-llm": "http://127.0.0.1:8787/v1/chat/completions",
  "free-llm-gateway": "http://127.0.0.1:3001/v1/chat/completions",
  freelane: "http://127.0.0.1:4141/v1/chat/completions",
  cliproxyapi: "http://127.0.0.1:8317/v1/chat/completions",
  aiclient2api: "http://127.0.0.1:3002/v1/chat/completions",
  magpie: "http://127.0.0.1:8080/v1/chat/completions",
  litellm: "http://127.0.0.1:4000/v1/chat/completions",
  gomodel: "http://127.0.0.1:8088/v1/chat/completions",
  routellm: "http://127.0.0.1:6060/v1/chat/completions",
  clawrouter: "http://127.0.0.1:8402/v1/chat/completions",
  orcarouter: "http://127.0.0.1:3100/v1/chat/completions",
  bifrost: "http://127.0.0.1:8080/v1/chat/completions"
};

/**
 * Synchronous lexical SSRF gate (no DNS). Kept for call sites that cannot await;
 * every fetch path additionally runs the async DNS-aware check.
 */
export function isSafeUpstreamUrl(rawUrl: string, allowPrivate = true): boolean {
  return checkUpstreamUrlSyntax(rawUrl, { allowPrivate, allowHttp: true }).ok;
}

/** Resolves the provider's host and rejects non-public targets. */
export async function assertSafeUpstream(rawUrl: string, allowPrivate = true): Promise<string | null> {
  const result = await checkUpstreamUrl(rawUrl, { allowPrivate, allowHttp: true });
  return result.ok ? null : result.reason || "Unsafe upstream URL";
}

export function resolveChatEndpoint(provider: string, baseUrl?: string): string {
  const spec = findProviderSpec(provider);
  const candidateBase = baseUrl?.trim() || spec?.defaultBaseUrl;
  if (candidateBase) {
    const clean = candidateBase.trim().replace(/\/+$/, "");
    if (provider === "anthropic" || spec?.adapterType === "anthropic_messages") {
      return clean.includes("/messages")
        ? clean
        : clean.endsWith("/v1")
        ? `${clean}/messages`
        : `${clean}/v1/messages`;
    }
    if (clean.includes("/chat/completions") || clean.includes("/completions")) {
      return clean;
    }
    if (clean.endsWith("/v1") || clean.endsWith("/openai") || provider === "deepseek") {
      return `${clean}/chat/completions`;
    }
    return `${clean}/v1/chat/completions`;
  }
  return DEFAULT_PROVIDER_URLS[provider] || "https://openrouter.ai/api/v1/chat/completions";
}

function resolveModelsEndpoint(provider: string, baseUrl?: string): string {
  const spec = findProviderSpec(provider);
  if (baseUrl?.trim()) {
    const clean = baseUrl.trim().replace(/\/+$/, "");
    if (provider === "ollama") {
      return clean.replace(/\/v1$/, "") + "/api/tags";
    }
    if (clean.endsWith("/models")) return clean;
    if (clean.endsWith("/chat/completions")) return clean.replace(/\/chat\/completions$/, "/models");
    if (clean.endsWith("/v1") || clean.endsWith("/openai") || clean.endsWith("/v1beta") || provider === "deepseek") {
      return `${clean}/models`;
    }
    return `${clean}/v1/models`;
  }
  if (spec?.modelsEndpoint) return spec.modelsEndpoint;
  if (spec?.defaultBaseUrl) {
    const clean = spec.defaultBaseUrl.replace(/\/+$/, "");
    return clean.endsWith("/v1") || clean.endsWith("/openai") || provider === "deepseek"
      ? `${clean}/models`
      : `${clean}/v1/models`;
  }
  return "https://openrouter.ai/api/v1/models";
}

/**
 * Picks a usable model for a provider from discovered upstream models instead of
 * hardcoded (and frequently retired) canary IDs.
 */
export async function discoverProviderModels(
  provider: string,
  apiKey: string,
  baseUrl?: string
): Promise<string[]> {
  let modelsUrl = resolveModelsEndpoint(provider, baseUrl);
  const headers: Record<string, string> = {};
  if (provider === "google" && (!baseUrl || !baseUrl.includes("/openai"))) {
    if (!apiKey) return [];
    modelsUrl = "https://generativelanguage.googleapis.com/v1beta/models";
    // Key in a header, never the query string (URLs leak into access logs).
    headers["x-goog-api-key"] = apiKey;
  } else if (provider === "anthropic") {
    if (apiKey) headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (provider === "elevenlabs") {
    if (apiKey) headers["xi-api-key"] = apiKey;
  } else if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }
  if (!isSafeUpstreamUrl(modelsUrl)) return [];
  try {
    const res = await fetch(modelsUrl, { headers, signal: AbortSignal.timeout(12000) });
    if (!res.ok) return [];
    const parsed: any = await res.json();
    const list = Array.isArray(parsed?.data) ? parsed.data : Array.isArray(parsed?.models) ? parsed.models : Array.isArray(parsed) ? parsed : [];
    const supportsGenerate =
      provider === "google" && Array.isArray(parsed?.models)
        ? parsed.models.filter((m: any) =>
            Array.isArray(m.supportedGenerationMethods)
              ? m.supportedGenerationMethods.includes("generateContent")
              : true
          )
        : list;
    return supportsGenerate
      .map((m: any) => String(m.id || m.name || m.model || "").replace(/^models\//, ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function inferProviderFromModel(modelId: string): { provider: string; model: string } {
  if (modelId.includes(":")) {
    const [maybeProv, ...rest] = modelId.split(":");
    const provLower = maybeProv.toLowerCase();
    const spec = findProviderSpec(provLower);
    if ((spec || DEFAULT_PROVIDER_URLS[provLower] || provLower === "google" || provLower === "custom") && rest.join(":").trim()) {
      return { provider: provLower, model: rest.join(":") };
    }
  }
  const lower = modelId.toLowerCase();
  if (lower.includes("/")) return { provider: "openrouter", model: modelId };
  if (lower.startsWith("claude")) return { provider: "anthropic", model: modelId };
  if (lower.startsWith("gemini")) return { provider: "google", model: modelId };
  if (lower.startsWith("gpt") || lower.startsWith("o1") || lower.startsWith("o3")) return { provider: "openai", model: modelId };
  if (lower.startsWith("deepseek")) return { provider: "deepseek", model: modelId };
  if (lower.startsWith("grok")) return { provider: "xai", model: modelId };
  if (lower.includes("versatile") || lower.includes("instant")) return { provider: "groq", model: modelId };
  return { provider: "openrouter", model: modelId };
}

function extractRateLimitHeaders(headers: Headers): Partial<ConfirmedProviderQuota> | undefined {
  const num = (v: string | null) => {
    if (!v) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const rpmLimit =
    num(headers.get("x-ratelimit-limit-requests")) ??
    num(headers.get("anthropic-ratelimit-requests-limit"));
  const rpmRemaining =
    num(headers.get("x-ratelimit-remaining-requests")) ??
    num(headers.get("anthropic-ratelimit-requests-remaining"));
  const tpmLimit =
    num(headers.get("x-ratelimit-limit-tokens")) ??
    num(headers.get("anthropic-ratelimit-tokens-limit"));
  const tpmRemaining =
    num(headers.get("x-ratelimit-remaining-tokens")) ??
    num(headers.get("anthropic-ratelimit-tokens-remaining"));
  const resetAt =
    headers.get("x-ratelimit-reset-requests") ||
    headers.get("anthropic-ratelimit-requests-reset") ||
    undefined;

  if (
    rpmLimit === undefined &&
    rpmRemaining === undefined &&
    tpmLimit === undefined &&
    tpmRemaining === undefined &&
    !resetAt
  ) {
    return undefined;
  }

  return {
    exposure: "rate_limit_headers",
    rpmLimit,
    rpmRemaining,
    tpmLimit,
    tpmRemaining,
    resetAt
  };
}

function estimateUsdCost(
  provider: string,
  model: string,
  inputTokens: number,
  outputTokens: number,
  isFreeHint?: boolean
): { cost: number; saved: number } {
  const lower = model.toLowerCase();
  const isFree =
    isFreeHint ||
    lower.includes(":free") ||
    lower === "openrouter/free" ||
    provider === "groq" ||
    provider === "nvidia" ||
    provider === "ollama" ||
    provider === "vllm" ||
    provider === "lmstudio" ||
    provider === "cerebras" ||
    lower === "gemini-2.0-flash" ||
    lower === "gemini-2.0-flash-lite";

  const commercialBaseline = (inputTokens / 1_000_000) * 2.5 + (outputTokens / 1_000_000) * 10.0;
  if (isFree) {
    return { cost: 0, saved: Number(commercialBaseline.toFixed(6)) };
  }

  let inRate = 1.0;
  let outRate = 3.0;
  if (lower.includes("mini") || lower.includes("haiku") || lower.includes("flash")) {
    inRate = 0.25;
    outRate = 1.0;
  } else if (lower.includes("deepseek")) {
    inRate = 0.14;
    outRate = 0.28;
  } else if (lower.includes("sonnet") || lower.includes("gpt-4o")) {
    inRate = 3.0;
    outRate = 12.0;
  }
  const cost = (inputTokens / 1_000_000) * inRate + (outputTokens / 1_000_000) * outRate;
  return { cost: Number(cost.toFixed(6)), saved: 0 };
}

async function dispatchUpstreamCall(params: {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl?: string;
  messages: NormalizedMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  status: number;
  content: string;
  reasoning?: string;
  inputTokens?: number;
  outputTokens?: number;
  rateLimitQuota?: Partial<ConfirmedProviderQuota>;
  error?: string;
}> {
  const { provider, model, apiKey, baseUrl, messages, temperature = 0.6, maxTokens = 4096, timeoutMs = 45000 } = params;
  const spec = findProviderSpec(provider);

  try {
    const useGoogleNative =
      provider === "google" &&
      (!baseUrl || !baseUrl.includes("/openai"));

    if (useGoogleNative) {
      if (!apiKey) return { ok: false, status: 401, content: "", error: "Missing Google Gemini API key" };
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
      const systemContent = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content || " " }]
        }));

      // Model resolution: honour the requested model when the provider offers it,
      // otherwise fall back to the first discovered generateContent model.
      let officialModel = model;
      if (!officialModel || officialModel === "alo-auto") {
        const discovered = await discoverProviderModels("google", apiKey, baseUrl);
        officialModel = discovered.find((m) => m.includes("flash")) || discovered[0] || "gemini-2.0-flash";
      }

      const cfg: any = {};
      if (systemContent) cfg.systemInstruction = systemContent;
      if (!officialModel.startsWith("gemini-2.5-")) {
        cfg.temperature = temperature;
        cfg.maxOutputTokens = maxTokens;
      }

      const resp = await ai.models.generateContent({
        model: officialModel,
        contents: contents.length ? contents : [{ role: "user", parts: [{ text: "Hello" }] }],
        config: cfg
      });

      const content = resp.text || "";
      return {
        ok: true,
        status: 200,
        content,
        inputTokens: resp.usageMetadata?.promptTokenCount,
        outputTokens: resp.usageMetadata?.candidatesTokenCount
      };
    }

    if (provider === "anthropic" || spec?.adapterType === "anthropic_messages") {
      if (!apiKey && !baseUrl) return { ok: false, status: 401, content: "", error: "Missing Anthropic API key" };
      const url = resolveChatEndpoint(provider, baseUrl);
      if (!isSafeUpstreamUrl(url)) return { ok: false, status: 400, content: "", error: "Blocked unsafe upstream URL" };
      const unsafeAnthropic = await assertSafeUpstream(url);
      if (unsafeAnthropic) return { ok: false, status: 400, content: "", error: `Blocked upstream target: ${unsafeAnthropic}` };

      const systemText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const anthropicMsgs = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content || " " }));

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01"
      };
      if (apiKey) headers["x-api-key"] = apiKey;

      const r = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          system: systemText || undefined,
          messages: anthropicMsgs.length ? anthropicMsgs : [{ role: "user", content: "Hello" }],
          max_tokens: maxTokens,
          temperature
        }),
        signal: AbortSignal.timeout(timeoutMs)
      });

      const rlQuota = extractRateLimitHeaders(r.headers);
      const txt = await r.text();
      if (!r.ok) {
        return { ok: false, status: r.status, content: "", rateLimitQuota: rlQuota, error: redactSecretsInText(txt).slice(0, 220) };
      }
      const data = JSON.parse(txt);
      const content = Array.isArray(data.content)
        ? data.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n")
        : "";
      return {
        ok: true,
        status: r.status,
        content,
        inputTokens: data.usage?.input_tokens,
        outputTokens: data.usage?.output_tokens,
        rateLimitQuota: rlQuota
      };
    }

    // OpenAI-compatible (OpenRouter, Gemini OpenAI endpoint, Groq, NVIDIA, OpenAI, DeepSeek, Ollama, vLLM, Custom plugins)
    const url = resolveChatEndpoint(provider, baseUrl);
    if (!isSafeUpstreamUrl(url)) return { ok: false, status: 400, content: "", error: "Blocked unsafe upstream URL" };
    const unsafeOpenAi = await assertSafeUpstream(url);
    if (unsafeOpenAi) return { ok: false, status: 400, content: "", error: `Blocked upstream target: ${unsafeOpenAi}` };

    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = "https://api.alolabs.net";
      headers["X-Title"] = "ALO Unified API Gateway";
    }

    const r = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        temperature,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    const rlQuota = extractRateLimitHeaders(r.headers);
    const txt = await r.text();
    if (!r.ok) {
      let msg = txt;
      try {
        const parsed = JSON.parse(txt);
        msg = parsed?.error?.message || parsed?.error || txt;
      } catch {}
      return {
        ok: false,
        status: r.status,
        content: "",
        rateLimitQuota: rlQuota,
        error: redactSecretsInText(String(msg)).slice(0, 240)
      };
    }

    const data = JSON.parse(txt);
    const messageObj = data?.choices?.[0]?.message;
    const content = messageObj?.content || data?.response || "";
    const reasoning = messageObj?.reasoning_content || undefined;
    return {
      ok: true,
      status: r.status,
      content,
      reasoning,
      inputTokens: data?.usage?.prompt_tokens,
      outputTokens: data?.usage?.completion_tokens,
      rateLimitQuota: rlQuota
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 502,
      content: "",
      error: redactSecretsInText(err?.message || "Upstream network failure")
    };
  }
}

export async function verifyAccountConnection(accountId: string): Promise<{
  ok: boolean;
  healthStatus: AccountHealthStatus;
  discoveredModels: string[];
  providerQuota: ConfirmedProviderQuota;
  latencyMs: number;
  error?: string;
}> {
  const { account, apiKey } = getStoredAccountSecret(accountId);
  if (!account) {
    return {
      ok: false,
      healthStatus: "unhealthy",
      discoveredModels: [],
      providerQuota: { exposure: "unexposed", rawNote: "Account not found" },
      latencyMs: 0,
      error: "Account not found"
    };
  }

  const start = Date.now();
  const nowIso = new Date().toISOString();
  const provider = account.provider.toLowerCase();

  if (account.expiresAt && new Date(account.expiresAt).getTime() <= Date.now()) {
    const quota: ConfirmedProviderQuota = {
      exposure: "unexposed",
      rawNote: `Account token expired at ${account.expiresAt}`
    };
    await updateAccountVerification(accountId, {
      healthStatus: "needs_reauth",
      lastVerifiedAt: nowIso,
      needsReauth: true,
      providerQuota: quota,
      lastError: quota.rawNote
    });
    return {
      ok: false,
      healthStatus: "needs_reauth",
      discoveredModels: [],
      providerQuota: quota,
      latencyMs: Date.now() - start,
      error: quota.rawNote
    };
  }

  try {
    let modelsUrl = resolveModelsEndpoint(provider, account.baseUrl);
    const headers: Record<string, string> = {};

    if (provider === "google" && (!account.baseUrl || !account.baseUrl.includes("/openai"))) {
      if (!apiKey) {
        throw new Error("401: Missing Google Gemini API key");
      }
      modelsUrl = "https://generativelanguage.googleapis.com/v1beta/models";
      // Key in a header, never the query string (URLs leak into access logs).
      headers["x-goog-api-key"] = apiKey;
    } else if (provider === "anthropic") {
      if (apiKey) headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (provider === "elevenlabs") {
      if (apiKey) headers["xi-api-key"] = apiKey;
    } else if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    if (!isSafeUpstreamUrl(modelsUrl)) {
      throw new Error("Blocked unsafe upstream URL");
    }
    const unsafeModels = await assertSafeUpstream(modelsUrl);
    if (unsafeModels) throw new Error(`Blocked upstream target: ${unsafeModels}`);

    const r = await fetch(modelsUrl, { headers, signal: AbortSignal.timeout(12000) });
    const rlHeaders = extractRateLimitHeaders(r.headers);
    const rawText = await r.text();

    if (!r.ok) {
      const needsReauth = r.status === 401 || r.status === 403;
      const healthStatus: AccountHealthStatus = needsReauth ? "needs_reauth" : "unhealthy";
      const cleanErr = redactSecretsInText(`HTTP ${r.status}: ${rawText.slice(0, 180)}`);
      const quota: ConfirmedProviderQuota = {
        ...(rlHeaders || {}),
        exposure: rlHeaders?.exposure || "unexposed",
        rawNote: cleanErr
      };
      await updateAccountVerification(accountId, {
        healthStatus,
        lastVerifiedAt: nowIso,
        needsReauth,
        providerQuota: quota,
        lastError: cleanErr
      });
      await appendAuditLog({
        action: "account.verify",
        actor: "admin",
        targetType: "account",
        targetId: accountId,
        summary: `Verification failed for ${account.provider} "${account.label}" (${cleanErr})`,
        status: "error"
      });
      return {
        ok: false,
        healthStatus,
        discoveredModels: [],
        providerQuota: quota,
        latencyMs: Date.now() - start,
        error: cleanErr
      };
    }

    let discoveredModels: string[] = [];
    try {
      const parsed = JSON.parse(rawText);
      if (Array.isArray(parsed?.data)) {
        discoveredModels = parsed.data
          .map((m: any) => String(m.id || m.name).replace(/^models\//, ""))
          .filter(Boolean);
      } else if (Array.isArray(parsed?.models)) {
        discoveredModels = parsed.models
          .map((m: any) => String(m.name || m.model || m.id).replace(/^models\//, ""))
          .filter(Boolean);
      } else if (Array.isArray(parsed)) {
        discoveredModels = parsed
          .map((m: any) => String(m.id || m.modelId || m.name).replace(/^models\//, ""))
          .filter(Boolean);
      }
    } catch {}

    let quota: ConfirmedProviderQuota = rlHeaders
      ? {
          ...rlHeaders,
          exposure: rlHeaders.exposure || "rate_limit_headers",
          rawNote: "Verified live upstream connectivity with rate-limit telemetry."
        }
      : {
          exposure: "unexposed",
          rawNote: "Connection verified; provider does not expose remaining balance via this endpoint."
        };

    // Provider-specific real quota lookup where officially exposed
    if (provider === "openrouter" && apiKey) {
      try {
        const keyRes = await fetch("https://openrouter.ai/api/v1/key", {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(8000)
        });
        if (keyRes.ok) {
          const kd = await keyRes.json();
          const info = kd?.data || {};
          quota = {
            exposure: "provider_reported",
            limitUsd: typeof info.limit === "number" ? info.limit : undefined,
            usedUsd: typeof info.usage === "number" ? info.usage : undefined,
            remainingCreditsUsd:
              typeof info.limit_remaining === "number" ? info.limit_remaining : undefined,
            isFreeTier: Boolean(info.is_free_tier),
            rawNote: `OpenRouter /api/v1/key confirmed (${info.is_free_tier ? "Free tier" : "Paid credits"})`
          };
        }
      } catch {}
    } else if (provider === "deepseek" && apiKey) {
      try {
        const balRes = await fetch("https://api.deepseek.com/user/balance", {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(8000)
        });
        if (balRes.ok) {
          const bd = await balRes.json();
          const usdInfo = Array.isArray(bd?.balance_infos)
            ? bd.balance_infos.find((b: any) => b.currency === "USD") || bd.balance_infos[0]
            : undefined;
          if (usdInfo) {
            quota = {
              exposure: "provider_reported",
              remainingCreditsUsd: Number(usdInfo.total_balance) || 0,
              rawNote: `DeepSeek /user/balance confirmed (${usdInfo.total_balance} ${usdInfo.currency})`
            };
          }
        }
      } catch {}
    }

    await updateAccountVerification(accountId, {
      healthStatus: "healthy",
      lastVerifiedAt: nowIso,
      discoveredModels,
      providerQuota: quota,
      needsReauth: false
    });

    await appendAuditLog({
      action: "account.verify",
      actor: "admin",
      targetType: "account",
      targetId: accountId,
      summary: `Verified ${account.provider} "${account.label}" — HTTP 200 (${discoveredModels.length} models discovered).`,
      status: "ok"
    });

    return {
      ok: true,
      healthStatus: "healthy",
      discoveredModels: discoveredModels.slice(0, 100),
      providerQuota: quota,
      latencyMs: Date.now() - start
    };
  } catch (err: any) {
    const cleanErr = redactSecretsInText(err?.message || "Connection test failed");
    const needsReauth = cleanErr.includes("401") || cleanErr.includes("403");
    const healthStatus: AccountHealthStatus = needsReauth ? "needs_reauth" : "unhealthy";
    const quota: ConfirmedProviderQuota = { exposure: "unexposed", rawNote: cleanErr };
    await updateAccountVerification(accountId, {
      healthStatus,
      lastVerifiedAt: nowIso,
      needsReauth,
      providerQuota: quota,
      lastError: cleanErr
    });
    await appendAuditLog({
      action: "account.verify",
      actor: "admin",
      targetType: "account",
      targetId: accountId,
      summary: `Verification failed for ${account.provider} "${account.label}" (${cleanErr})`,
      status: "error"
    });
    return {
      ok: false,
      healthStatus,
      discoveredModels: [],
      providerQuota: quota,
      latencyMs: Date.now() - start,
      error: cleanErr
    };
  }
}

export async function executeGatewayChat(req: GatewayExecutionRequest): Promise<GatewayExecutionResponse> {
  const startTime = Date.now();
  const store = loadGatewayStore();
  const matchedCombo: SmartCombo | undefined = store.combos.find(
    (c) => c.id === req.model && c.isActive
  );

  const compressionMode: CompressionMode =
    req.compression || matchedCombo?.compression || store.tunnel.defaultCompression || "off";
  const loopGuard = matchedCombo ? matchedCombo.loopGuard : store.tunnel.loopGuardEnabled;
  const strategy: AccountRotationStrategy =
    matchedCombo?.strategy || store.tunnel.defaultRotationStrategy || "round_robin";

  const compressed = applyGatewayCompression(req.messages, compressionMode, loopGuard);

  const targets = matchedCombo
    ? matchedCombo.targets.filter((t) => matchedCombo.allowPaidFallback || t.tier === "free")
    : [{ ...inferProviderFromModel(req.model), tier: "free" as const }];

  const trace: AttemptTrace[] = [];
  let failoverAttempts = 0;

  for (const target of targets) {
    const spec = findProviderSpec(target.provider);
    if (spec && !spec.isEnabled) {
      trace.push({
        provider: target.provider,
        model: target.model,
        accountLabel: `${target.provider} (Registry Disabled)`,
        status: "error",
        statusCode: 403,
        detail: `Provider "${target.provider}" is disabled in Central Provider Registry`,
        latencyMs: 0
      });
      failoverAttempts += 1;
      continue;
    }

    const candidates = getCandidateAccountsForProvider(target.provider, strategy, target.accountId);
    const attemptList =
      candidates.length > 0
        ? candidates
        : [
            {
              account: {
                id: `keyless-${target.provider}`,
                provider: target.provider,
                label: `${target.provider} (Direct/Unconfigured)`,
                authType: "keyless",
                keyPreview: "keyless",
                priority: 99,
                weight: 10,
                rpmLimit: 60,
                dailyTokenQuota: 1000000,
                usedTokensToday: 0,
                requestsToday: 0,
                successCount: 0,
                errorCount: 0,
                consecutiveErrors: 0,
                isActive: true,
                createdAt: new Date().toISOString()
              } as ProviderAccount,
              apiKey: "",
              baseUrl: spec?.defaultBaseUrl
            }
          ];

    for (const candidate of attemptList) {
      const attemptStart = Date.now();
      const res = await dispatchUpstreamCall({
        provider: target.provider,
        model: target.model,
        apiKey: candidate.apiKey,
        baseUrl: candidate.baseUrl,
        messages: compressed.messages,
        temperature: req.temperature,
        maxTokens: req.maxTokens,
        timeoutMs: target.timeoutMs || 45000
      });

      const attemptLatency = Date.now() - attemptStart;

      if (res.ok && res.content) {
        const hasProviderTokens =
          typeof res.inputTokens === "number" && typeof res.outputTokens === "number";
        const tokenSource: "provider_reported" | "estimated" = hasProviderTokens
          ? "provider_reported"
          : "estimated";
        const inputTokens =
          typeof res.inputTokens === "number" ? res.inputTokens : compressed.tokensAfter;
        const outputTokens =
          typeof res.outputTokens === "number"
            ? res.outputTokens
            : estimateTextTokens(res.content);
        const { cost, saved } = estimateUsdCost(
          target.provider,
          target.model,
          inputTokens,
          outputTokens,
          target.tier === "free"
        );

        await recordAccountOutcome({
          accountId: candidate.account?.id,
          success: true,
          tokensUsed: inputTokens + outputTokens,
          rateLimitQuota: res.rateLimitQuota
        });

        trace.push({
          provider: target.provider,
          model: target.model,
          accountId: candidate.account?.id,
          accountLabel: candidate.account?.label || target.provider,
          status: "ok",
          statusCode: res.status,
          latencyMs: attemptLatency
        });

        const totalLatency = Date.now() - startTime;
        const status = failoverAttempts > 0 ? "failover" : "success";

        // Record ONE ledger entry for the final successful attempt (never double-counting failed retries)
        await recordQuotaLedgerEntry({
          id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
          timestamp: new Date().toISOString(),
          aloKeyId: req.aloKeyId,
          aloKeyName: req.aloKeyName,
          projectScope: req.projectScope,
          comboId: matchedCombo?.id,
          provider: target.provider,
          accountId: candidate.account?.id,
          accountLabel: candidate.account?.label,
          model: target.model,
          protocol: req.protocol,
          serviceKind: req.serviceKind || matchedCombo?.serviceKind || "chat",
          status,
          latencyMs: totalLatency,
          inputTokens,
          outputTokens,
          tokenSource,
          tokensSaved: compressed.tokensSaved,
          estimatedCostUsd: cost,
          savedCostUsd: saved,
          compressionMode,
          failoverAttempts,
          attempts: trace
        });

        return {
          success: true,
          id: `chatcmpl-${crypto.randomBytes(8).toString("hex")}`,
          model: target.model,
          provider: target.provider,
          accountId: candidate.account?.id,
          accountLabel: candidate.account?.label,
          comboId: matchedCombo?.id,
          content: res.content,
          reasoning: res.reasoning,
          inputTokens,
          outputTokens,
          tokenSource,
          tokensSaved: compressed.tokensSaved,
          savingsPercent: compressed.savingsPercent,
          latencyMs: totalLatency,
          estimatedCostUsd: cost,
          savedCostUsd: saved,
          failoverAttempts,
          trace
        };
      }

      failoverAttempts += 1;
      await recordAccountOutcome({
        accountId: candidate.account?.id,
        success: false,
        tokensUsed: 0,
        statusCode: res.status,
        errorMsg: res.error,
        rateLimitQuota: res.rateLimitQuota
      });
      // A failed attempt may still have consumed quota upstream (e.g. mid-stream
      // timeout). Track it so the ledger reflects real spend rather than zero.

      trace.push({
        provider: target.provider,
        model: target.model,
        accountId: candidate.account?.id,
        accountLabel: candidate.account?.label || target.provider,
        status: "error",
        statusCode: res.status,
        detail: res.error || `HTTP ${res.status}`,
        latencyMs: attemptLatency
      });
    }
  }

  const totalLatency = Date.now() - startTime;
  const lastError =
    trace[trace.length - 1]?.detail ||
    "All gateway targets failed or have no authorized accounts.";

  await recordQuotaLedgerEntry({
    id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
    timestamp: new Date().toISOString(),
    aloKeyId: req.aloKeyId,
    aloKeyName: req.aloKeyName,
    projectScope: req.projectScope,
    comboId: matchedCombo?.id,
    provider: targets[0]?.provider || "unknown",
    model: req.model,
    protocol: req.protocol,
    serviceKind: req.serviceKind || matchedCombo?.serviceKind || "chat",
    status: "error",
    latencyMs: totalLatency,
    inputTokens: 0,
    outputTokens: 0,
    tokenSource: "estimated",
    tokensSaved: compressed.tokensSaved,
    estimatedCostUsd: 0,
    savedCostUsd: 0,
    compressionMode,
    failoverAttempts,
    attempts: trace,
    errorMessage: lastError
  });

  return {
    success: false,
    id: `chatcmpl-${crypto.randomBytes(8).toString("hex")}`,
    model: req.model,
    provider: targets[0]?.provider || "unknown",
    comboId: matchedCombo?.id,
    content: "",
    inputTokens: 0,
    outputTokens: 0,
    tokenSource: "estimated",
    tokensSaved: compressed.tokensSaved,
    savingsPercent: compressed.savingsPercent,
    latencyMs: totalLatency,
    estimatedCostUsd: 0,
    savedCostUsd: 0,
    failoverAttempts,
    trace,
    error: lastError,
    statusCode: 502
  };
}
