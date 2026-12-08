import React, { useState } from "react";
import {
  Shield,
  Key,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  Cpu,
  Server,
  Plus,
  Search,
  Sparkles,
  Check,
  ExternalLink,
  Sliders,
  BookOpen
} from "lucide-react";
import { ProviderInfo, ModelInfo, ProviderId, CustomProvider, PromptTemplate, ChatSession } from "../types";
import SystemPromptLibrary from "./SystemPromptLibrary";

interface ProviderSettingsProps {
  providers: ProviderInfo[];
  models: ModelInfo[];
  activeModelIds: string[];
  onToggleModel: (modelId: string) => void;
  onUpdateApiKey: (providerId: ProviderId, key: string) => void;
  onValidateKey: (providerId: ProviderId) => void;
  freeOnly: boolean;
  setFreeOnly: (val: boolean) => void;
  customProviders?: CustomProvider[];
  onUpdateCustomProviders?: (providers: CustomProvider[]) => void;
  onOpenCustomSettings?: () => void;
  onApplyModelConfig?: (modelId: string) => void;
  systemPrompts: PromptTemplate[];
  sessions: ChatSession[];
  activeSession: ChatSession;
  currentSystemInstruction: string;
  onApplySystemPrompt: (prompt: PromptTemplate, targetSessionId?: string) => void;
  onSaveSystemPrompt: (
    draft: { id?: string; title: string; description: string; content: string; category: string },
    applyToSessionId?: string
  ) => void;
  onDeleteSystemPrompt: (promptId: string) => void;
  onSwitchSession?: (sessionId: string) => void;
  onOpenChat?: () => void;
}

interface HfModelItem {
  id: string;
  likes: number;
  downloads: number;
  pipeline_tag?: string;
}

export default function ProviderSettings({
  providers,
  models,
  activeModelIds,
  onToggleModel,
  onUpdateApiKey,
  onValidateKey,
  freeOnly,
  setFreeOnly,
  customProviders = [],
  onUpdateCustomProviders,
  onOpenCustomSettings,
  onApplyModelConfig,
  systemPrompts,
  sessions,
  activeSession,
  currentSystemInstruction,
  onApplySystemPrompt,
  onSaveSystemPrompt,
  onDeleteSystemPrompt,
  onSwitchSession,
  onOpenChat
}: ProviderSettingsProps) {
  const [settingsTab, setSettingsTab] = useState<"all" | "prompts" | "providers">("all");
  const [expandedProvider, setExpandedProvider] = useState<ProviderId | null>("nvidia");
  const [editingKeys, setEditingKeys] = useState<Record<string, string>>({});

  // Model Config & Apply Bar
  const activeCustom = customProviders.find((p) => p.isActive);
  const availableCustomModels = activeCustom
    ? Array.from(
        new Set([
          ...(activeCustom.modelIds || []),
          ...(activeCustom.fetchedModels || []),
          ...(activeCustom.modelId ? [activeCustom.modelId] : [])
        ])
      ).filter(Boolean)
    : [];

  const [selectedConfigModel, setSelectedConfigModel] = useState<string>(
    availableCustomModels[0] || activeModelIds[0] || ""
  );

  // Live HuggingFace Hub Browser
  const [hfSearch, setHfSearch] = useState("Qwen2.5");
  const [hfModels, setHfModels] = useState<HfModelItem[]>([]);
  const [hfLoading, setHfLoading] = useState(false);
  const [hfError, setHfError] = useState<string | null>(null);

  const handleKeyChange = (providerId: ProviderId, value: string) => {
    setEditingKeys((prev) => ({ ...prev, [providerId]: value }));
    onUpdateApiKey(providerId, value);
  };

  const getProviderModels = (providerId: ProviderId) => {
    return models.filter((m) => m.provider === providerId);
  };

  const handleSearchHuggingFace = async () => {
    if (!hfSearch.trim()) return;
    setHfLoading(true);
    setHfError(null);
    try {
      const res = await fetch(`/api/hf/models?search=${encodeURIComponent(hfSearch.trim())}&limit=10`);
      const data = await res.json();
      if (data.success && Array.isArray(data.models)) {
        setHfModels(data.models);
      } else {
        setHfError(data.error || "Failed to fetch models from HuggingFace Hub.");
      }
    } catch (e: any) {
      setHfError(e.message || "Error contacting HuggingFace Hub.");
    } finally {
      setHfLoading(false);
    }
  };

  const handleAddHfModelToCustom = (hfModelId: string) => {
    if (!onUpdateCustomProviders) {
      onOpenCustomSettings?.();
      return;
    }
    if (customProviders.length === 0) {
      onUpdateCustomProviders([
        {
          id: `custom-${Date.now()}`,
          name: "HuggingFace / GPU Endpoint",
          baseUrl: "https://<your-tunnel-or-runpod-url>/v1",
          apiKey: "",
          modelId: hfModelId,
          modelIds: [hfModelId],
          apiFormat: "openai-compatible",
          contextWindow: 32768,
          enableToolCalling: true,
          enableWebServerTools: false,
          fallbackModels: [],
          isActive: true,
          fetchedModels: []
        }
      ]);
      setSelectedConfigModel(hfModelId);
      onOpenCustomSettings?.();
      return;
    }

    const targetIndex = Math.max(
      0,
      customProviders.findIndex((p) => p.isActive)
    );
    const updated = customProviders.map((p, idx) => {
      if (idx !== targetIndex) return p;
      const nextIds = Array.from(new Set([...(p.modelIds || []), hfModelId]));
      return {
        ...p,
        modelId: p.modelId || hfModelId,
        modelIds: nextIds
      };
    });
    onUpdateCustomProviders(updated);
    setSelectedConfigModel(hfModelId);
  };

  const categoryMap: Record<string, string> = {
    text: "CHAT & REASONING",
    code: "CODING & ENGINEERING",
    vision: "MULTIMODAL & VISION",
    audio: "SPEECH & AUDIO",
    embedding: "EMBEDDINGS",
    image_gen: "IMAGE SYNTHESIS"
  };

  return (
    <div className="flex flex-col h-full bg-[#0b0b0e] text-gray-200 p-6 md:p-8 lg:p-10 overflow-y-auto font-sans">
      <div className="max-w-4xl mx-auto w-full space-y-8 fade-in">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-[#1f1f26] pb-6">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-rose-500/10 border border-rose-500/20 flex items-center justify-center">
                <Server className="w-5 h-5 text-rose-400" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-white tracking-tight font-display uppercase">
                  Model Providers & GPU Gateways
                </h1>
                <p className="text-xs text-gray-400 mt-0.5">
                  Configure cloud AI API keys, custom GPU servers (vLLM / Ollama / RunPod), and fallback models.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-4 bg-[#111116] border border-[#1f1f26] px-4 py-3">
            <div className="flex flex-col">
              <span className="text-xs font-bold text-gray-200 uppercase tracking-wider font-display">
                Free Tier Mode
              </span>
              <span className="text-[10px] text-gray-500">Only route across free-tier models</span>
            </div>
            <button
              onClick={() => setFreeOnly(!freeOnly)}
              className={`px-3 py-1.5 text-[10px] font-bold font-mono border transition-all ${
                freeOnly
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-400"
                  : "bg-transparent border-[#1f1f26] text-gray-500 hover:text-gray-300"
              }`}
            >
              {freeOnly ? "ACTIVE" : "DISABLED"}
            </button>
          </div>
        </div>

        {/* Settings Section Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#111116] border border-[#1f1f26]">
            <button
              type="button"
              onClick={() => setSettingsTab("all")}
              className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                settingsTab === "all" ? "bg-[#1e1e28] text-white" : "text-gray-400 hover:text-gray-200"
              }`}
            >
              All Settings
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab("prompts")}
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                settingsTab === "prompts" ? "bg-indigo-500/20 text-indigo-300" : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              System Prompt Library ({systemPrompts.length})
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab("providers")}
              className={`px-3 py-1.5 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                settingsTab === "providers" ? "bg-rose-500/20 text-rose-300" : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              Providers & GPU Gateways
            </button>
          </div>
        </div>

        {/* System Prompt Library Section */}
        {(settingsTab === "all" || settingsTab === "prompts") && (
          <SystemPromptLibrary
            prompts={systemPrompts}
            sessions={sessions}
            activeSession={activeSession}
            currentSystemInstruction={currentSystemInstruction}
            onApplyPrompt={onApplySystemPrompt}
            onSavePrompt={onSaveSystemPrompt}
            onDeletePrompt={onDeleteSystemPrompt}
            onSelectSession={onSwitchSession}
            onOpenChat={onOpenChat}
          />
        )}

        {(settingsTab === "all" || settingsTab === "providers") && (
          <>
        {/* Custom Providers & Free/Cloud GPU Section (FCC Workflow) */}
        <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono flex items-center gap-2">
                <Cpu className="w-4 h-4" /> Custom Providers (Free / Cloud GPU Servers)
              </h2>
              <p className="text-[11px] text-gray-400 mt-1">
                Plug any Colab, RunPod, vLLM, or Ollama tunnel with auto-discovery, tool-calling, proxy web tools, and cloud fallbacks.
              </p>
            </div>
            <button
              onClick={onOpenCustomSettings}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 shrink-0 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom Provider
            </button>
          </div>

          {customProviders.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {customProviders.map((cp) => (
                <div
                  key={cp.id}
                  onClick={() => {
                    if (!onUpdateCustomProviders) return;
                    onUpdateCustomProviders(
                      customProviders.map((item) => ({
                        ...item,
                        isActive: item.id === cp.id ? !item.isActive : false
                      }))
                    );
                  }}
                  className={`p-3 border cursor-pointer transition flex items-center justify-between gap-2 ${
                    cp.isActive
                      ? "bg-rose-500/10 border-rose-500/40 text-white"
                      : "bg-[#0c0c10] border-[#1f1f26] text-gray-400 hover:border-gray-700"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold truncate">{cp.name}</span>
                      <span className="text-[9px] font-mono px-1.5 py-0.5 bg-black/40 border border-white/10 text-gray-400">
                        {cp.apiFormat || "openai-compatible"}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-gray-500 truncate mt-0.5">
                      {cp.modelId || "Auto-discovery"} • ctx {((cp.contextWindow || 32768) / 1024).toFixed(0)}K
                    </div>
                  </div>
                  <span
                    className={`text-[9px] font-mono font-bold px-2 py-1 border shrink-0 ${
                      cp.isActive
                        ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                        : "bg-zinc-900 border-zinc-800 text-zinc-500"
                    }`}
                  >
                    {cp.isActive ? "ACTIVE" : "ENABLE"}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Model Config + Apply Workflow */}
          <div className="pt-3 border-t border-[#1f1f26] flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-gray-300 uppercase tracking-wider shrink-0">
              <Sliders className="w-3.5 h-3.5 text-indigo-400" />
              <span>Model Config:</span>
            </div>
            <select
              value={selectedConfigModel}
              onChange={(e) => setSelectedConfigModel(e.target.value)}
              className="flex-1 bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-gray-200 focus:outline-none focus:border-rose-500"
            >
              <option value="">Select active model...</option>
              {availableCustomModels.map((cm) => (
                <option key={`custom-${cm}`} value={cm}>
                  [GPU] {cm}
                </option>
              ))}
              {models.map((m) => (
                <option key={`${m.provider}-${m.id}`} value={m.id}>
                  [{m.provider.toUpperCase()}] {m.displayName}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedConfigModel}
              onClick={() => selectedConfigModel && onApplyModelConfig?.(selectedConfigModel)}
              className="px-4 py-2 bg-white hover:bg-gray-200 disabled:opacity-40 text-black text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition"
            >
              <Check className="w-3.5 h-3.5" />
              Apply to Chat
            </button>
          </div>
        </div>

        {/* Live HuggingFace Hub Explorer */}
        <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-amber-400 uppercase tracking-widest font-mono flex items-center gap-2">
                <Sparkles className="w-4 h-4" /> HuggingFace Open-Source Hub Explorer
              </h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Search live models on HuggingFace (Qwen2, Llama-3, DeepSeek, Mistral, speech models) and append directly to your GPU provider.
              </p>
            </div>
            <a
              href="https://huggingface.co/models"
              target="_blank"
              rel="noreferrer"
              className="text-[10px] font-mono text-gray-400 hover:text-white flex items-center gap-1"
            >
              huggingface.co <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={hfSearch}
              onChange={(e) => setHfSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSearchHuggingFace();
              }}
              placeholder="Search HuggingFace Hub (e.g. Qwen2-Boundless, Llama-3, DeepSeek)..."
              className="flex-1 bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-500/60"
            />
            <button
              type="button"
              onClick={handleSearchHuggingFace}
              disabled={hfLoading}
              className="px-4 py-2 bg-[#1a1a24] hover:bg-[#232330] border border-[#2b2b38] text-xs font-bold uppercase tracking-wider text-gray-200 flex items-center gap-1.5 transition"
            >
              <Search className="w-3.5 h-3.5" />
              {hfLoading ? "Searching..." : "Search Hub"}
            </button>
          </div>
          {hfError && <p className="text-xs text-red-400">{hfError}</p>}
          {hfModels.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pt-1">
              {hfModels.map((hm) => (
                <div
                  key={hm.id}
                  className="p-2.5 bg-[#0b0b0e] border border-[#1f1f28] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-mono text-gray-200 truncate">{hm.id}</div>
                    <div className="text-[10px] font-mono text-gray-500 mt-0.5">
                      {hm.pipeline_tag || "text-generation"} • {hm.downloads?.toLocaleString() || 0} dl
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddHfModelToCustom(hm.id)}
                    className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[10px] font-mono font-bold shrink-0 transition"
                  >
                    + Add
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Cloud Provider List */}
        <div className="space-y-3">
          {providers.map((p) => {
            const isExpanded = expandedProvider === p.id;
            const providerModels = getProviderModels(p.id);
            const currentEditingKey =
              editingKeys[p.id] !== undefined
                ? editingKeys[p.id]
                : p.hasKey
                ? "••••••••••••••••••••"
                : "";

            const groupedModels = providerModels.reduce((acc, m) => {
              const cat = m.category[0] || "text";
              if (!acc[cat]) acc[cat] = [];
              acc[cat].push(m);
              return acc;
            }, {} as Record<string, typeof providerModels>);

            return (
              <div
                key={p.id}
                className={`border transition-all duration-200 ${
                  isExpanded
                    ? "bg-[#141419] border-[#2e2e38] shadow-md shadow-black/45"
                    : "bg-[#0f0f13] border-[#16161b] hover:border-[#1f1f26]"
                }`}
              >
                {/* Provider Header */}
                <div
                  className="p-4 flex items-center justify-between cursor-pointer group select-none"
                  onClick={() => setExpandedProvider(isExpanded ? null : p.id)}
                >
                  <div className="flex items-center gap-3.5">
                    <div className="text-xs font-mono font-bold w-10 h-10 flex items-center justify-center bg-[#141419] border border-[#1f1f26] group-hover:border-[#2a2a35] text-gray-400 group-hover:text-white transition-colors">
                      {p.logo}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-gray-100 font-display uppercase tracking-wider">
                        {p.name}
                      </h3>
                      <span className="text-[10px] font-mono text-gray-400 block mt-0.5">
                        {providerModels.length} MODELS CONFIGURED
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {p.hasKey ? (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-500/5 border border-emerald-500/20">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-[10px] font-bold font-mono text-emerald-400 uppercase">
                          Verified
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 bg-gray-500/5 border border-gray-500/10">
                        <XCircle className="w-3.5 h-3.5 text-gray-500" />
                        <span className="text-[10px] font-bold font-mono text-gray-400 uppercase">
                          Not Set
                        </span>
                      </div>
                    )}
                    <button className="text-gray-500 hover:text-white transition-colors p-1 bg-transparent border-0 cursor-pointer">
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Provider Details */}
                {isExpanded && (
                  <div className="p-5 border-t border-[#1f1f26] bg-[#0c0c10] flex flex-col md:flex-row gap-8">
                    {/* Left Col: API Key */}
                    <div className="flex-1 space-y-4">
                      <div className="space-y-1">
                        <h4 className="text-xs font-bold text-gray-200 uppercase tracking-wider font-display flex items-center gap-2">
                          <Key className="w-3.5 h-3.5 text-rose-400" /> API Authorization
                        </h4>
                        <p className="text-[11px] text-gray-500 leading-relaxed">
                          Direct key connection. Credentials are encrypted and stored solely inside your local browser session.
                        </p>
                      </div>
                      <div className="flex flex-col gap-2 max-w-sm">
                        <input
                          type="password"
                          className="w-full bg-[#0e0e12] border border-[#1f1f26] px-3 py-2 text-xs text-white placeholder-gray-700 focus:outline-none focus:border-rose-500/50 font-mono transition-colors"
                          placeholder={p.apiKeyPlaceholder}
                          value={currentEditingKey}
                          onChange={(e) => handleKeyChange(p.id, e.target.value)}
                        />
                        <button
                          onClick={() => onValidateKey(p.id)}
                          className="w-full py-2 bg-[#14141a] hover:bg-rose-500 hover:text-white border border-[#1f1f26] hover:border-rose-500 text-gray-300 text-[11px] font-bold uppercase tracking-wider font-display transition-all"
                        >
                          Verify & Sync Models
                        </button>
                      </div>
                    </div>

                    {/* Right Col: Models List */}
                    <div className="flex-[1.5] space-y-4 md:border-l md:border-[#1f1f26] md:pl-8">
                      <h4 className="text-xs font-bold text-gray-200 uppercase tracking-wider font-display flex items-center gap-2">
                        <Cpu className="w-3.5 h-3.5 text-purple-400" /> Available Models
                      </h4>
                      <div className="space-y-5">
                        {Object.entries(groupedModels).map(([catId, catModels]) => (
                          <div key={catId} className="space-y-2">
                            <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wider font-mono">
                              {categoryMap[catId] || catId}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {catModels.map((m) => {
                                const isActive = activeModelIds.includes(m.id);
                                return (
                                  <div
                                    key={`${m.id}-${m.provider || "prov"}`}
                                    onClick={() => onToggleModel(m.id)}
                                    className={`p-2.5 flex items-center justify-between border cursor-pointer transition-all duration-150 ${
                                      isActive
                                        ? "bg-rose-500/5 border-rose-500/30 text-rose-300"
                                        : "bg-[#0e0e12] border-[#16161b] hover:border-[#1f1f26]"
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <div
                                        className={`w-1.5 h-1.5 shrink-0 ${
                                          isActive
                                            ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]"
                                            : "bg-gray-700"
                                        }`}
                                      />
                                      <span
                                        className={`text-xs truncate block font-mono font-medium ${
                                          isActive ? "text-rose-200" : "text-gray-400"
                                        }`}
                                      >
                                        {m.displayName}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Security Notice */}
        <div className="p-4 border border-rose-500/10 bg-rose-500/5 flex items-start gap-3">
          <Shield className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <h4 className="text-xs font-bold text-rose-300 uppercase tracking-wider font-display">
              Client-Side Encrypted Credentials
            </h4>
            <p className="text-[10px] text-gray-400 mt-1 leading-relaxed">
              Your API keys and GPU bearer tokens are masked and persisted inside local browser storage. Keys are only forwarded directly to your chosen inference endpoints when you send a prompt.
            </p>
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  );
}
