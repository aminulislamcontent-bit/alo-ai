import React, { useState, useEffect } from "react";
import {
  Settings,
  Save,
  X,
  Plus,
  Trash2,
  CheckCircle,
  ExternalLink,
  Shield,
  AlertTriangle,
  Cpu,
  Globe,
  Search,
  Sparkles,
  Wrench,
  Layers
} from "lucide-react";
import { CustomProvider, CustomApiFormat, ModelInfo } from "../types";
import { logger } from "../core/utils/systemLogger";
import { setApiKey, deleteApiKey } from "../lib/encryption";

interface CustomModelSettingsProps {
  isOpen: boolean;
  onClose: () => void;
  providers: CustomProvider[];
  onSave: (providers: CustomProvider[]) => void;
  availableModels?: ModelInfo[];
}

interface HfModelItem {
  id: string;
  likes: number;
  downloads: number;
  pipeline_tag?: string;
  tags?: string[];
}

const DEFAULT_FALLBACK_SUGGESTIONS = [
  "deepseek/deepseek-r1:free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen-2.5-72b-instruct:free",
  "llama-3.3-70b-versatile",
  "gemini-2.5-flash"
];

export default function CustomModelSettings({
  isOpen,
  onClose,
  providers,
  onSave,
  availableModels = []
}: CustomModelSettingsProps) {
  const [localProviders, setLocalProviders] = useState<CustomProvider[]>(providers);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; models?: string[] } | null>(null);

  // HuggingFace Live Model Explorer state
  const [hfQuery, setHfQuery] = useState("Qwen2");
  const [hfResults, setHfResults] = useState<HfModelItem[]>([]);
  const [isSearchingHf, setIsSearchingHf] = useState(false);
  const [hfError, setHfError] = useState<string | null>(null);

  const [modelIdsText, setModelIdsText] = useState("");
  const [fallbackInput, setFallbackInput] = useState("");

  const [form, setForm] = useState<CustomProvider>({
    id: "",
    name: "",
    baseUrl: "",
    apiKey: "",
    modelId: "",
    modelIds: [],
    apiFormat: "openai-compatible",
    contextWindow: 32768,
    enableToolCalling: true,
    enableWebServerTools: false,
    fallbackModels: [],
    isActive: false,
    fetchedModels: []
  });

  useEffect(() => {
    if (isOpen) {
      setLocalProviders(providers);
    }
  }, [isOpen, providers]);

  if (!isOpen) return null;

  const handleSearchHf = async (queryOverride?: string) => {
    const q = (queryOverride ?? hfQuery).trim();
    if (!q) return;
    setIsSearchingHf(true);
    setHfError(null);
    try {
      const res = await fetch(`/api/hf/models?search=${encodeURIComponent(q)}&limit=8`);
      const data = await res.json();
      if (data.success && Array.isArray(data.models)) {
        setHfResults(data.models);
      } else {
        setHfError(data.error || "Could not load models from HuggingFace Hub.");
      }
    } catch (e: any) {
      setHfError(e.message || "Network error querying HuggingFace Hub.");
    } finally {
      setIsSearchingHf(false);
    }
  };

  const handleAdd = () => {
    setEditingIndex(-1);
    setTestResult(null);
    setModelIdsText("");
    setFallbackInput("");
    setForm({
      id: `custom-${Date.now()}`,
      name: "",
      baseUrl: "https://<your-tunnel-or-runpod-url>/v1",
      apiKey: "",
      modelId: "",
      modelIds: [],
      apiFormat: "openai-compatible",
      contextWindow: 32768,
      enableToolCalling: true,
      enableWebServerTools: false,
      fallbackModels: [],
      isActive: true,
      fetchedModels: []
    });
  };

  const handleEdit = (index: number) => {
    const target = localProviders[index];
    setEditingIndex(index);
    setTestResult(null);
    const mergedIds = Array.from(
      new Set([
        ...(target.modelIds || []),
        ...(target.modelId ? [target.modelId] : [])
      ])
    ).filter(Boolean);
    setModelIdsText(mergedIds.join("\n"));
    setFallbackInput((target.fallbackModels || []).join(", "));
    setForm({
      ...target,
      // Never rehydrate a key from stored config — the vault holds it server-side.
      apiKey: "",
      apiFormat: target.apiFormat || "openai-compatible",
      contextWindow: target.contextWindow ?? 32768,
      enableToolCalling: target.enableToolCalling ?? true,
      enableWebServerTools: target.enableWebServerTools ?? false,
      fallbackModels: target.fallbackModels || []
    });
  };

  const appendModelId = (id: string) => {
    const existing = modelIdsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!existing.includes(id)) {
      const next = [...existing, id];
      setModelIdsText(next.join("\n"));
      if (!form.modelId) {
        setForm((prev) => ({ ...prev, modelId: id }));
      }
    }
  };

  const toggleFallbackModel = (fbId: string) => {
    const current = fallbackInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = current.includes(fbId);
    const updated = exists ? current.filter((x) => x !== fbId) : [...current, fbId];
    setFallbackInput(updated.join(", "));
  };

  const handleTest = async () => {
    if (!form.baseUrl) return;
    setIsTesting(true);
    setTestResult(null);
    logger.addLog("info", `Starting custom GPU endpoint test: ${form.baseUrl}`, { form }, "CustomSettings");

    try {
      const apiFormat = form.apiFormat || "openai-compatible";

      // Always probe server-side: the browser must not hold or attach provider
      // keys to arbitrary hosts (Phase 1), and /api/proxy-test is the
      // SSRF-validated path — including local AI when the operator enabled
      // ALO_ALLOW_PRIVATE_UPSTREAM on the server.
      const res = await fetch("/api/proxy-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: form.baseUrl,
          apiKey: form.apiKey,
          apiFormat
        })
      });
      const data = await res.json();

      if (data.success && data.models?.length > 0) {
        logger.addLog("info", `Endpoint test succeeded: ${data.models.length} models discovered.`, data.models, "CustomSettings");
        setTestResult({
          success: true,
          message: `Connected! Discovered ${data.models.length} model(s). Click any model chip below to set it as primary.`,
          models: data.models
        });
        setForm((prev) => ({
          ...prev,
          fetchedModels: data.models,
          modelId: prev.modelId || data.models[0]
        }));
      } else if (data.success) {
        logger.addLog("warn", "Connected cleanly, but upstream returned no model list.", data, "CustomSettings");
        setTestResult({
          success: true,
          message: "Connected cleanly, but upstream returned an empty model list. Add Model IDs manually below."
        });
      } else {
        logger.addLog("error", `Endpoint test error: ${data.error}`, data, "CustomSettings");
        setTestResult({ success: false, message: `Error: ${data.error}` });
      }
    } catch (e: any) {
      logger.addLog("error", `Endpoint test error: ${e.message}`, e, "CustomSettings");

      let msg = `Connection error: ${e.message}`;
      if (/localhost|127\.0\.0\.1|private|loopback/i.test(String(e.message))) {
        msg += `\n\nLocal endpoints are probed server-side. If this is your own local AI server, start the backend with ALO_ALLOW_PRIVATE_UPSTREAM=true, or expose it through an HTTPS tunnel (cloudflared / ngrok) and paste the public URL.`;
      }

      setTestResult({ success: false, message: msg });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveForm = async () => {
    if (!form.name.trim() || !form.baseUrl.trim()) {
      setTestResult({
        success: false,
        message: "Please fill in at least Provider Name and API Base URL."
      });
      return;
    }

    const parsedModelIds = modelIdsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const parsedFallbacks = fallbackInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const primaryModelId =
      parsedModelIds[0] ||
      form.modelId?.trim() ||
      form.fetchedModels?.[0] ||
      "auto-discovered";

    // Credential isolation: a key typed into this dialog goes straight into the
    // server-side encrypted vault and is NEVER carried on the provider object
    // (which is persisted to localStorage without secrets).
    const providerId = form.id || `custom-${Date.now()}`;
    if (form.apiKey && form.apiKey.trim()) {
      const stored = await setApiKey(providerId, form.apiKey.trim());
      if (!stored) {
        setTestResult({
          success: false,
          message: "Could not store the API key in the server vault. Nothing was saved — check the server logs and retry."
        });
        return;
      }
      logger.addLog("info", `Stored API key for "${form.name.trim()}" in the server-side vault.`, { providerId }, "CustomSettings");
    }

    const normalizedProvider: CustomProvider = {
      ...form,
      id: providerId,
      apiKey: undefined,
      hasKey: form.apiKey && form.apiKey.trim() ? true : form.hasKey,
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      modelId: primaryModelId,
      modelIds: parsedModelIds,
      fallbackModels: parsedFallbacks,
      contextWindow: Number(form.contextWindow) || 32768
    };

    let newList = [...localProviders];
    if (normalizedProvider.isActive) {
      newList = newList.map((p) => ({ ...p, isActive: false }));
    }

    if (editingIndex === -1) {
      newList.push(normalizedProvider);
    } else if (editingIndex !== null) {
      newList[editingIndex] = normalizedProvider;
    }

    setLocalProviders(newList);
    onSave(newList);
    setEditingIndex(null);
    onClose();
    logger.addLog("system", `Saved custom GPU provider: ${normalizedProvider.name}`, { provider: normalizedProvider }, "CustomSettings");
  };

  const handleDelete = (index: number) => {
    const removed = localProviders[index];
    const newList = localProviders.filter((_, i) => i !== index);
    setLocalProviders(newList);
    onSave(newList);
    // Best-effort: also revoke the provider's key from the server-side vault.
    if (removed?.id) {
      deleteApiKey(removed.id).catch(() => undefined);
    }
  };

  const toggleActive = (index: number) => {
    const newList = localProviders.map((p, i) => ({
      ...p,
      isActive: i === index ? !p.isActive : false
    }));
    setLocalProviders(newList);
    onSave(newList);
  };

  const showSmallContextWarning = (form.contextWindow ?? 32768) < 32768;

  const fallbackCandidates = Array.from(
    new Set([
      ...availableModels
        .filter((m) => m.provider === "openrouter" || m.provider === "groq" || m.provider === "google")
        .slice(0, 6)
        .map((m) => m.id),
      ...DEFAULT_FALLBACK_SUGGESTIONS
    ])
  ).slice(0, 8);

  const selectedFallbackList = fallbackInput
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4">
      <div className="w-full max-w-3xl bg-[#111114] border border-[#23232c] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[95vh] sm:max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-[#23232c] bg-[#16161c]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-rose-500/10 border border-rose-500/20 rounded-lg">
              <Cpu className="w-5 h-5 text-rose-400" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white font-sans">
                Custom & Free GPU Providers
              </h2>
              <p className="text-[10px] text-gray-500 font-mono tracking-tight">
                VLLM • OLLAMA • RUNPOD • COLAB TUNNELS • HUGGINGFACE HUB
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/5 rounded-full transition" aria-label="Close modal">
            <X className="w-5 h-5 text-gray-400" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {editingIndex === null ? (
            <div className="space-y-4">
              {localProviders.length === 0 ? (
                <div className="text-center py-12 px-4 border-2 border-dashed border-[#23232c] rounded-xl">
                  <div className="p-4 bg-white/5 rounded-full w-fit mx-auto mb-4">
                    <Plus className="w-8 h-8 text-gray-400" />
                  </div>
                  <h3 className="text-white font-semibold">Plug Any Free or Cloud GPU Server</h3>
                  <p className="text-xs sm:text-sm text-gray-400 mt-1.5 max-w-md mx-auto leading-relaxed">
                    Connect RunPod, Google Colab (T4), vLLM, or tunneled Ollama servers using an OpenAI-compatible, Ollama native, or Anthropic-compatible endpoint with cloud fallbacks.
                  </p>
                  <button
                    onClick={handleAdd}
                    className="mt-6 px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-sm font-semibold transition flex items-center gap-2 mx-auto"
                  >
                    <Plus className="w-4 h-4" />
                    Add Custom Provider
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                      Configured GPU & Custom Endpoints
                    </h3>
                    <button
                      onClick={handleAdd}
                      className="text-xs px-3 py-1.5 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 rounded-lg font-semibold flex items-center gap-1.5 transition"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Provider
                    </button>
                  </div>
                  <div className="grid gap-3">
                    {localProviders.map((provider, idx) => (
                      <div
                        key={provider.id}
                        className={`p-4 rounded-xl border transition-all ${
                          provider.isActive
                            ? "bg-rose-500/5 border-rose-500/30"
                            : "bg-[#16161c] border-[#23232c] hover:border-gray-700"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                          <div className="flex items-start sm:items-center gap-3">
                            <div
                              className={`p-2 rounded-lg shrink-0 ${
                                provider.isActive ? "bg-rose-500/20 text-rose-400" : "bg-gray-800 text-gray-500"
                              }`}
                            >
                              {provider.isActive ? <CheckCircle className="w-5 h-5" /> : <Shield className="w-5 h-5" />}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center flex-wrap gap-2">
                                <h4 className="font-bold text-white text-sm sm:text-base truncate max-w-[180px] sm:max-w-none">
                                  {provider.name}
                                </h4>
                                {provider.isActive && (
                                  <span className="text-[9px] bg-rose-500 text-white px-1.5 py-0.5 rounded font-black uppercase tracking-wider">
                                    Active
                                  </span>
                                )}
                                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700">
                                  {provider.apiFormat || "openai-compatible"}
                                </span>
                                {provider.enableWebServerTools && (
                                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                    WEB PROXY ON
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-gray-400 font-mono mt-1 truncate max-w-[260px] sm:max-w-md">
                                {provider.modelId || "Auto-discovery"} • ctx {((provider.contextWindow || 32768) / 1024).toFixed(0)}K
                                {provider.fallbackModels?.length ? ` • ${provider.fallbackModels.length} fallback(s)` : ""}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-2 w-full sm:w-auto border-t sm:border-0 border-white/5 pt-2.5 sm:pt-0">
                            <button
                              onClick={() => toggleActive(idx)}
                              className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                                provider.isActive
                                  ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                                  : "bg-gray-800 text-gray-300 hover:bg-gray-700 border border-transparent"
                              }`}
                            >
                              {provider.isActive ? "Deactivate" : "Activate"}
                            </button>
                            <button
                              onClick={() => handleEdit(idx)}
                              className="p-2 hover:bg-white/5 rounded-lg text-gray-400 transition"
                              title="Edit Provider"
                            >
                              <Settings className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDelete(idx)}
                              className="p-2 hover:bg-red-500/10 rounded-lg text-red-500 transition"
                              title="Delete Provider"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <div className="flex items-center justify-between">
                <h3 className="text-white font-bold">
                  {editingIndex === -1 ? "Add Custom GPU Provider" : "Edit Custom Provider"}
                </h3>
                <button
                  onClick={() => setEditingIndex(null)}
                  className="text-xs text-gray-400 hover:text-white px-2.5 py-1 rounded bg-white/5"
                >
                  Back to List
                </button>
              </div>

              <div className="grid gap-4">
                {/* Provider Name & API Format */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1.5">
                      Provider Name
                    </label>
                    <input
                      type="text"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="e.g. Colab T4 vLLM or RunPod Qwen"
                      className="w-full bg-[#1c1c24] border border-[#2d2d38] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-rose-500 transition"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1.5">
                      API Format
                    </label>
                    <select
                      value={form.apiFormat || "openai-compatible"}
                      onChange={(e) => setForm({ ...form, apiFormat: e.target.value as CustomApiFormat })}
                      className="w-full bg-[#1c1c24] border border-[#2d2d38] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-rose-500 transition font-mono"
                    >
                      <option value="openai-compatible">OpenAI-Compatible Chat Completions (/v1)</option>
                      <option value="ollama-native">Ollama Native (/api/chat & /api/tags)</option>
                      <option value="anthropic-compatible">Anthropic-Compatible (/v1/messages)</option>
                    </select>
                  </div>
                </div>

                {/* API Base URL */}
                <div>
                  <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1.5">
                    GPU Server API Base URL
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={form.baseUrl}
                      onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                      placeholder="https://<your-tunnel-or-runpod-url>/v1"
                      className="w-full bg-[#1c1c24] border border-[#2d2d38] rounded-lg px-4 py-2.5 pl-10 text-sm text-white focus:outline-none focus:border-rose-500 transition font-mono"
                    />
                    <ExternalLink className="w-4 h-4 text-gray-500 absolute left-3.5 top-3" />
                  </div>
                  <p className="text-[10px] text-gray-400 mt-1.5 leading-relaxed">
                    Use <code className="text-rose-300">https://&lt;your-tunnel-or-runpod-url&gt;/v1</code> for vLLM / OpenAI-compatible endpoints.
                    Note: Native <code className="text-zinc-300">OLLAMA_BASE_URL</code> does not send an API key by default — for secured remote Ollama/vLLM tunnels, Custom Providers with a Bearer token is the cleaner route.
                  </p>
                </div>

                {/* API Key / Bearer Token & Context Window */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1.5">
                      Optional API Key / Bearer Token
                    </label>
                    <input
                      type="password"
                      value={form.apiKey || ""}
                      onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                      placeholder="Stored in server vault — leave blank to keep current"
                      className="w-full bg-[#1c1c24] border border-[#2d2d38] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-rose-500 transition font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-400 uppercase mb-1.5">
                      GPU Context Window (Tokens)
                    </label>
                    <input
                      type="number"
                      min={2048}
                      step={4096}
                      value={form.contextWindow ?? 32768}
                      onChange={(e) => setForm({ ...form, contextWindow: Number(e.target.value) })}
                      className="w-full bg-[#1c1c24] border border-[#2d2d38] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-rose-500 transition font-mono"
                    />
                  </div>
                </div>

                {/* Small / Free GPU Watchouts Banner */}
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                    showSmallContextWarning
                      ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                      : "bg-[#16161e] border-[#262632] text-gray-300"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        showSmallContextWarning ? "text-amber-400" : "text-rose-400"
                      }`}
                    />
                    <div className="space-y-1">
                      <span className="font-bold block">
                        Small / Free GPU Watchouts (15–16 GB T4 / vLLM / Ollama)
                      </span>
                      <p className="text-[11px] text-gray-400 leading-relaxed">
                        Coding agents send 20k–30k+ token system & tool prompts even for simple messages. Ensure your vLLM/Ollama server runs with{" "}
                        <span className="text-white font-semibold">≥32K context</span> and tool-calling enabled, otherwise requests will exceed context or fail.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#0e0e13] border border-[#24242e] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.enableToolCalling ?? true}
                        onChange={(e) => setForm({ ...form, enableToolCalling: e.target.checked })}
                        className="w-4 h-4 rounded border-gray-700 bg-gray-800 text-rose-500"
                      />
                      <span className="text-[11px] flex items-center gap-1.5 font-medium text-gray-200">
                        <Wrench className="w-3.5 h-3.5 text-rose-400" />
                        Enable Tool Calling Loop
                      </span>
                    </label>

                    <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#0e0e13] border border-[#24242e] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.enableWebServerTools ?? false}
                        onChange={(e) => setForm({ ...form, enableWebServerTools: e.target.checked })}
                        className="w-4 h-4 rounded border-gray-700 bg-gray-800 text-rose-500"
                      />
                      <span className="text-[11px] flex items-center gap-1.5 font-medium text-gray-200">
                        <Globe className="w-3.5 h-3.5 text-emerald-400" />
                        Proxy Web Tools (ENABLE_WEB_SERVER_TOOLS)
                      </span>
                    </label>
                  </div>
                  <p className="text-[10px] text-gray-500 leading-relaxed">
                    Server-side WebSearch isn't supported natively on OpenAI-compatible upstreams (vLLM, Ollama, NVIDIA NIM). Enable Proxy Web Tools above to inject real-time server web results into GPU prompts.
                  </p>
                </div>

                {/* Model IDs (One per line, empty for auto-discovery) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[11px] font-bold text-gray-400 uppercase">
                      Model IDs (one per line — leave empty for auto-discovery)
                    </label>
                    {form.modelId && (
                      <span className="text-[10px] font-mono text-rose-400">
                        Primary: {form.modelId}
                      </span>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    value={modelIdsText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setModelIdsText(val);
                      const firstLine = val.split("\n").map((s) => s.trim()).filter(Boolean)[0] || "";
                      setForm((prev) => ({ ...prev, modelId: firstLine }));
                    }}
                    placeholder={"Qwen/Qwen2.5-Coder-7B-Instruct\nmeta-llama/Llama-3.1-8B-Instruct\n(or leave empty and click Test & Auto-Discover)"}
                    className="w-full bg-[#1c1c24] border border-[#2d2d38] rounded-lg px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-rose-500 transition font-mono"
                  />
                </div>

                {/* Live HuggingFace Hub Open-Source Model Search */}
                <div className="p-3.5 rounded-xl bg-[#15151c] border border-[#252530] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-gray-300 uppercase flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      HuggingFace Hub Live Model Finder
                    </span>
                    <span className="text-[10px] font-mono text-gray-500">huggingface.co/api</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={hfQuery}
                      onChange={(e) => setHfQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleSearchHf();
                        }
                      }}
                      placeholder="Search open-source HF models (e.g. Qwen2, Llama-3, DeepSeek)..."
                      className="flex-1 bg-[#0e0e13] border border-[#2b2b36] rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-rose-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => handleSearchHf()}
                      disabled={isSearchingHf}
                      className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white rounded-lg flex items-center gap-1.5 transition"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {isSearchingHf ? "Searching..." : "Search Hub"}
                    </button>
                  </div>
                  {hfError && <p className="text-[11px] text-red-400">{hfError}</p>}
                  {hfResults.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                      {hfResults.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => appendModelId(m.id)}
                          className="text-[10px] px-2 py-1 rounded bg-[#0c0c10] border border-[#282834] hover:border-rose-500/40 text-gray-300 hover:text-white font-mono flex items-center gap-1.5 transition"
                          title={`Click to add ${m.id} (${m.downloads?.toLocaleString() || 0} downloads)`}
                        >
                          <Plus className="w-2.5 h-2.5 text-rose-400" />
                          <span>{m.id}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Test & Auto-Discover */}
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={isTesting || !form.baseUrl}
                    className="w-full py-2.5 bg-[#1c1c24] hover:bg-[#252530] border border-[#2d2d38] text-gray-200 rounded-lg font-semibold text-xs uppercase tracking-wider transition flex items-center justify-center gap-2"
                  >
                    {isTesting ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-gray-500 border-t-rose-400 rounded-full animate-spin" />
                        Probing GPU Endpoint & Auto-Discovering Models...
                      </>
                    ) : (
                      <>
                        <ExternalLink className="w-4 h-4" /> Test Connection & Auto-Discover Models
                      </>
                    )}
                  </button>

                  {testResult && (
                    <div
                      className={`p-3 rounded-lg border text-xs animate-in fade-in duration-200 ${
                        testResult.success
                          ? "bg-emerald-500/5 border-emerald-500/20 text-emerald-300"
                          : "bg-red-500/5 border-red-500/20 text-red-300"
                      }`}
                    >
                      <div className="flex items-start gap-2 font-medium">
                        {testResult.success ? (
                          <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        ) : (
                          <X className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        )}
                        <div className="flex-1 whitespace-pre-wrap leading-relaxed">{testResult.message}</div>
                      </div>
                      {testResult.models && testResult.models.length > 0 && (
                        <div className="mt-3 space-y-1.5">
                          <p className="text-[10px] text-gray-400 uppercase font-bold">
                            Discovered Models — Click to add / select primary:
                          </p>
                          <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                            {testResult.models.map((m, idx) => (
                              <button
                                key={`${m}-${idx}`}
                                type="button"
                                onClick={() => {
                                  appendModelId(m);
                                  setForm((prev) => ({ ...prev, modelId: m }));
                                }}
                                className={`text-[10px] px-2 py-1 rounded border font-mono transition ${
                                  form.modelId === m
                                    ? "bg-rose-500/20 border-rose-500/40 text-rose-200"
                                    : "bg-white/5 border-white/10 text-gray-400 hover:border-rose-500/30 hover:text-white"
                                }`}
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Fallback Cloud Models (OpenRouter / Groq / Gemini) */}
                <div className="p-3.5 rounded-xl bg-[#15151c] border border-[#252530] space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-400" />
                    <span className="text-[11px] font-bold text-gray-200 uppercase">
                      Fallback Cloud Models (if GPU session times out)
                    </span>
                  </div>
                  <input
                    type="text"
                    value={fallbackInput}
                    onChange={(e) => setFallbackInput(e.target.value)}
                    placeholder="Comma-separated model IDs, e.g. llama-3.3-70b-versatile, gemini-2.5-flash"
                    className="w-full bg-[#0e0e13] border border-[#2b2b36] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {fallbackCandidates.map((fbId) => {
                      const active = selectedFallbackList.includes(fbId);
                      return (
                        <button
                          key={fbId}
                          type="button"
                          onClick={() => toggleFallbackModel(fbId)}
                          className={`text-[10px] px-2 py-1 rounded border font-mono transition ${
                            active
                              ? "bg-indigo-500/20 border-indigo-500/40 text-indigo-300"
                              : "bg-[#0c0c10] border-[#262632] text-gray-400 hover:text-gray-200"
                          }`}
                        >
                          {active ? "✓ " : "+ "}
                          {fbId}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Activate as Default */}
                <div className="flex items-center gap-3 p-3.5 bg-rose-500/5 rounded-xl border border-rose-500/15">
                  <input
                    type="checkbox"
                    id="isActiveCustom"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                    className="w-4 h-4 rounded border-gray-700 bg-gray-800 text-rose-600 focus:ring-rose-500"
                  />
                  <label htmlFor="isActiveCustom" className="text-xs sm:text-sm text-gray-200 font-medium cursor-pointer">
                    Set this GPU provider as Active (Apply to Chat immediately)
                  </label>
                </div>
              </div>

              <button
                onClick={handleSaveForm}
                className="w-full py-3 bg-white text-black hover:bg-gray-200 rounded-lg font-bold transition flex items-center justify-center gap-2 shadow-xl shadow-white/5"
              >
                <Save className="w-4 h-4" />
                Save & Apply GPU Config
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-[#16161c] border-t border-[#23232c] flex justify-between items-center px-6">
          <div className="flex items-center gap-2 text-[10px] text-gray-400 uppercase font-bold tracking-widest">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Gateway Ready
          </div>
          <p className="text-[10px] text-gray-500 font-mono">
            Saved locally in encrypted browser storage
          </p>
        </div>
      </div>
    </div>
  );
}
