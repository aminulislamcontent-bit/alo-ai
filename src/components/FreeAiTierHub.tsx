import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  GitBranch,
  Play,
  Plus,
  RefreshCw,
  Search
} from "lucide-react";
import { CustomProvider, OpenRoutingConfig } from "../types";
import { copyTextToClipboard } from "../core/utils/clipboard";

export type FreeTierRuntime = "ollama" | "vllm" | "openrouter";

export interface CuratedFreeModel {
  id: string;
  name: string;
  family: string;
  specialty: "Reasoning" | "Coding" | "General" | "Tool Use" | "Low Latency";
  license: string;
  openRouterId: string;
  ollamaTag: string;
  vllmRepo: string;
  hfRepo: string;
  contextWindow: number;
  minVramGb: number;
  minRamGb: number;
  summary: string;
  liveVerified: boolean;
  ubuntuCommands: {
    ollama: string;
    vllm: string;
  };
}

interface DiscoveredFreeModel {
  id: string;
  name: string;
  contextWindow: number;
}

interface HostRuntimeStatus {
  osName: string;
  cpus: number;
  totalMemGb: number;
  freeMemGb: number;
  ollamaInstalled: boolean;
  vllmInstalled: boolean;
  dockerInstalled: boolean;
  gpu: {
    available: boolean;
    name?: string;
    vramGb?: number;
  };
}

interface FreeAiTierHubProps {
  customProviders: CustomProvider[];
  onIntegrateProvider: (provider: CustomProvider) => void;
  onActivateCustomProvider: (id: string) => void;
  onOpenCustomSettings: () => void;
  openRoutingConfig: OpenRoutingConfig;
  onUpdateOpenRoutingConfig: (next: OpenRoutingConfig) => void;
  onOpenChat: () => void;
  onAskAiWithPrompt: (prompt: string) => void;
}

const SPECIALTIES: Array<"All" | CuratedFreeModel["specialty"]> = [
  "All",
  "Reasoning",
  "Coding",
  "General",
  "Tool Use",
  "Low Latency"
];

const RUNTIME_DEFAULTS: Record<
  FreeTierRuntime,
  { label: string; defaultUrl: string; hint: string }
> = {
  ollama: {
    label: "Ollama (Ubuntu Local / Tunnel)",
    defaultUrl: "http://localhost:11434/v1",
    hint: "OpenAI-compatible Ollama endpoint on port 11434 (or your HTTPS Cloudflare tunnel URL)."
  },
  vllm: {
    label: "vLLM (Ubuntu GPU Server)",
    defaultUrl: "http://localhost:8000/v1",
    hint: "High-throughput vLLM OpenAI-compatible server on port 8000 (supports tool calling)."
  },
  openrouter: {
    label: "OpenRouter Free Gateway",
    defaultUrl: "https://openrouter.ai/api/v1",
    hint: "Zero-cost cloud :free route via OpenRouter API base URL (requires OpenRouter key if invoked directly)."
  }
};

export default function FreeAiTierHub({
  customProviders,
  onIntegrateProvider,
  onActivateCustomProvider,
  onOpenCustomSettings,
  openRoutingConfig,
  onUpdateOpenRoutingConfig,
  onOpenChat,
  onAskAiWithPrompt
}: FreeAiTierHubProps) {
  const [models, setModels] = useState<CuratedFreeModel[]>([]);
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredFreeModel[]>([]);
  const [host, setHost] = useState<HostRuntimeStatus | null>(null);
  const [openRouterLive, setOpenRouterLive] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [runtime, setRuntime] = useState<FreeTierRuntime>("ollama");
  const [endpointUrls, setEndpointUrls] = useState<Record<FreeTierRuntime, string>>({
    ollama: RUNTIME_DEFAULTS.ollama.defaultUrl,
    vllm: RUNTIME_DEFAULTS.vllm.defaultUrl,
    openrouter: RUNTIME_DEFAULTS.openrouter.defaultUrl
  });

  const [selectedSpecialty, setSelectedSpecialty] = useState<"All" | CuratedFreeModel["specialty"]>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const loadFreeTierFeed = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/free-tier/models");
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to fetch Free AI Tier catalog.");
      }
      setModels(Array.isArray(data.models) ? data.models : []);
      setDiscoveredModels(Array.isArray(data.discoveredFreeModels) ? data.discoveredFreeModels : []);
      setHost(data.host || null);
      setOpenRouterLive(Boolean(data.openRouterLive));
      setFetchedAt(data.fetchedAt || null);
    } catch (err: any) {
      setError(err.message || "Network error loading Free AI Tier models.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadFreeTierFeed();
  }, []);

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter((m) => {
      if (selectedSpecialty !== "All" && m.specialty !== selectedSpecialty) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.family.toLowerCase().includes(q) ||
        m.specialty.toLowerCase().includes(q) ||
        m.ollamaTag.toLowerCase().includes(q) ||
        m.vllmRepo.toLowerCase().includes(q) ||
        m.openRouterId.toLowerCase().includes(q) ||
        m.summary.toLowerCase().includes(q)
      );
    });
  }, [models, selectedSpecialty, searchQuery]);

  const getRuntimeModelId = (model: CuratedFreeModel, target: FreeTierRuntime): string => {
    if (target === "ollama") return model.ollamaTag;
    if (target === "vllm") return model.vllmRepo;
    return model.openRouterId;
  };

  const getProviderIdForModel = (modelId: string, target: FreeTierRuntime) =>
    `free-gpu-${modelId}-${target}`;

  const isAlreadyIntegrated = (model: CuratedFreeModel, target: FreeTierRuntime): CustomProvider | undefined => {
    const expectedId = getProviderIdForModel(model.id, target);
    const runtimeModelId = getRuntimeModelId(model, target);
    return customProviders.find(
      (cp) =>
        cp.id === expectedId ||
        cp.modelId === runtimeModelId ||
        cp.modelIds?.includes(runtimeModelId)
    );
  };

  const handleOneClickAddProvider = (model: CuratedFreeModel) => {
    const targetModelId = getRuntimeModelId(model, runtime);
    const targetBaseUrl = (endpointUrls[runtime] || RUNTIME_DEFAULTS[runtime].defaultUrl).trim();
    const providerId = getProviderIdForModel(model.id, runtime);

    const newProvider: CustomProvider = {
      id: providerId,
      name: `${model.name} (${runtime === "ollama" ? "Ubuntu Ollama" : runtime === "vllm" ? "Ubuntu vLLM" : "OpenRouter Free"})`,
      baseUrl: targetBaseUrl,
      apiKey: "",
      modelId: targetModelId,
      modelIds: [targetModelId],
      apiFormat: "openai-compatible",
      contextWindow: Math.min(model.contextWindow || 32768, 131072),
      enableToolCalling: true,
      enableWebServerTools: false,
      fallbackModels: [model.openRouterId, "llama-3.3-70b-versatile"],
      isActive: true,
      fetchedModels: [targetModelId]
    };

    onIntegrateProvider(newProvider);
    setFeedbackBanner(
      `Added ${model.name} (${targetModelId}) as an active Custom GPU Provider on ${targetBaseUrl}.`
    );
  };

  const handleAddDiscoveredFreeModel = (item: DiscoveredFreeModel) => {
    const cleanSlug = item.id.replace(/[^a-zA-Z0-9-_]/g, "-");
    const newProvider: CustomProvider = {
      id: `free-gpu-${cleanSlug}`,
      name: `${item.name} (OpenRouter Free)`,
      baseUrl: endpointUrls.openrouter.trim() || RUNTIME_DEFAULTS.openrouter.defaultUrl,
      apiKey: "",
      modelId: item.id,
      modelIds: [item.id],
      apiFormat: "openai-compatible",
      contextWindow: Math.min(item.contextWindow || 32768, 131072),
      enableToolCalling: true,
      enableWebServerTools: false,
      fallbackModels: ["openrouter/free", "llama-3.3-70b-versatile"],
      isActive: true,
      fetchedModels: [item.id]
    };
    onIntegrateProvider(newProvider);
    setFeedbackBanner(`Added ${item.name} (${item.id}) as an active Custom Provider.`);
  };

  const handleToggleCascadeQueue = (openRouterId: string) => {
    const exists = openRoutingConfig.freeModelsQueue.includes(openRouterId);
    const nextQueue = exists
      ? openRoutingConfig.freeModelsQueue.filter((id) => id !== openRouterId)
      : [...openRoutingConfig.freeModelsQueue, openRouterId];

    onUpdateOpenRoutingConfig({
      ...openRoutingConfig,
      freeModelsQueue: nextQueue
    });
  };

  const handleCopyCommand = (key: string, command: string) => {
    copyTextToClipboard(command);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const activeIntegratedCount = useMemo(
    () => customProviders.filter((cp) => cp.id.startsWith("free-gpu-")).length,
    [customProviders]
  );

  return (
    <div className="flex flex-col h-full bg-[#0b0b0e] text-gray-200 p-6 md:p-8 lg:p-10 overflow-y-auto font-sans">
      <div className="max-w-6xl mx-auto w-full space-y-8 fade-in">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#1f1f26] pb-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs text-gray-400">
              <span>Ubuntu Server Deployment</span>
              <span aria-hidden="true">/</span>
              <span>Zero-Cost Open Weights</span>
              {fetchedAt && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="font-mono tabular-nums">
                    Synced {new Date(fetchedAt).toLocaleTimeString()}
                  </span>
                </>
              )}
            </div>
            <h1 className="text-2xl md:text-3xl font-bold text-white tracking-tight font-display">
              Free AI Tier
            </h1>
            <p className="text-sm text-gray-400 max-w-2xl leading-relaxed">
              Curated high-performance free models verified for Ubuntu server inference and one-click Custom GPU Provider registration.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenCustomSettings}
              className="px-4 py-2.5 bg-[#13131a] hover:bg-[#1a1a24] border border-[#262632] text-xs font-medium text-gray-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 cursor-pointer"
            >
              Manage GPU Providers ({customProviders.length})
            </button>
            <button
              type="button"
              onClick={loadFreeTierFeed}
              disabled={isLoading}
              className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white text-xs font-medium flex items-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
              {isLoading ? "Refreshing..." : "Refresh Feed"}
            </button>
          </div>
        </header>

        {/* Host & Feed Summary Strip */}
        <section aria-label="Ubuntu Host Readiness" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 bg-[#111116] border border-[#1f1f26]">
            <span className="text-xs text-gray-500 block">Ubuntu Host</span>
            <span className="text-sm font-semibold text-white mt-1 block truncate">
              {host ? host.osName : isLoading ? "Checking..." : "Unavailable"}
            </span>
          </div>

          <div className="p-4 bg-[#111116] border border-[#1f1f26]">
            <span className="text-xs text-gray-500 block">Compute &amp; Memory</span>
            <span className="text-sm font-semibold text-gray-100 mt-1 block font-mono tabular-nums">
              {host
                ? host.gpu.available
                  ? `${host.gpu.name} (${host.gpu.vramGb ?? "?"} GB VRAM)`
                  : `${host.cpus} vCPU · ${host.freeMemGb}/${host.totalMemGb} GB RAM`
                : "—"}
            </span>
          </div>

          <div className="p-4 bg-[#111116] border border-[#1f1f26]">
            <span className="text-xs text-gray-500 block">Detected Runtimes</span>
            <span className="text-sm font-semibold text-gray-100 mt-1 block font-mono">
              {host
                ? [
                    host.ollamaInstalled ? "Ollama" : null,
                    host.vllmInstalled ? "vLLM" : null,
                    host.dockerInstalled ? "Docker" : null
                  ]
                    .filter(Boolean)
                    .join(" · ") || "Cloud Gateway Ready"
                : "—"}
            </span>
          </div>

          <div className="p-4 bg-[#111116] border border-[#1f1f26]">
            <span className="text-xs text-gray-500 block">Integrated GPU Nodes</span>
            <span className="text-sm font-semibold text-emerald-400 mt-1 block font-mono tabular-nums">
              {activeIntegratedCount} Free Models Linked · {openRouterLive ? "Catalog Live" : "Cached"}
            </span>
          </div>
        </section>

        {/* Deployment Runtime & Endpoint Configuration */}
        <section
          aria-label="Ubuntu Target Configuration"
          className="p-5 bg-[#111116] border border-[#1f1f26] space-y-4"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-white">
                Target Deployment Runtime
              </h2>
              <p className="text-xs text-gray-400">
                {RUNTIME_DEFAULTS[runtime].hint}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0b0b0e] border border-[#1f1f28]">
              {(Object.keys(RUNTIME_DEFAULTS) as FreeTierRuntime[]).map((rt) => (
                <button
                  key={rt}
                  type="button"
                  onClick={() => setRuntime(rt)}
                  className={`px-3 py-2 text-xs font-medium transition cursor-pointer ${
                    runtime === rt
                      ? "bg-[#1c1c26] text-white"
                      : "text-gray-400 hover:text-gray-200"
                  }`}
                >
                  {rt === "ollama"
                    ? "Ollama (Ubuntu)"
                    : rt === "vllm"
                    ? "vLLM (GPU)"
                    : "OpenRouter Free"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
            <label htmlFor="ubuntu-target-url" className="text-xs text-gray-400 shrink-0">
              Provider Base URL
            </label>
            <input
              id="ubuntu-target-url"
              type="text"
              value={endpointUrls[runtime]}
              onChange={(e) =>
                setEndpointUrls((prev) => ({ ...prev, [runtime]: e.target.value }))
              }
              placeholder={RUNTIME_DEFAULTS[runtime].defaultUrl}
              className="flex-1 bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-rose-500"
            />
            <button
              type="button"
              onClick={() =>
                setEndpointUrls((prev) => ({
                  ...prev,
                  [runtime]: RUNTIME_DEFAULTS[runtime].defaultUrl
                }))
              }
              className="px-3 py-2 bg-[#16161e] hover:bg-[#1f1f2a] border border-[#282834] text-xs text-gray-300 transition shrink-0 cursor-pointer"
            >
              Reset Default
            </button>
          </div>
        </section>

        {feedbackBanner && (
          <div className="p-4 bg-[#111815] border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{feedbackBanner}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenChat}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Open Chat
              </button>
              <button
                type="button"
                onClick={() => setFeedbackBanner(null)}
                className="px-3 py-2 text-xs text-gray-400 hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="p-4 bg-[#1a1113] border border-red-500/30 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Filter & Search Bar */}
        <section className="space-y-3" aria-label="Filter Models">
          <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-gray-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search DeepSeek-R1, Llama-3.3-70B, Qwen, Ollama tags..."
                className="w-full bg-[#111116] border border-[#23232c] pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SPECIALTIES.map((spec) => (
                <button
                  key={spec}
                  type="button"
                  onClick={() => setSelectedSpecialty(spec)}
                  className={`px-3 py-2 text-xs font-medium border transition cursor-pointer ${
                    selectedSpecialty === spec
                      ? "bg-[#1e1a20] border-rose-500/40 text-white"
                      : "bg-[#111116] border-[#1f1f26] text-gray-400 hover:text-gray-200"
                  }`}
                >
                  {spec}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Curated Ubuntu-Ready Free Models Grid */}
        <section aria-label="Curated Free Models" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredModels.map((model) => {
            const integratedProvider = isAlreadyIntegrated(model, runtime);
            const inCascade = openRoutingConfig.freeModelsQueue.includes(model.openRouterId);
            const targetModelId = getRuntimeModelId(model, runtime);
            const installCommand =
              runtime === "vllm" ? model.ubuntuCommands.vllm : model.ubuntuCommands.ollama;
            const copyKey = `${model.id}-${runtime}`;

            return (
              <article
                key={model.id}
                className="p-5 bg-[#111116] border border-[#1f1f26] hover:border-[#2e2e3a] transition flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Quiet metadata line first — zero pills */}
                  <div className="flex items-center justify-between gap-2 text-xs text-gray-400">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>{model.family}</span>
                      <span aria-hidden="true">·</span>
                      <span>{model.specialty}</span>
                      <span aria-hidden="true">·</span>
                      <span>{model.license}</span>
                    </div>
                    <span className="font-mono tabular-nums text-gray-300 shrink-0">
                      {Math.round(model.contextWindow / 1000)}K ctx
                    </span>
                  </div>

                  {/* Primary Card Title */}
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-semibold text-white tracking-tight font-display">
                        {model.name}
                      </h3>
                      <div className="text-xs font-mono text-gray-400 mt-1 break-all">
                        {targetModelId}
                      </div>
                    </div>
                    <div className="text-right text-xs font-mono tabular-nums text-gray-400 shrink-0">
                      <div>Min {model.minVramGb} GB VRAM</div>
                      <div>{model.minRamGb} GB RAM</div>
                    </div>
                  </div>

                  <p className="text-sm text-gray-300 leading-relaxed">
                    {model.summary}
                  </p>
                </div>

                {/* Ubuntu Setup Command + One-Click Integration Controls */}
                <div className="space-y-3 pt-4 border-t border-[#1b1b22]">
                  <div className="flex items-center justify-between gap-2 bg-[#09090c] border border-[#1c1c24] px-3 py-2">
                    <code className="text-xs font-mono text-emerald-300 truncate">
                      {installCommand}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyCommand(copyKey, installCommand)}
                      className="text-gray-400 hover:text-white shrink-0 p-1.5 cursor-pointer"
                      title="Copy Ubuntu setup command"
                      aria-label={`Copy Ubuntu command for ${model.name}`}
                    >
                      {copiedId === copyKey ? (
                        <Check className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-3 text-gray-400">
                      <a
                        href={`https://huggingface.co/${model.hfRepo}`}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-white flex items-center gap-1"
                      >
                        Weights <ExternalLink className="w-3 h-3" />
                      </a>
                      <span aria-hidden="true">·</span>
                      <button
                        type="button"
                        onClick={() =>
                          onAskAiWithPrompt(
                            `Provide a complete Ubuntu 24.04 deployment checklist for ${model.name} using ${runtime === "vllm" ? "vLLM" : "Ollama"} (${installCommand}), including systemd service setup and Cloudflare Tunnel exposure.`
                          )
                        }
                        className="hover:text-white text-left cursor-pointer"
                      >
                        Deployment Guide
                      </button>
                      <span aria-hidden="true">·</span>
                      <span>{model.liveVerified ? "OpenRouter Verified" : "Ubuntu Ready"}</span>
                    </div>

                    <div className="flex items-center gap-2 ml-auto">
                      <button
                        type="button"
                        onClick={() => handleToggleCascadeQueue(model.openRouterId)}
                        className={`px-3 py-2 border text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                          inCascade
                            ? "bg-[#151e19] border-emerald-500/35 text-emerald-300"
                            : "bg-[#15151d] hover:bg-[#1d1d28] border-[#292935] text-gray-200"
                        }`}
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                        {inCascade ? "In Cascade" : "Queue Free"}
                      </button>

                      {integratedProvider ? (
                        <button
                          type="button"
                          onClick={() => {
                            onActivateCustomProvider(integratedProvider.id);
                            onOpenChat();
                          }}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {integratedProvider.isActive ? "Active in Chat" : "Activate & Chat"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleOneClickAddProvider(model)}
                          className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add as GPU Provider
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>

        {!isLoading && filteredModels.length === 0 && (
          <div className="p-8 text-center border border-[#1f1f26] bg-[#111116] text-sm text-gray-400">
            No curated free models match your current search or specialty filter.
          </div>
        )}

        {/* Live Discovered OpenRouter Free Models */}
        {discoveredModels.length > 0 && (
          <section className="pt-4 border-t border-[#1f1f26] space-y-4" aria-label="Additional Live Free Models">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white font-display">
                  Additional Live Free-Tier Endpoints
                </h2>
                <p className="text-xs text-gray-400 mt-0.5">
                  Live zero-cost models detected from the OpenRouter feed ready to bind as custom providers.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-gray-400">
                {discoveredModels.length} live endpoints
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {discoveredModels.map((dm) => {
                const alreadyLinked = customProviders.some(
                  (cp) => cp.modelId === dm.id || cp.modelIds?.includes(dm.id)
                );
                return (
                  <div
                    key={dm.id}
                    className="p-3.5 bg-[#111116] border border-[#1f1f26] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-gray-100 truncate">
                        {dm.name}
                      </div>
                      <div className="text-[11px] font-mono text-gray-500 truncate mt-0.5">
                        {dm.id} · {Math.round(dm.contextWindow / 1000)}K
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={alreadyLinked}
                      onClick={() => handleAddDiscoveredFreeModel(dm)}
                      className={`px-3 py-1.5 text-xs font-medium border shrink-0 transition cursor-pointer ${
                        alreadyLinked
                          ? "bg-[#151e19] border-emerald-500/35 text-emerald-300"
                          : "bg-[#171720] hover:bg-[#22222f] border-[#2c2c38] text-gray-200"
                      }`}
                    >
                      {alreadyLinked ? "Linked" : "Add Provider"}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
