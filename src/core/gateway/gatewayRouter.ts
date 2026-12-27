import express from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  AloKeyScope,
  CompressionMode,
  ProxyPoolNode,
  SmartCombo
} from "../../types";
import {
  appendAuditLog,
  clearQuotaLedger,
  createAloApiKey,
  deleteAloApiKey,
  deleteProviderAccount,
  deleteProxyNode,
  deleteSmartCombo,
  getCandidateAccountsForProvider,
  getPublicGatewaySnapshot,
  getVideoJob,
  loadGatewayStore,
  recordQuotaLedgerEntry,
  redactSecretsInText,
  resetAccountCooldown,
  revokeAloApiKey,
  toggleAloApiKey,
  updateTunnelConfig,
  upsertProviderAccount,
  upsertProxyNode,
  upsertSmartCombo,
  upsertVideoJob,
  verifyAloApiKey
} from "./gatewayStore";
import {
  deleteCustomProviderPlugin,
  getProviderRegistry,
  registerCustomProviderPlugin,
  setProviderEnabled
} from "./providerRegistry";
import {
  executeGatewayChat,
  isSafeUpstreamUrl,
  verifyAccountConnection
} from "./gatewayEngine";
import { checkUpstreamUrl } from "../security/ssrf";
import { outboundFetch } from "../security/outboundTransport";
import { LOCAL_AI_PROVIDERS, OUTBOUND_LIMITS } from "../security/securityPolicy";
import { requireAdminOrSession } from "../security/auth";
import { readVaultKey, readVaultKeys } from "../security/credentialVault";
import { wrapAsyncRoutes } from "../utils/asyncRoute";
import {
  formatAnthropicResponse,
  formatGeminiResponse,
  formatOpenAiResponse,
  normalizeAnthropicRequest,
  normalizeGeminiRequest,
  normalizeOpenAiRequest
} from "./translator";

const keyRpmBuckets = new Map<string, { count: number; resetAt: number }>();

function extractIncomingAloKey(req: express.Request): string {
  const auth = req.headers.authorization;
  if (auth && typeof auth === "string") {
    if (auth.toLowerCase().startsWith("bearer ")) {
      return auth.slice(7).trim();
    }
    return auth.trim();
  }
  const xApiKey = req.headers["x-api-key"] || req.headers["x-goog-api-key"];
  if (typeof xApiKey === "string") return xApiKey.trim();
  // Deliberately NOT accepting ?key=... : query strings land in proxy access logs
  // and our own audit log, which would persist live credentials in plaintext.
  return "";
}

/**
 * Single authoritative image-generation model id.
 * "gemini-3.1-flash-image-preview" never existed; Google's current published
 * image model is imagen-3.0-generate-002 (and gemini-2.0-flash-preview-image-generation
 * on the Gemini API). Keep one constant so the request and the ledger can never drift.
 */
const IMAGE_GEN_MODEL_ID = "imagen-3.0-generate-002";

/** DNS-aware URL gate for control-plane inputs (accounts, proxies, plugins). */
// Providers whose base URLs are legitimately local (loopback / RFC1918):
// explicitly authorized local-AI integrations. Every other provider's
// baseUrl must be a public address — no blanket allowPrivate:true on this
// control plane (Phase 4).
// LOCAL_AI_PROVIDERS now lives in securityPolicy.ts (single source of truth).

async function rejectUnsafeUrl(url: string, allowPrivate = false): Promise<string | null> {
  const result = await checkUpstreamUrl(url, { allowPrivate, allowHttp: true });
  return result.ok ? null : result.reason || "Unsafe or invalid URL";
}

function authenticateV1(
  req: express.Request,
  res: express.Response,
  requiredScope?: AloKeyScope,
  requestedModel?: string
) {
  const rawKey = extractIncomingAloKey(req);
  const check = verifyAloApiKey(rawKey, requiredScope, requestedModel);
  if (!check.valid || !check.key) {
    const status = check.statusCode || 401;
    res.status(status).json({
      error: {
        message: check.error || "Unauthorized ALO API Key",
        type: status === 403 ? "permission_error" : "authentication_error",
        code: status === 403 ? "alo_key_restricted" : "invalid_alo_api_key"
      }
    });
    return null;
  }

  // Enforce per-key RPM limit (prune expired buckets to bound memory)
  const now = Date.now();
  if (keyRpmBuckets.size > 5000) {
    for (const [keyId, b] of keyRpmBuckets) {
      if (now > b.resetAt) keyRpmBuckets.delete(keyId);
    }
  }
  const bucket = keyRpmBuckets.get(check.key.id);
  if (!bucket || now > bucket.resetAt) {
    keyRpmBuckets.set(check.key.id, { count: 1, resetAt: now + 60_000 });
  } else {
    bucket.count += 1;
    if (bucket.count > check.key.rpmLimit) {
      res.status(429).json({
        error: {
          message: `ALO API Key "${check.key.name}" exceeded ${check.key.rpmLimit} RPM limit.`,
          type: "rate_limit_error",
          code: "alo_rpm_exceeded"
        }
      });
      return null;
    }
  }

  return check.key;
}

export function createUnifiedGatewayV1Router() {
  const router = express.Router();

  // 1. Unified OpenAI-compatible /v1/models (Stable Aliases + Smart Combos + Discovered Models)
  router.get("/models", async (req, res) => {
    const aloKey = authenticateV1(req, res);
    if (!aloKey) return;

    const snap = getPublicGatewaySnapshot();
    const comboEntries = snap.combos
      .filter((c) => c.isActive)
      .map((c) => ({
        id: c.id,
        object: "model",
        created: Math.floor(new Date(c.createdAt).getTime() / 1000) || 1700000000,
        owned_by: c.isStableAlias ? "alo-stable-alias" : "alo-smart-combo",
        alo_meta: {
          type: c.isStableAlias ? "stable_alias" : "smart_combo",
          serviceKind: c.serviceKind,
          compression: c.compression,
          targetsCount: c.targets.length
        }
      }));

    const seenTargets = new Set<string>(comboEntries.map((c) => c.id));
    const discoveredAndTargetModels: Array<{ id: string; object: string; created: number; owned_by: string }> = [];

    for (const c of snap.combos) {
      for (const t of c.targets) {
        const key = `${t.provider}:${t.model}`;
        if (!seenTargets.has(key)) {
          seenTargets.add(key);
          discoveredAndTargetModels.push({
            id: key,
            object: "model",
            created: 1700000000,
            owned_by: t.provider
          });
        }
      }
    }

    for (const acct of snap.accounts) {
      if (!acct.isActive || !acct.discoveredModels?.length) continue;
      for (const m of acct.discoveredModels.slice(0, 40)) {
        const qualified = `${acct.provider}:${m}`;
        if (!seenTargets.has(qualified)) {
          seenTargets.add(qualified);
          discoveredAndTargetModels.push({
            id: qualified,
            object: "model",
            created: 1700000000,
            owned_by: acct.provider
          });
        }
      }
    }

    return res.json({
      object: "list",
      data: [...comboEntries, ...discoveredAndTargetModels]
    });
  });

  // 2. Unified OpenAI-compatible /v1/chat/completions
  router.post("/chat/completions", async (req, res) => {
    const normalized = normalizeOpenAiRequest(req.body);
    const aloKey = authenticateV1(req, res, "chat", normalized.model);
    if (!aloKey) return;

    if (!normalized.messages.length) {
      return res.status(400).json({
        error: { message: "messages array is required", type: "invalid_request_error" }
      });
    }

    const headerCompression = req.headers["x-alo-compression"];
    const compression = (
      typeof headerCompression === "string" ? headerCompression : normalized.compression
    ) as CompressionMode | undefined;

    const result = await executeGatewayChat({
      model: normalized.model,
      messages: normalized.messages,
      temperature: normalized.temperature,
      maxTokens: normalized.max_tokens,
      compression,
      protocol: "openai",
      serviceKind: "chat",
      aloKeyId: aloKey.id,
      aloKeyName: aloKey.name,
      projectScope: aloKey.projectScope
    });

    if (!result.success) {
      return res.status(result.statusCode || 502).json({
        error: {
          message: result.error || "Gateway execution failed",
          type: "gateway_error",
          alo_trace: result.trace
        }
      });
    }

    if (normalized.stream) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const chunkSize = 48;
      for (let i = 0; i < result.content.length; i += chunkSize) {
        const piece = result.content.slice(i, i + chunkSize);
        const chunk = {
          id: result.id,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: result.model,
          choices: [{ index: 0, delta: { content: piece }, finish_reason: null }]
        };
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      }

      const finalChunk = {
        id: result.id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: result.model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: {
          prompt_tokens: result.inputTokens,
          completion_tokens: result.outputTokens,
          total_tokens: result.inputTokens + result.outputTokens
        }
      };
      res.write(`data: ${JSON.stringify(finalChunk)}\n\n`);
      res.write("data: [DONE]\n\n");
      return res.end();
    }

    return res.json(
      formatOpenAiResponse({
        id: result.id,
        model: result.model,
        content: result.content,
        reasoning: result.reasoning,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        aloMeta: {
          provider: result.provider,
          accountLabel: result.accountLabel,
          comboId: result.comboId,
          tokenSource: result.tokenSource,
          tokensSaved: result.tokensSaved,
          savingsPercent: result.savingsPercent,
          latencyMs: result.latencyMs,
          failoverAttempts: result.failoverAttempts
        }
      })
    );
  });

  // 3. Anthropic Messages API Translator (/v1/messages)
  router.post("/messages", async (req, res) => {
    const normalized = normalizeAnthropicRequest(req.body);
    const aloKey = authenticateV1(req, res, "chat", normalized.model);
    if (!aloKey) return;

    if (!normalized.messages.length) {
      return res.status(400).json({
        type: "error",
        error: { type: "invalid_request_error", message: "messages array is required" }
      });
    }

    const result = await executeGatewayChat({
      model: normalized.model,
      messages: normalized.messages,
      temperature: normalized.temperature,
      maxTokens: normalized.max_tokens,
      protocol: "anthropic",
      serviceKind: "chat",
      aloKeyId: aloKey.id,
      aloKeyName: aloKey.name,
      projectScope: aloKey.projectScope
    });

    if (!result.success) {
      return res.status(result.statusCode || 502).json({
        type: "error",
        error: { type: "api_error", message: result.error || "ALO Gateway failover exhausted" }
      });
    }

    if (normalized.stream) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const msgId = result.id.replace(/^chatcmpl-/, "msg_");
      res.write(
        `event: message_start\ndata: ${JSON.stringify({
          type: "message_start",
          message: {
            id: msgId,
            type: "message",
            role: "assistant",
            model: result.model,
            content: [],
            usage: { input_tokens: result.inputTokens, output_tokens: 0 }
          }
        })}\n\n`
      );
      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" }
        })}\n\n`
      );
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: result.content }
        })}\n\n`
      );
      res.write(`event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`);
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: result.outputTokens }
        })}\n\n`
      );
      res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
      return res.end();
    }

    return res.json(
      formatAnthropicResponse({
        id: result.id,
        model: result.model,
        content: result.content,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens
      })
    );
  });

  // 4. Google Gemini REST API Translator (/v1/gemini/:modelAndAction)
  router.post("/gemini/:modelAndAction", async (req, res) => {
    const rawParam = req.params.modelAndAction || "alo-auto";
    const modelName = rawParam.split(":")[0] || "alo-auto";
    const normalized = normalizeGeminiRequest(modelName, req.body);
    const aloKey = authenticateV1(req, res, "chat", normalized.model);
    if (!aloKey) return;

    const result = await executeGatewayChat({
      model: normalized.model,
      messages: normalized.messages,
      temperature: normalized.temperature,
      maxTokens: normalized.max_tokens,
      protocol: "gemini",
      serviceKind: "chat",
      aloKeyId: aloKey.id,
      aloKeyName: aloKey.name,
      projectScope: aloKey.projectScope
    });

    if (!result.success) {
      return res.status(result.statusCode || 502).json({
        error: { code: result.statusCode || 502, message: result.error || "Gemini translator error" }
      });
    }

    return res.json(
      formatGeminiResponse({
        content: result.content,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens
      })
    );
  });

  // 5. Unified Embeddings (/v1/embeddings)
  router.post("/embeddings", async (req, res) => {
    const { input, model = "text-embedding-3-small" } = req.body || {};
    const aloKey = authenticateV1(req, res, "embeddings", model);
    if (!aloKey) return;

    if (!input) {
      return res.status(400).json({ error: { message: "input is required" } });
    }

    const startTime = Date.now();
    const openaiCandidates = await getCandidateAccountsForProvider("openai", "priority_failover");
    const openrouterCandidates = await getCandidateAccountsForProvider("openrouter", "priority_failover");
    const geminiCandidates = await getCandidateAccountsForProvider("google", "priority_failover");

    for (const c of [
      ...openaiCandidates.map((x) => ({ ...x, prov: "openai", url: "https://api.openai.com/v1/embeddings" })),
      ...openrouterCandidates.map((x) => ({ ...x, prov: "openrouter", url: "https://openrouter.ai/api/v1/embeddings" }))
    ]) {
      if (!c.apiKey) continue;
      try {
        const r = await outboundFetch(c.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${c.apiKey}`
          },
          body: JSON.stringify({ model, input }),
          timeoutMs: 20000
        });
        if (r.ok) {
          const data = await r.json();
          const hasTokens = typeof data?.usage?.prompt_tokens === "number" || typeof data?.usage?.total_tokens === "number";
          const tokens = data?.usage?.total_tokens || 64;
          await recordQuotaLedgerEntry({
            id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
            timestamp: new Date().toISOString(),
            aloKeyId: aloKey.id,
            aloKeyName: aloKey.name,
            projectScope: aloKey.projectScope,
            provider: c.prov,
            accountId: c.account?.id,
            accountLabel: c.account?.label,
            model,
            protocol: "openai",
            serviceKind: "embeddings",
            status: "success",
            latencyMs: Date.now() - startTime,
            inputTokens: tokens,
            outputTokens: 0,
            tokenSource: hasTokens ? "provider_reported" : "estimated",
            tokensSaved: 0,
            estimatedCostUsd: 0.00001,
            savedCostUsd: 0,
            compressionMode: "off",
            failoverAttempts: 0
          });
          return res.json(data);
        }
      } catch {}
    }

    // Fallback to Gemini text-embedding-004 if Google account is available
    const gemKey = geminiCandidates[0]?.apiKey;
    if (gemKey) {
      try {
        const { GoogleGenAI } = await import("@google/genai");
        const ai = new GoogleGenAI({ apiKey: gemKey, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
        const texts = Array.isArray(input) ? input.map(String) : [String(input)];
        const vectors: Array<{ object: "embedding"; index: number; embedding: number[] }> = [];
        for (let i = 0; i < texts.length; i++) {
          const embRes = await ai.models.embedContent({
            model: model.includes("embedding") && !model.includes("text-embedding-3") ? model : "text-embedding-004",
            contents: texts[i]
          });
          vectors.push({
            object: "embedding",
            index: i,
            embedding: embRes.embeddings?.[0]?.values || []
          });
        }
        const estTokens = Math.max(8, Math.ceil(texts.join(" ").length / 4));
        await recordQuotaLedgerEntry({
          id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
          timestamp: new Date().toISOString(),
          aloKeyId: aloKey.id,
          aloKeyName: aloKey.name,
          projectScope: aloKey.projectScope,
          provider: "google",
          accountId: geminiCandidates[0]?.account?.id,
          accountLabel: geminiCandidates[0]?.account?.label || "Google Gemini",
          model: "text-embedding-004",
          protocol: "openai",
          serviceKind: "embeddings",
          status: "success",
          latencyMs: Date.now() - startTime,
          inputTokens: estTokens,
          outputTokens: 0,
          tokenSource: "estimated",
          tokensSaved: 0,
          estimatedCostUsd: 0,
          savedCostUsd: 0.00001,
          compressionMode: "off",
          failoverAttempts: 0
        });
        return res.json({
          object: "list",
          data: vectors,
          model: "text-embedding-004",
          usage: { prompt_tokens: estTokens, total_tokens: estTokens }
        });
      } catch (err: any) {
        return res.status(502).json({
          error: { message: redactSecretsInText(err?.message || "Gemini embeddings failed") }
        });
      }
    }

    return res.status(502).json({
      error: { message: "No authorized OpenAI, OpenRouter, or Google account available for /v1/embeddings." }
    });
  });

  // 6. Unified Image Generation (/v1/images/generations)
  router.post("/images/generations", async (req, res) => {
    const { prompt, model = "alo-image" } = req.body || {};
    const aloKey = authenticateV1(req, res, "image", model);
    if (!aloKey) return;

    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: { message: "prompt string is required" } });
    }

    const startTime = Date.now();
    const googleCandidates = await getCandidateAccountsForProvider("google", "priority_failover");
    const apiKey = googleCandidates[0]?.apiKey || "";
    if (!apiKey) {
      return res.status(502).json({
        error: { message: "Add an enabled Google Gemini account in Multi-Account Pool to run /v1/images/generations." }
      });
    }

    try {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
      const response = await ai.models.generateContent({
        model: IMAGE_GEN_MODEL_ID,
        contents: prompt
      });
      const imgPart = response?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData);
      if (!imgPart?.inlineData?.data) {
        return res.status(502).json({ error: { message: "Image synthesis returned no image payload." } });
      }

      const inTok = response.usageMetadata?.promptTokenCount;
      const outTok = response.usageMetadata?.candidatesTokenCount;
      const tokenSource = typeof inTok === "number" && typeof outTok === "number" ? "provider_reported" : "estimated";

      await recordQuotaLedgerEntry({
        id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
        timestamp: new Date().toISOString(),
        aloKeyId: aloKey.id,
        aloKeyName: aloKey.name,
        projectScope: aloKey.projectScope,
        comboId: model === "alo-image" ? "alo-image" : undefined,
        provider: "google",
        accountId: googleCandidates[0]?.account?.id,
        accountLabel: googleCandidates[0]?.account?.label || "Google Gemini",
        model: IMAGE_GEN_MODEL_ID,
        protocol: "openai",
        serviceKind: "image",
        status: "success",
        latencyMs: Date.now() - startTime,
        inputTokens: typeof inTok === "number" ? inTok : Math.ceil(prompt.length / 4),
        outputTokens: typeof outTok === "number" ? outTok : 258,
        tokenSource,
        tokensSaved: 0,
        estimatedCostUsd: 0,
        savedCostUsd: 0.04,
        compressionMode: "off",
        failoverAttempts: 0
      });

      return res.json({
        created: Math.floor(Date.now() / 1000),
        data: [
          {
            b64_json: imgPart.inlineData.data,
            mime_type: imgPart.inlineData.mimeType || "image/png"
          }
        ]
      });
    } catch (err: any) {
      return res.status(500).json({ error: { message: redactSecretsInText(err?.message || "Image generation failed") } });
    }
  });

  // 7. Unified Async Video Generation (/v1/videos/generations + polling)
  router.post("/videos/generations", async (req, res) => {
    const { prompt, model = "alo-video" } = req.body || {};
    const aloKey = authenticateV1(req, res, "video", model);
    if (!aloKey) return;

    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: { message: "prompt string is required" } });
    }

    const googleCandidates = await getCandidateAccountsForProvider("google", "priority_failover");
    const apiKey = googleCandidates[0]?.apiKey || "";
    if (!apiKey) {
      return res.status(502).json({
        error: { message: "No authorized Google Veo video provider account available." }
      });
    }

    const jobId = `vid_${crypto.randomBytes(6).toString("hex")}`;
    const nowIso = new Date().toISOString();

    try {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
      const targetModel = model === "alo-video" ? "veo-2.0-generate-001" : model;
      const operation = await ai.models.generateVideos({
        model: targetModel,
        prompt
      });

      const job = await upsertVideoJob({
        id: jobId,
        status: operation?.done ? "succeeded" : "processing",
        model: targetModel,
        provider: "google",
        prompt,
        createdAt: nowIso,
        updatedAt: nowIso,
        operationName: operation?.name,
        videoUrl: operation?.response?.generatedVideos?.[0]?.video?.uri
      });

      await recordQuotaLedgerEntry({
        id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
        timestamp: nowIso,
        aloKeyId: aloKey.id,
        aloKeyName: aloKey.name,
        projectScope: aloKey.projectScope,
        comboId: model === "alo-video" ? "alo-video" : undefined,
        provider: "google",
        accountId: googleCandidates[0]?.account?.id,
        accountLabel: googleCandidates[0]?.account?.label || "Google Gemini",
        model: targetModel,
        protocol: "openai",
        serviceKind: "video",
        status: "success",
        latencyMs: 350,
        inputTokens: Math.ceil(prompt.length / 4),
        outputTokens: 0,
        tokenSource: "estimated",
        tokensSaved: 0,
        estimatedCostUsd: 0,
        savedCostUsd: 0,
        compressionMode: "off",
        failoverAttempts: 0
      });

      return res.status(202).json(job);
    } catch (err: any) {
      const errMsg = redactSecretsInText(err?.message || "Video generation job submission failed");
      const failedJob = await upsertVideoJob({
        id: jobId,
        status: "failed",
        model,
        provider: "google",
        prompt,
        createdAt: nowIso,
        updatedAt: nowIso,
        error: errMsg
      });
      return res.status(502).json({ error: { message: errMsg, job: failedJob } });
    }
  });

  router.get("/videos/generations/:jobId", async (req, res) => {
    const aloKey = authenticateV1(req, res, "video");
    if (!aloKey) return;

    const job = getVideoJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: { message: "Video job not found." } });
    }

    if (job.status === "processing" && job.operationName) {
      const googleCandidates = await getCandidateAccountsForProvider("google", "priority_failover");
      const apiKey = googleCandidates[0]?.apiKey || "";
      if (apiKey) {
        try {
          const r = await outboundFetch(`https://generativelanguage.googleapis.com/v1beta/${job.operationName}`, {
            headers: { "x-goog-api-key": apiKey },
            timeoutMs: 10000
          });
          if (r.ok) {
            const op = await r.json();
            if (op.done) {
              const updated = await upsertVideoJob({
                ...job,
                status: op.error ? "failed" : "succeeded",
                updatedAt: new Date().toISOString(),
                error: op.error?.message,
                videoUrl: op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
              });
              return res.json(updated);
            }
          }
        } catch {}
      }
    }

    return res.json(job);
  });

  // 8. Unified Audio TTS (/v1/audio/speech)
  router.post("/audio/speech", async (req, res) => {
    const { input, voice = "alloy", model = "tts-1" } = req.body || {};
    const aloKey = authenticateV1(req, res, "audio", model);
    if (!aloKey) return;

    if (!input || typeof input !== "string") {
      return res.status(400).json({ error: { message: "input string is required" } });
    }

    const startTime = Date.now();
    const openaiAcct = await getCandidateAccountsForProvider("openai", "priority_failover")[0];
    if (openaiAcct?.apiKey) {
      try {
        const r = await outboundFetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${openaiAcct.apiKey}` },
          body: JSON.stringify({ model, input, voice }),
          timeoutMs: 25000
        });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          await recordQuotaLedgerEntry({
            id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
            timestamp: new Date().toISOString(),
            aloKeyId: aloKey.id,
            aloKeyName: aloKey.name,
            projectScope: aloKey.projectScope,
            provider: "openai",
            accountId: openaiAcct.account?.id,
            accountLabel: openaiAcct.account?.label,
            model,
            protocol: "openai",
            serviceKind: "tts",
            status: "success",
            latencyMs: Date.now() - startTime,
            inputTokens: Math.ceil(input.length / 4),
            outputTokens: 64,
            tokenSource: "estimated",
            tokensSaved: 0,
            estimatedCostUsd: 0.002,
            savedCostUsd: 0,
            compressionMode: "off",
            failoverAttempts: 0
          });
          res.setHeader("Content-Type", "audio/mpeg");
          return res.send(buf);
        }
      } catch {}
    }

    return res.status(502).json({
      error: { message: "Add an OpenAI account in Multi-Account Pool to synthesize /v1/audio/speech." }
    });
  });

  // 9. Unified Audio STT (/v1/audio/transcriptions)
  router.post("/audio/transcriptions", async (req, res) => {
    const { audio_base64, mime_type = "audio/mp3", model = "alo-audio", language } = req.body || {};
    const aloKey = authenticateV1(req, res, "audio", model);
    if (!aloKey) return;

    if (!audio_base64 || typeof audio_base64 !== "string") {
      return res.status(400).json({ error: { message: "audio_base64 string is required" } });
    }

    const startTime = Date.now();
    const googleAcct = await getCandidateAccountsForProvider("google", "priority_failover")[0];
    if (googleAcct?.apiKey) {
      try {
        const { GoogleGenAI } = await import("@google/genai");
        const ai = new GoogleGenAI({ apiKey: googleAcct.apiKey, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
        const cleanB64 = audio_base64.replace(/^data:[^;]+;base64,/, "");
        const prompt = language
          ? `Transcribe this audio verbatim in ${language}. Return only the transcript.`
          : "Transcribe this audio verbatim. Return only the transcript.";

        const resp = await ai.models.generateContent({
          model: "gemini-2.0-flash",
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { data: cleanB64, mimeType: mime_type } },
                { text: prompt }
              ]
            }
          ]
        });

        const transcript = resp.text || "";
        const inTok = resp.usageMetadata?.promptTokenCount;
        const outTok = resp.usageMetadata?.candidatesTokenCount;

        await recordQuotaLedgerEntry({
          id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
          timestamp: new Date().toISOString(),
          aloKeyId: aloKey.id,
          aloKeyName: aloKey.name,
          projectScope: aloKey.projectScope,
          comboId: model === "alo-audio" ? "alo-audio" : undefined,
          provider: "google",
          accountId: googleAcct.account?.id,
          accountLabel: googleAcct.account?.label || "Google Gemini",
          model: "gemini-2.0-flash",
          protocol: "openai",
          serviceKind: "stt",
          status: "success",
          latencyMs: Date.now() - startTime,
          inputTokens: typeof inTok === "number" ? inTok : 120,
          outputTokens: typeof outTok === "number" ? outTok : Math.ceil(transcript.length / 4),
          tokenSource: typeof inTok === "number" && typeof outTok === "number" ? "provider_reported" : "estimated",
          tokensSaved: 0,
          estimatedCostUsd: 0,
          savedCostUsd: 0.006,
          compressionMode: "off",
          failoverAttempts: 0
        });

        return res.json({ text: transcript, provider: "google", model: "gemini-2.0-flash" });
      } catch (err: any) {
        return res.status(502).json({ error: { message: redactSecretsInText(err?.message || "Transcription failed") } });
      }
    }

    return res.status(502).json({
      error: { message: "No authorized Google or Groq/OpenAI account available for /v1/audio/transcriptions." }
    });
  });

  // 10. Unified Web Search & Web Fetch Tools (/v1/tools/web-search & /v1/tools/web-fetch)
  router.post("/tools/web-search", async (req, res) => {
    const aloKey = authenticateV1(req, res, "tools");
    if (!aloKey) return;
    const { query } = req.body || {};
    if (!query || typeof query !== "string") {
      return res.status(400).json({ error: { message: "query string is required" } });
    }

    const startTime = Date.now();
    try {
      const { getToolRegistry } = await import("../tools/toolRegistry");
      const registry = await getToolRegistry();
      const result = await registry["web_search_tool"].run({ query });
      await recordQuotaLedgerEntry({
        id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
        timestamp: new Date().toISOString(),
        aloKeyId: aloKey.id,
        aloKeyName: aloKey.name,
        projectScope: aloKey.projectScope,
        provider: "alo-tools",
        model: "web_search_tool",
        protocol: "openai",
        serviceKind: "web_search",
        status: "success",
        latencyMs: Date.now() - startTime,
        inputTokens: Math.ceil(query.length / 4),
        outputTokens: 120,
        tokenSource: "estimated",
        tokensSaved: 0,
        estimatedCostUsd: 0,
        savedCostUsd: 0.005,
        compressionMode: "off",
        failoverAttempts: 0
      });
      return res.json({ success: true, query, ...result });
    } catch (err: any) {
      return res.status(500).json({ error: { message: err?.message || "Web search failed" } });
    }
  });

  router.post("/tools/web-fetch", async (req, res) => {
    const aloKey = authenticateV1(req, res, "tools");
    if (!aloKey) return;
    const { url } = req.body || {};
    if (!url || typeof url !== "string") {
      return res.status(400).json({ error: { message: "A valid public http/https url is required" } });
    }
    // web-fetch is a server-side fetch: private/loopback targets must be rejected.
    const unsafeFetch = await checkUpstreamUrl(url, { allowPrivate: false, allowHttp: true });
    if (!unsafeFetch.ok) {
      return res.status(400).json({ error: { message: `Refused url: ${unsafeFetch.reason}` } });
    }

    const startTime = Date.now();
    try {
      const { getToolRegistry } = await import("../tools/toolRegistry");
      const registry = await getToolRegistry();
      const result = await registry["browse_url_tool"].run({ url });
      await recordQuotaLedgerEntry({
        id: `ldg-${crypto.randomBytes(5).toString("hex")}`,
        timestamp: new Date().toISOString(),
        aloKeyId: aloKey.id,
        aloKeyName: aloKey.name,
        projectScope: aloKey.projectScope,
        provider: "alo-tools",
        model: "browse_url_tool",
        protocol: "openai",
        serviceKind: "web_fetch",
        status: "success",
        latencyMs: Date.now() - startTime,
        inputTokens: 20,
        outputTokens: 250,
        tokenSource: "estimated",
        tokensSaved: 0,
        estimatedCostUsd: 0,
        savedCostUsd: 0.003,
        compressionMode: "off",
        failoverAttempts: 0
      });
      return res.json({ success: true, url, ...result });
    } catch (err: any) {
      return res.status(500).json({ error: { message: err?.message || "Web fetch failed" } });
    }
  });

  // Phase 2: every handler above now funnels rejections to the centralised
  // error middleware (idempotent; covers handlers that predate the wrapper).
  wrapAsyncRoutes(router);
  return router;
}

export function createGatewayControlRouter() {
  const router = express.Router();

  // Control plane is admin-only. Every route below mutates or exposes provider
  // credentials, so the guard is applied to the whole router instead of
  // per-route (a forgotten route would otherwise be an open door).
  // The control plane accepts the admin token OR an authenticated console
  // session. Both prove control of ALO_ADMIN_TOKEN: the session cookie is an
  // HMAC of the admin token with a 12h expiry, so it is not a weaker class of
  // credential, and it is HttpOnly + SameSite=Strict (not reachable from JS or
  // cross-site requests). Requiring the raw header instead would only force the
  // browser to keep the token in the page.
  router.use(requireAdminOrSession);

  router.get("/state", async (_req, res) => {
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // Central Provider Registry & Custom Plugins
  router.get("/registry", async (_req, res) => {
    return res.json({ success: true, providers: getProviderRegistry() });
  });

  router.post("/registry", async (req, res) => {
    const { id, name, defaultBaseUrl, modelsEndpoint, capabilities, officialRestrictions, freeTierSummary, sampleModels } =
      req.body || {};
    if (!id || !defaultBaseUrl || typeof id !== "string" || typeof defaultBaseUrl !== "string") {
      return res.status(400).json({ success: false, error: "Provider id and defaultBaseUrl are required." });
    }
    const unsafePlugin = await rejectUnsafeUrl(defaultBaseUrl);
    if (unsafePlugin) {
      return res.status(400).json({ success: false, error: `Unsafe defaultBaseUrl: ${unsafePlugin}` });
    }
    const plugin = await registerCustomProviderPlugin({
      id,
      name: name || id.toUpperCase(),
      defaultBaseUrl,
      modelsEndpoint,
      capabilities,
      officialRestrictions,
      freeTierSummary,
      sampleModels
    });
    await appendAuditLog({
      action: "provider.register",
      actor: "admin",
      targetType: "provider",
      targetId: plugin.id,
      summary: `Registered provider plugin "${plugin.name}" (${plugin.id}) -> ${plugin.defaultBaseUrl}`,
      status: "ok"
    });
    return res.json({ success: true, provider: plugin, state: getPublicGatewaySnapshot() });
  });

  router.patch("/registry/:id/toggle", async (req, res) => {
    const { enabled } = req.body || {};
    const current = getProviderRegistry().find((p) => p.id.toLowerCase() === req.params.id.toLowerCase());
    if (!current) return res.status(404).json({ success: false, error: "Provider not found in registry." });
    const nextEnabled = typeof enabled === "boolean" ? enabled : !current.isEnabled;
    await setProviderEnabled(current.id, nextEnabled);
    await appendAuditLog({
      action: nextEnabled ? "provider.enable" : "provider.disable",
      actor: "admin",
      targetType: "provider",
      targetId: current.id,
      summary: `${nextEnabled ? "Enabled" : "Disabled"} provider "${current.name}" globally in Central Registry.`,
      status: "ok"
    });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  router.delete("/registry/:id", async (req, res) => {
    const ok = await deleteCustomProviderPlugin(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Custom provider plugin not found." });
    await appendAuditLog({
      action: "provider.delete",
      actor: "admin",
      targetType: "provider",
      targetId: req.params.id,
      summary: `Removed custom provider plugin "${req.params.id}".`,
      status: "ok"
    });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // ALO API Keys Management
  router.post("/keys", async (req, res) => {
    const { name, appLabel, projectScope, scopes, allowedModels, rpmLimit, dailyTokenQuota, budgetLimitUsd } =
      req.body || {};
    if (!name || typeof name !== "string") {
      return res.status(400).json({ success: false, error: "Key name is required." });
    }
    const created = await createAloApiKey({
      name,
      appLabel,
      projectScope,
      scopes,
      allowedModels,
      rpmLimit,
      dailyTokenQuota,
      budgetLimitUsd
    });
    return res.json({ success: true, ...created, state: getPublicGatewaySnapshot() });
  });

  router.patch("/keys/:id/toggle", async (req, res) => {
    const ok = await toggleAloApiKey(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Key not found or already revoked." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  router.post("/keys/:id/revoke", async (req, res) => {
    const ok = await revokeAloApiKey(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Key not found." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  router.delete("/keys/:id", async (req, res) => {
    const ok = await deleteAloApiKey(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Key not found." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // Multi-Account Provider Pool Management
  router.post("/accounts", async (req, res) => {
    const {
      id,
      provider,
      label,
      authType,
      secretKey,
      baseUrl,
      priority,
      weight,
      proxyPoolId,
      rpmLimit,
      dailyTokenQuota,
      quotaWindow,
      windowTokenQuota,
      expiresAt,
      isActive
    } = req.body || {};

    if (!provider || typeof provider !== "string") {
      return res.status(400).json({ success: false, error: "provider is required." });
    }
    if (baseUrl && typeof baseUrl === "string" && baseUrl.trim()) {
      const unsafeBase = await rejectUnsafeUrl(baseUrl.trim(), LOCAL_AI_PROVIDERS.has(String(provider)));
      if (unsafeBase) return res.status(400).json({ success: false, error: `Unsafe baseUrl: ${unsafeBase}` });
    }

    const account = await upsertProviderAccount({
      id,
      provider,
      label: label || `${provider} Account`,
      authType,
      secretKey,
      baseUrl,
      priority,
      weight,
      proxyPoolId,
      rpmLimit,
      dailyTokenQuota,
      quotaWindow: quotaWindow === "day" || quotaWindow === "week" || quotaWindow === "month" ? quotaWindow : undefined,
      windowTokenQuota,
      expiresAt,
      isActive
    });

    return res.json({ success: true, account, state: getPublicGatewaySnapshot() });
  });

  router.patch("/accounts/:id", async (req, res) => {
    const store = loadGatewayStore();
    const existing = store.accounts.find((a) => a.id === req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: "Account not found." });
    const { label, secretKey, baseUrl, priority, weight, rpmLimit, dailyTokenQuota, quotaWindow, windowTokenQuota, expiresAt, disabledReason, isActive } =
      req.body || {};
    if (baseUrl && typeof baseUrl === "string" && baseUrl.trim()) {
      const unsafeBase = await rejectUnsafeUrl(baseUrl.trim(), LOCAL_AI_PROVIDERS.has(String(existing.provider)));
      if (unsafeBase) return res.status(400).json({ success: false, error: `Unsafe baseUrl: ${unsafeBase}` });
    }
    const updated = await upsertProviderAccount({
      id: existing.id,
      provider: existing.provider,
      label: label || existing.label,
      secretKey,
      baseUrl,
      priority,
      weight,
      rpmLimit,
      dailyTokenQuota,
      quotaWindow: quotaWindow === "day" || quotaWindow === "week" || quotaWindow === "month" ? quotaWindow : undefined,
      windowTokenQuota,
      expiresAt,
      disabledReason,
      isActive
    });
    return res.json({ success: true, account: updated, state: getPublicGatewaySnapshot() });
  });

  router.post("/accounts/:id/verify", async (req, res) => {
    const verification = await verifyAccountConnection(req.params.id);
    return res.json({
      success: verification.ok,
      verification,
      state: getPublicGatewaySnapshot()
    });
  });

  router.post("/accounts/verify-all", async (_req, res) => {
    const store = loadGatewayStore();
    const results = await Promise.all(
      store.accounts.map(async (acct) => ({
        accountId: acct.id,
        provider: acct.provider,
        label: acct.label,
        ...(await verifyAccountConnection(acct.id))
      }))
    );
    return res.json({ success: true, results, state: getPublicGatewaySnapshot() });
  });

  router.post("/accounts/sync-browser", async (req, res) => {
    const { customProviders = [] } = req.body || {};
    // Credential isolation: the browser no longer holds vault keys, so the
    // request body is never a source of secrets. Read them server-side from
    // the encrypted vault instead (any `keys` field in the body is ignored).
    const keys = readVaultKeys();
    const snapBefore = getPublicGatewaySnapshot();
    let importedCount = 0;

    for (const [provider, rawVal] of Object.entries(keys as Record<string, string>)) {
      if (!rawVal || typeof rawVal !== "string" || !rawVal.trim()) continue;
      const val = rawVal.trim();
      const isUrlProvider = provider === "ollama" || provider === "lmstudio";
      const existing = snapBefore.accounts.find(
        (a) => a.provider.toLowerCase() === provider.toLowerCase() && a.label.startsWith("Browser Vault")
      );
      if (!existing) {
        await upsertProviderAccount({
          provider,
          label: `Browser Vault (${provider.toUpperCase()})`,
          authType: isUrlProvider ? "custom_gpu" : "api_key",
          secretKey: isUrlProvider ? "" : val,
          baseUrl: isUrlProvider ? val : undefined,
          priority: 1,
          weight: 100
        });
        importedCount++;
      }
    }

    if (Array.isArray(customProviders)) {
      for (const cp of customProviders) {
        if (!cp?.baseUrl) continue;
        // Custom providers are the operator's own GPU/local-AI integrations —
        // the explicit local-AI exception applies (metadata/link-local still blocked).
        if (await rejectUnsafeUrl(String(cp.baseUrl), true)) continue;
        const label = `GPU: ${cp.name || cp.modelId || "Custom"}`;
        const existing = snapBefore.accounts.find((a) => a.label === label);
        if (!existing) {
          await upsertProviderAccount({
            provider: "custom",
            label,
          authType: "custom_gpu",
          secretKey: readVaultKey(String(cp.id || "")) || cp.apiKey || "",
          baseUrl: cp.baseUrl,
            priority: 2,
            weight: 100
          });
          importedCount++;
        }
      }
    }

    return res.json({ success: true, importedCount, state: getPublicGatewaySnapshot() });
  });

  router.post("/accounts/:id/reset-cooldown", async (req, res) => {
    const ok = await resetAccountCooldown(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Account not found." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  router.delete("/accounts/:id", async (req, res) => {
    const ok = await deleteProviderAccount(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Account not found." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // Smart Combos & Stable Routing Aliases CRUD
  router.post("/combos", async (req, res) => {
    const combo = req.body as SmartCombo;
    if (!combo?.id || !combo?.name || !Array.isArray(combo.targets) || combo.targets.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Combo id, name, and at least one target are required."
      });
    }
    const saved = await upsertSmartCombo({
      id: combo.id,
      name: combo.name,
      description: combo.description || "Custom ALO Routing Alias",
      serviceKind: combo.serviceKind || "chat",
      strategy: combo.strategy || "priority_failover",
      compression: combo.compression || "rtk",
      loopGuard: combo.loopGuard !== false,
      allowPaidFallback: combo.allowPaidFallback !== false,
      targets: combo.targets,
      isBuiltIn: combo.isBuiltIn,
      isStableAlias: combo.isStableAlias,
      isActive: combo.isActive !== false
    });
    return res.json({ success: true, combo: saved, state: getPublicGatewaySnapshot() });
  });

  router.delete("/combos/:id", async (req, res) => {
    const decodedId = decodeURIComponent(req.params.id);
    const ok = await deleteSmartCombo(decodedId);
    if (!ok) return res.status(404).json({ success: false, error: "Combo not found." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // Proxy Pools & Sidecar Health Probes
  router.post("/proxies", async (req, res) => {
    const body = req.body as ProxyPoolNode;
    if (!body?.name || !body?.url || typeof body.url !== "string") {
      return res.status(400).json({ success: false, error: "Valid proxy name and URL are required." });
    }
    // Proxy nodes are public by default; a private/sidecar proxy requires the
    // operator to explicitly opt in with allowPrivate:true (Phase 4: no
    // blanket allowPrivate on public-facing control-plane routes).
    const unsafeProxy = await checkUpstreamUrl(body.url, {
      allowPrivate: (body as { allowPrivate?: boolean }).allowPrivate === true,
      allowHttp: true
    });
    if (!unsafeProxy.ok) {
      return res.status(400).json({ success: false, error: `Unsafe proxy URL: ${unsafeProxy.reason}` });
    }
    const saved = await upsertProxyNode({
      id: body.id || `proxy-${crypto.randomBytes(4).toString("hex")}`,
      name: body.name.trim(),
      url: body.url.trim().replace(/\/+$/, ""),
      protocol: body.protocol || "gateway_sidecar",
      region: body.region || "custom",
      healthy: Boolean(body.healthy),
      lastCheckedAt: body.lastCheckedAt,
      isActive: body.isActive !== false,
      // Persist the operator's private-space opt-in so probes enforce the
      // same policy that registration validated.
      allowPrivate: (body as { allowPrivate?: boolean }).allowPrivate === true
    });
    return res.json({ success: true, proxy: saved, state: getPublicGatewaySnapshot() });
  });

  router.post("/proxies/:id/probe", async (req, res) => {
    const store = loadGatewayStore();
    const proxy = store.proxies.find((p) => p.id === req.params.id);
    if (!proxy) return res.status(404).json({ success: false, error: "Proxy node not found." });
    const allowPrivate = proxy.allowPrivate === true;
    if (!isSafeUpstreamUrl(proxy.url, allowPrivate)) {
      return res.status(400).json({ success: false, error: "Unsafe proxy URL." });
    }

    const start = Date.now();
    const probeUrl = proxy.url.endsWith("/models")
      ? proxy.url
      : proxy.url.endsWith("/v1")
      ? `${proxy.url}/models`
      : `${proxy.url}/v1/models`;

    try {
      const r = await outboundFetch(probeUrl, {
        allowPrivate,
        allowHttp: true,
        timeoutMs: OUTBOUND_LIMITS.proxyProbeTimeoutMs
      });
      const probeOk = r.ok;
      await r.arrayBuffer().catch(() => new ArrayBuffer(0)); // drain so the socket closes promptly
      proxy.healthy = probeOk;
      proxy.latencyMs = Date.now() - start;
      proxy.lastCheckedAt = new Date().toISOString();
      await upsertProxyNode(proxy);
      return res.json({
        success: true,
        healthy: proxy.healthy,
        latencyMs: proxy.latencyMs,
        state: getPublicGatewaySnapshot()
      });
    } catch (err: any) {
      proxy.healthy = false;
      proxy.latencyMs = Date.now() - start;
      proxy.lastCheckedAt = new Date().toISOString();
      await upsertProxyNode(proxy);
      return res.json({ success: true, healthy: false, error: err?.message, state: getPublicGatewaySnapshot() });
    }
  });

  router.delete("/proxies/:id", async (req, res) => {
    const ok = await deleteProxyNode(req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: "Proxy node not found." });
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // Tunnel, MITM Bridge & Cloud Sync Config
  router.put("/tunnel", async (req, res) => {
    const tunnel = await updateTunnelConfig(req.body || {});
    return res.json({ success: true, tunnel, state: getPublicGatewaySnapshot() });
  });

  router.get("/export-bundle", async (_req, res) => {
    const snapshot = getPublicGatewaySnapshot();
    await updateTunnelConfig({ lastSyncedAt: new Date().toISOString() });
    return res.json({
      exportedAt: new Date().toISOString(),
      schema: "alo-unified-gateway-v2",
      canonicalBaseUrl: snapshot.canonicalBaseUrl,
      providers: snapshot.providers.filter((p) => !p.isBuiltIn),
      combos: snapshot.combos,
      proxies: snapshot.proxies,
      tunnel: snapshot.tunnel,
      accountsMetadata: snapshot.accounts.map(({ id, provider, label, authType, baseUrl, priority, weight }) => ({
        id,
        provider,
        label,
        authType,
        baseUrl,
        priority,
        weight
      }))
    });
  });

  router.get("/sdk", async (_req, res) => {
    const sdkPath = path.join(process.cwd(), "sdk", "alo-sdk.ts");
    if (!fs.existsSync(sdkPath)) {
      return res.status(404).json({ success: false, error: "SDK file not found." });
    }
    const code = fs.readFileSync(sdkPath, "utf-8");
    return res.json({ success: true, filename: "alo-sdk.ts", code });
  });

  router.get("/audit-logs", async (_req, res) => {
    const snap = getPublicGatewaySnapshot();
    return res.json({ success: true, auditLogs: snap.auditLogs });
  });

  // Gateway Live Playground
  router.post("/playground", async (req, res) => {
    const { model, prompt, systemPrompt, compression } = req.body || {};
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ success: false, error: "Prompt is required." });
    }

    const snap = getPublicGatewaySnapshot();
    const firstActiveKey = snap.keys.find((k) => k.isActive && !k.revokedAt);

    const messages = [];
    if (systemPrompt && typeof systemPrompt === "string" && systemPrompt.trim()) {
      messages.push({ role: "system" as const, content: systemPrompt.trim() });
    }
    messages.push({ role: "user" as const, content: prompt });

    const result = await executeGatewayChat({
      model: model || "alo-auto",
      messages,
      compression,
      protocol: "playground",
      serviceKind: "chat",
      aloKeyId: firstActiveKey?.id || "dashboard-playground",
      aloKeyName: firstActiveKey?.name || "ALO Dashboard Playground",
      projectScope: firstActiveKey?.projectScope || "admin-playground"
    });

    return res.json({
      ...result,
      state: getPublicGatewaySnapshot()
    });
  });

  router.delete("/ledger", async (_req, res) => {
    await clearQuotaLedger();
    return res.json({ success: true, state: getPublicGatewaySnapshot() });
  });

  // Phase 2: rejection capture for the whole control plane (idempotent).
  wrapAsyncRoutes(router);
  return router;
}
