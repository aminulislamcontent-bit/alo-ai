import { ModelInfo } from "../../types";
import { systemEvents } from "../utils/systemEvents";

export type TaskCategory = "coding" | "reasoning" | "creative" | "vision" | "simple_qa" | "long_context";

export interface RoutingResult {
  selectedModel: ModelInfo;
  fallbackModels: ModelInfo[];
  reason: string;
  category: TaskCategory;
  score: number;
}

export function classifyTask(content: string): TaskCategory {
  const lowerContent = content.toLowerCase();
  
  // Scoring signals
  const hasCodeBlock = content.includes("```");
  const hasCodingKeywords = /\b(const|function|class|import|def|struct|void|return|public|private|interface|type|api|endpoint|sql|database|db|frontend|backend)\b/.test(lowerContent);
  const codingTerms = ["code", "software", "debug", "error", "fix", "implement", "kod", "yazılım"];
  const isCoding = hasCodeBlock || hasCodingKeywords || codingTerms.some(term => lowerContent.includes(term));
  
  const reasoningTerms = ["why", "prove", "analyze", "logic", "think", "reason", "strategy", "plan", "step by step", "reasoning"];
  const isReasoning = reasoningTerms.some(term => lowerContent.includes(term)) || content.length > 500;
  
  const creativeTerms = ["story", "poem", "write", "blog", "creative", "script", "describe", "imagine"];
  const isCreative = creativeTerms.some(term => lowerContent.includes(term));
  
  const visionTerms = ["image", "picture", "photo", "drawing", "what do you see", "diagram"];
  const isVision = visionTerms.some(term => lowerContent.includes(term));

  if (isCoding) return "coding";
  if (isVision) return "vision";
  if (isReasoning) return "reasoning";
  if (isCreative) return "creative";
  if (content.length > 2000) return "long_context";
  
  return "simple_qa";
}

export function routeModel(
  content: string, 
  models: ModelInfo[], 
  options: { freeOnly?: boolean; hasKeys?: string[] } = {}
): RoutingResult | null {
  if (models.length === 0) return null;

  const category = classifyTask(content);
  const activeModels = models.filter(m => m.status !== "inactive" && m.status !== "deprecated");
  // Filter models based on criteria
  // No filtering applies here yet; keep the list as-is for the caller.
  const availableModels = activeModels.filter(() => true);

  // Filter by keys and free-only mode
  let candidates = availableModels.filter(m => {
    // Must have a key provided by user (unless it's a built-in or doesn't need key)
    let hasKey = options.hasKeys ? options.hasKeys.includes(m.provider) : true;
    if (!hasKey) {
      // If the user has configured keys for OTHER providers, prefer those.
      // But if there are no models with keys at all, allow all so we can recommend the best one.
      const anyAvailableWithKey = availableModels.some(model => options.hasKeys?.includes(model.provider));
      if (anyAvailableWithKey) {
        return false;
      }
    }
    
    if (options.freeOnly) {
      const idLower = m.id.toLowerCase();
      const nameLower = (m.displayName || "").toLowerCase();
      const isPricedZero = (m.pricing?.inputPer1M === 0 && m.pricing?.outputPer1M === 0);
      const isMarkedFree = m.isFree || idLower.includes("free") || nameLower.includes("free") || m.provider === "groq" || m.provider === "nvidia"; // Groq and Nvidia provide free models in some cases, or their pricing is 0
      return isPricedZero || isMarkedFree;
    }
    return true;
  });

  // Automatically select models ending with (free) or :free or marked as free if any available
  // Only if they actually chose freeOnly, or if we want to prefer free models anyway?
  // Let's NOT force free models on everyone if freeOnly is false.
  if (options.freeOnly) {
    const freeCandidates = candidates.filter(m => {
      const idLower = m.id.toLowerCase();
      const nameLower = (m.displayName || "").toLowerCase();
      return m.isFree || idLower.includes("free") || nameLower.includes("free") || (m.pricing?.inputPer1M === 0 && m.pricing?.outputPer1M === 0);
    });

    if (freeCandidates.length > 0) {
      candidates = freeCandidates;
    }
  }

  if (candidates.length === 0 && options.freeOnly) {
    // No free models found for this task
    return null; 
  }

  if (candidates.length === 0) return null;

  // Score models based on category suitability
  const scoredModels = candidates.map(model => {
    let score = 50; // Base score
    
    // Category match
    if (model.category?.includes(category as any)) score += 30;
    
    // Performance heuristics
    const modelLower = model.id.toLowerCase();
    if (category === "coding") {
      if (modelLower.includes("claude-3-5-sonnet") || modelLower.includes("gpt-4o")) score += 40;
      if (modelLower.includes("llama-3-1-405b") || modelLower.includes("deepseek-v3")) score += 35;
    } else if (category === "reasoning") {
      if (modelLower.includes("o1") || modelLower.includes("reasoner") || modelLower.includes("deepseek-r1")) score += 50;
      if (modelLower.includes("pro") || modelLower.includes("large")) score += 20;
    } else if (category === "long_context") {
      if (model.contextWindow >= 200000) score += 40;
    } else if (category === "vision") {
      if (model.category?.includes("vision" as any)) score += 50;
    }

    // Pricing/Cost consideration (Smart selection)
    if (!options.freeOnly) {
      if (model.isFree || model.id.toLowerCase().includes("free") || (model.pricing?.inputPer1M === 0 && model.pricing?.outputPer1M === 0)) {
        score += 20; // Bonus for free models to prioritize them if capabilities match
      } else {
        // Penalty for expensive models
        const costPer1M = (model.pricing?.inputPer1M || 0) + (model.pricing?.outputPer1M || 0);
        if (costPer1M > 30) score -= 15;
        else if (costPer1M > 10) score -= 5;
      }
    }

    return { model, score };
  });

  // Sort by score descending
  scoredModels.sort((a, b) => b.score - a.score);

  const selected = scoredModels[0].model;
  const fallbacks = scoredModels.slice(1, 4).map(s => s.model);

  let reason = "";
  switch(category) {
    case "coding": reason = `Coding task detected. Selected top coding ${options.freeOnly ? "free " : ""}model.`; break;
    case "reasoning": reason = `Deep reasoning task detected. Selected high-reasoning ${options.freeOnly ? "free " : ""}model.`; break;
    case "creative": reason = `Creative writing task. Selected expressive ${options.freeOnly ? "free " : ""}model.`; break;
    case "long_context": reason = `Long context input detected. Selected high-context ${options.freeOnly ? "free " : ""}model.`; break;
    case "vision": reason = `Visual analysis task detected. Selected vision-capable ${options.freeOnly ? "free " : ""}model.`; break;
    default: reason = `Selected best ${options.freeOnly ? "free " : ""}model for general chat.`;
  }

  const result: RoutingResult = {
    selectedModel: selected,
    fallbackModels: fallbacks,
    reason,
    category,
    score: scoredModels[0].score
  };

  systemEvents.emit("routing", `Router selected ${selected.displayName} (${category}).`, result);

  return result;
}

export function isModelFree(model: Pick<ModelInfo, "id" | "displayName" | "isFree" | "pricing" | "provider">): boolean {
  if (model.isFree) return true;
  const idLower = (model.id || "").toLowerCase();
  const nameLower = (model.displayName || "").toLowerCase();
  if (idLower === "openrouter/free" || idLower.includes(":free") || idLower.includes("/free") || nameLower.includes("(free)")) {
    return true;
  }
  if (model.provider === "ollama" || model.provider === "lmstudio") return true;
  if (model.pricing && model.pricing.inputPer1M === 0 && model.pricing.outputPer1M === 0 && model.provider === "openrouter") {
    return true;
  }
  if (model.provider === "nvidia" && (model.pricing?.inputPer1M ?? 0) === 0) return true;
  return false;
}

export interface CascadeQueueEntry {
  modelId: string;
  providerId: string;
  displayName: string;
  tier: "free" | "paid";
}

export function buildCascadeQueue(
  models: ModelInfo[],
  options: {
    hasKeys: string[];
    freeModelsQueue: string[];
    paidModelsQueue: string[];
    allowPaidFallback: boolean;
    cooldownMap?: Record<string, number>;
    preferredFirstModelId?: string;
  }
): CascadeQueueEntry[] {
  const now = Date.now();
  const cooldownMap = options.cooldownMap || {};
  const seen = new Set<string>();
  const result: CascadeQueueEntry[] = [];

  const canUseProvider = (providerId: string) => {
    if (providerId === "ollama" || providerId === "lmstudio") return options.hasKeys.includes(providerId);
    return options.hasKeys.length === 0 ? true : options.hasKeys.includes(providerId);
  };

  const pushModel = (model: ModelInfo, tierOverride?: "free" | "paid") => {
    if (!model || seen.has(model.id)) return;
    if (model.status === "inactive" || model.status === "deprecated") return;
    const cooledUntil = cooldownMap[model.id] || 0;
    if (cooledUntil > now) return;
    if (!canUseProvider(model.provider)) return;
    seen.add(model.id);
    const tier = tierOverride || (isModelFree(model) ? "free" : "paid");
    result.push({
      modelId: model.id,
      providerId: model.provider,
      displayName: model.displayName || model.id,
      tier
    });
  };

  if (options.preferredFirstModelId) {
    const preferred = models.find((m) => m.id === options.preferredFirstModelId);
    if (preferred) pushModel(preferred);
  }

  // Tier 1: Configured free queue
  for (const id of options.freeModelsQueue) {
    const found = models.find((m) => m.id === id);
    if (found) {
      pushModel(found, "free");
    } else if (!seen.has(id) && (cooldownMap[id] || 0) <= now) {
      const inferredProvider = id.includes("/") ? "openrouter" : id.startsWith("gemini") ? "google" : "openrouter";
      if (canUseProvider(inferredProvider)) {
        seen.add(id);
        result.push({ modelId: id, providerId: inferredProvider, displayName: id, tier: "free" });
      }
    }
  }

  // Auto-discovered active free models with configured keys
  for (const m of models) {
    if (isModelFree(m)) {
      pushModel(m, "free");
    }
  }

  // Tier 2: Paid fallback queue (only when allowPaidFallback is enabled)
  if (options.allowPaidFallback) {
    for (const id of options.paidModelsQueue) {
      const found = models.find((m) => m.id === id);
      if (found) {
        pushModel(found, "paid");
      } else if (!seen.has(id) && (cooldownMap[id] || 0) <= now) {
        const inferredProvider = id.includes("/")
          ? "openrouter"
          : id.startsWith("claude")
          ? "anthropic"
          : id.startsWith("gpt") || id.startsWith("o1") || id.startsWith("o3")
          ? "openai"
          : id.startsWith("deepseek")
          ? "deepseek"
          : id.startsWith("gemini")
          ? "google"
          : "openrouter";
        if (canUseProvider(inferredProvider)) {
          seen.add(id);
          result.push({ modelId: id, providerId: inferredProvider, displayName: id, tier: "paid" });
        }
      }
    }

    for (const m of models) {
      if (!isModelFree(m)) {
        pushModel(m, "paid");
      }
    }
  }

  return result;
}

