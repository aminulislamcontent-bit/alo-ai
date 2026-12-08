import React, { useMemo, useState } from "react";
import {
  GitBranch,
  Zap,
  Coins,
  Search,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Play,
  Shield,
  Clock,
  Key
} from "lucide-react";
import { ModelInfo, OpenRoutingConfig, ProviderInfo, RoutingMode } from "../types";
import { isModelFree } from "../core/agents/modelRouter";

interface OpenRouterHubProps {
  models: ModelInfo[];
  providers: ProviderInfo[];
  routingMode: RoutingMode;
  onChangeRoutingMode: (mode: RoutingMode) => void;
  config: OpenRoutingConfig;
  onUpdateConfig: (next: OpenRoutingConfig) => void;
  cooldownMap: Record<string, number>;
  onClearCooldowns: () => void;
  onSelectModelAndChat: (modelId: string) => void;
  onActivateCascadeAndChat: () => void;
  onUpdateApiKey: (providerId: string, key: string) => void;
  onValidateKey: (providerId: string) => void;
  openRouterApiKey?: string;
}

export default function OpenRouterHub({
  models,
  providers,
  routingMode,
  onChangeRoutingMode,
  config,
  onUpdateConfig,
  cooldownMap,
  onClearCooldowns,
  onSelectModelAndChat,
  onActivateCascadeAndChat,
  onUpdateApiKey,
  onValidateKey,
  openRouterApiKey = ""
}: OpenRouterHubProps) {
  const [tierFilter, setTierFilter] = useState<"all" | "free" | "paid">("all");
  const [providerFilter, setProviderFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [keyInput, setKeyInput] = useState(openRouterApiKey);
  const [creditStatus, setCreditStatus] = useState<any>(null);
  const [creditError, setCreditError] = useState<string | null>(null);
  const [isCheckingCredits, setIsCheckingCredits] = useState(false);

  const openRouterProvider = providers.find((p) => p.id === "openrouter");
  const now = Date.now();

  const activeCooldowns = useMemo(() => {
    return Object.entries(cooldownMap).filter(([_, until]) => until > now);
  }, [cooldownMap, now]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models
      .filter((m) => {
        const free = isModelFree(m);
        if (tierFilter === "free" && !free) return false;
        if (tierFilter === "paid" && free) return false;
        if (providerFilter !== "all" && m.provider !== providerFilter) return false;
        if (!q) return true;
        return (
          m.id.toLowerCase().includes(q) ||
          (m.displayName || "").toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q)
        );
      })
      .slice(0, 80);
  }, [models, tierFilter, providerFilter, searchQuery]);

  const freeCount = useMemo(() => models.filter((m) => isModelFree(m)).length, [models]);
  const paidCount = useMemo(() => models.filter((m) => !isModelFree(m)).length, [models]);

  const addToQueue = (tier: "free" | "paid", modelId: string) => {
    if (tier === "free") {
      if (config.freeModelsQueue.includes(modelId)) return;
      onUpdateConfig({
        ...config,
        freeModelsQueue: [...config.freeModelsQueue, modelId]
      });
    } else {
      if (config.paidModelsQueue.includes(modelId)) return;
      onUpdateConfig({
        ...config,
        paidModelsQueue: [...config.paidModelsQueue, modelId]
      });
    }
  };

  const removeFromQueue = (tier: "free" | "paid", modelId: string) => {
    if (tier === "free") {
      onUpdateConfig({
        ...config,
        freeModelsQueue: config.freeModelsQueue.filter((id) => id !== modelId)
      });
    } else {
      onUpdateConfig({
        ...config,
        paidModelsQueue: config.paidModelsQueue.filter((id) => id !== modelId)
      });
    }
  };

  const moveInQueue = (tier: "free" | "paid", index: number, dir: -1 | 1) => {
    const list = tier === "free" ? [...config.freeModelsQueue] : [...config.paidModelsQueue];
    const target = index + dir;
    if (target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    onUpdateConfig({
      ...config,
      ...(tier === "free" ? { freeModelsQueue: list } : { paidModelsQueue: list })
    });
  };

  const handleCheckOpenRouterCredits = async () => {
    const keyToUse = keyInput.trim() || openRouterApiKey;
    if (!keyToUse) {
      setCreditError("Enter an OpenRouter API key first.");
      return;
    }
    setIsCheckingCredits(true);
    setCreditError(null);
    try {
      const res = await fetch("/api/openrouter/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: keyToUse })
      });
      const data = await res.json();
      if (data.success) {
        setCreditStatus(data.data);
      } else {
        setCreditError(data.error || "Failed to query OpenRouter key status.");
      }
    } catch (err: any) {
      setCreditError(err.message || "Network error checking OpenRouter credits.");
    } finally {
      setIsCheckingCredits(false);
    }
  };

  const distinctProviders = useMemo(
    () => Array.from(new Set(models.map((m) => m.provider))).sort(),
    [models]
  );

  return (
    <div className="flex flex-col h-full bg-[#0b0b0e] text-gray-200 p-6 md:p-8 lg:p-10 overflow-y-auto font-sans">
      <div className="max-w-5xl mx-auto w-full space-y-6 fade-in">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1f1f26] pb-6">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 bg-rose-500/10 border border-rose-500/20 flex items-center justify-center shrink-0">
              <GitBranch className="w-5 h-5 text-rose-400" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight font-display uppercase">
                Open Routing &amp; Free-to-Paid Failover
              </h1>
              <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">
                Use both Free ($0) and Paid models OpenRouter-style. When a free model hits a limit (429/402) or fails, Alo AI automatically starts the next free model — and optionally falls back to paid models.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onActivateCascadeAndChat}
            className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-mono font-bold uppercase tracking-wider flex items-center gap-2 shrink-0 transition"
          >
            <Play className="w-3.5 h-3.5" />
            {routingMode === "open_cascade" ? "Cascade Active • Open Chat" : "Enable Cascade & Chat"}
          </button>
        </div>

        {/* OpenRouter API Key & Live Credit Monitor */}
        <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono flex items-center gap-2">
                <Key className="w-4 h-4" /> OpenRouter Gateway &amp; Credit Monitor
              </h2>
              <p className="text-[11px] text-gray-400 mt-1">
                One OpenRouter key unlocks both <span className="text-emerald-300 font-semibold">:free</span> models and paid frontier models with native <code className="text-gray-300">models[]</code> failover.
              </p>
            </div>
            {openRouterProvider?.hasKey ? (
              <span className="text-[10px] font-mono px-2.5 py-1 bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 self-start">
                OPENROUTER KEY SET
              </span>
            ) : (
              <span className="text-[10px] font-mono px-2.5 py-1 bg-amber-500/10 border border-amber-500/25 text-amber-300 self-start">
                KEY NOT SET
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value);
                onUpdateApiKey("openrouter", e.target.value);
              }}
              placeholder="sk-or-v1-..."
              className="flex-1 bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-rose-500"
            />
            <button
              type="button"
              onClick={() => onValidateKey("openrouter")}
              className="px-3.5 py-2 bg-[#1a1a22] hover:bg-[#242430] border border-[#2c2c38] text-xs font-mono font-bold text-gray-200 transition"
            >
              Sync OpenRouter Models
            </button>
            <button
              type="button"
              onClick={handleCheckOpenRouterCredits}
              disabled={isCheckingCredits}
              className="px-3.5 py-2 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-300 text-xs font-mono font-bold transition"
            >
              {isCheckingCredits ? "Checking..." : "Check Quota / Credits"}
            </button>
          </div>

          {creditError && <p className="text-xs text-red-400">{creditError}</p>}
          {creditStatus && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-xs font-mono">
              <div className="p-2.5 bg-[#0b0b0e] border border-[#1f1f28]">
                <span className="text-[9px] text-gray-500 block">TIER</span>
                <span className="text-emerald-300 font-bold">
                  {creditStatus.is_free_tier ? "Free Tier" : "Paid / Credits"}
                </span>
              </div>
              <div className="p-2.5 bg-[#0b0b0e] border border-[#1f1f28]">
                <span className="text-[9px] text-gray-500 block">USAGE</span>
                <span className="text-white font-bold">
                  ${Number(creditStatus.usage || 0).toFixed(4)}
                </span>
              </div>
              <div className="p-2.5 bg-[#0b0b0e] border border-[#1f1f28]">
                <span className="text-[9px] text-gray-500 block">LIMIT REMAINING</span>
                <span className="text-amber-300 font-bold">
                  {creditStatus.limit_remaining !== null && creditStatus.limit_remaining !== undefined
                    ? `$${Number(creditStatus.limit_remaining).toFixed(4)}`
                    : "Unlimited / Account"}
                </span>
              </div>
              <div className="p-2.5 bg-[#0b0b0e] border border-[#1f1f28]">
                <span className="text-[9px] text-gray-500 block">LABEL</span>
                <span className="text-gray-300 truncate block">{creditStatus.label || "Active Key"}</span>
              </div>
            </div>
          )}
        </div>

        {/* Failover Behavior Switches */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <label className="p-3.5 bg-[#111116] border border-[#1f1f26] flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={routingMode === "open_cascade"}
              onChange={(e) => onChangeRoutingMode(e.target.checked ? "open_cascade" : "best_match")}
              className="mt-0.5 accent-rose-500"
            />
            <div>
              <span className="text-xs font-bold text-white block">Cascade Mode Active</span>
              <span className="text-[10px] text-gray-500 block mt-0.5">
                Walk Tier 1 Free queue → Tier 2 Paid queue on every prompt.
              </span>
            </div>
          </label>

          <label className="p-3.5 bg-[#111116] border border-[#1f1f26] flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoCascadeOnLimit}
              onChange={(e) => onUpdateConfig({ ...config, autoCascadeOnLimit: e.target.checked })}
              className="mt-0.5 accent-emerald-500"
            />
            <div>
              <span className="text-xs font-bold text-white block">Auto-Switch on Limit</span>
              <span className="text-[10px] text-gray-500 block mt-0.5">
                On 429/402/timeout, cool down exhausted model &amp; try next immediately.
              </span>
            </div>
          </label>

          <label className="p-3.5 bg-[#111116] border border-[#1f1f26] flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.allowPaidFallback}
              onChange={(e) => onUpdateConfig({ ...config, allowPaidFallback: e.target.checked })}
              className="mt-0.5 accent-amber-500"
            />
            <div>
              <span className="text-xs font-bold text-white block">Allow Paid Fallback</span>
              <span className="text-[10px] text-gray-500 block mt-0.5">
                Only switch to Paid queue after all Free models are exhausted.
              </span>
            </div>
          </label>

          <label className="p-3.5 bg-[#111116] border border-[#1f1f26] flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={config.useOpenRouterNativeFallback}
              onChange={(e) => onUpdateConfig({ ...config, useOpenRouterNativeFallback: e.target.checked })}
              className="mt-0.5 accent-indigo-500"
            />
            <div>
              <span className="text-xs font-bold text-white block">OpenRouter Native Array</span>
              <span className="text-[10px] text-gray-500 block mt-0.5">
                Pass <code className="text-gray-300">models[]</code> to OpenRouter for upstream backup.
              </span>
            </div>
          </label>
        </div>

        {/* Active Cooldown Banner */}
        {activeCooldowns.length > 0 && (
          <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-amber-200">
              <Clock className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>{activeCooldowns.length}</strong> model(s) currently cooled down due to rate-limit/exhaustion and automatically skipped:{" "}
                <span className="font-mono text-[11px]">{activeCooldowns.map(([id]) => id).join(", ")}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={onClearCooldowns}
              className="px-3 py-1 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[10px] font-mono font-bold uppercase shrink-0"
            >
              Reset Cooldowns
            </button>
          </div>
        )}

        {/* Ordered Cascade Queues */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Tier 1: Free Models Queue */}
          <div className="p-4 bg-[#111116] border border-emerald-500/20 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-emerald-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5" /> Tier 1: Free Models Chain (Tried First)
                </h3>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  If #1 hits rate limit or runs out, #2 starts automatically.
                </p>
              </div>
              <span className="text-[10px] font-mono text-emerald-300 bg-emerald-500/10 px-2 py-0.5 border border-emerald-500/25">
                {config.freeModelsQueue.length} queued
              </span>
            </div>

            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {config.freeModelsQueue.length === 0 ? (
                <div className="p-4 text-center text-xs text-gray-500 border border-dashed border-[#24242f]">
                  No free models queued. Click "+ Free Queue" in the catalog below.
                </div>
              ) : (
                config.freeModelsQueue.map((id, idx) => {
                  const isCooled = (cooldownMap[id] || 0) > now;
                  return (
                    <div
                      key={id}
                      className={`px-3 py-2 bg-[#0b0b0e] border flex items-center justify-between gap-2 ${
                        isCooled ? "border-amber-500/40 opacity-75" : "border-[#1f1f28]"
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="text-[10px] font-mono text-emerald-400 font-bold">#{idx + 1}</span>
                        <span className="text-xs font-mono text-gray-200 truncate">{id}</span>
                        {isCooled && (
                          <span className="text-[9px] font-mono px-1.5 py-0.5 bg-amber-500/15 text-amber-300">
                            COOLDOWN
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveInQueue("free", idx, -1)}
                          className="p-1 text-gray-500 hover:text-white"
                          title="Move up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveInQueue("free", idx, 1)}
                          className="p-1 text-gray-500 hover:text-white"
                          title="Move down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFromQueue("free", id)}
                          className="p-1 text-gray-500 hover:text-red-400"
                          title="Remove"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Tier 2: Paid Fallback Queue */}
          <div className="p-4 bg-[#111116] border border-amber-500/20 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-amber-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5" /> Tier 2: Paid Fallback Chain
                </h3>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  {config.allowPaidFallback
                    ? "Automatically takes over only if all Free models fail or exhaust."
                    : "Disabled — will stop if all Free models fail."}
                </p>
              </div>
              <span className="text-[10px] font-mono text-amber-300 bg-amber-500/10 px-2 py-0.5 border border-amber-500/25">
                {config.paidModelsQueue.length} queued
              </span>
            </div>

            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {config.paidModelsQueue.length === 0 ? (
                <div className="p-4 text-center text-xs text-gray-500 border border-dashed border-[#24242f]">
                  No paid fallback models queued. Click "+ Paid Queue" below.
                </div>
              ) : (
                config.paidModelsQueue.map((id, idx) => {
                  const isCooled = (cooldownMap[id] || 0) > now;
                  return (
                    <div
                      key={id}
                      className={`px-3 py-2 bg-[#0b0b0e] border flex items-center justify-between gap-2 ${
                        isCooled ? "border-red-500/40 opacity-75" : "border-[#1f1f28]"
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="text-[10px] font-mono text-amber-400 font-bold">#{idx + 1}</span>
                        <span className="text-xs font-mono text-gray-200 truncate">{id}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveInQueue("paid", idx, -1)}
                          className="p-1 text-gray-500 hover:text-white"
                          title="Move up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveInQueue("paid", idx, 1)}
                          className="p-1 text-gray-500 hover:text-white"
                          title="Move down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFromQueue("paid", id)}
                          className="p-1 text-gray-500 hover:text-red-400"
                          title="Remove"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Live Model Directory (Free + Paid) */}
        <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-bold text-white uppercase tracking-widest font-mono">
                Unified Model Pool ({freeCount} Free / {paidCount} Paid)
              </h2>
              <p className="text-[11px] text-gray-400 mt-0.5">
                Live catalog merged from OpenRouter &amp; connected providers. Add any free or paid model directly into your failover chain.
              </p>
            </div>

            <div className="flex gap-1.5">
              {(["all", "free", "paid"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTierFilter(t)}
                  className={`px-3 py-1.5 text-[11px] font-mono uppercase border transition ${
                    tierFilter === t
                      ? "bg-rose-500/15 border-rose-500/35 text-rose-300 font-bold"
                      : "bg-[#0b0b0e] border-[#22222c] text-gray-400 hover:text-white"
                  }`}
                >
                  {t === "all" ? `All (${models.length})` : t === "free" ? `Free ($0) (${freeCount})` : `Paid (${paidCount})`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search models (e.g. :free, deepseek, qwen, llama, claude, gpt, gemini)..."
                className="w-full bg-[#0b0b0e] border border-[#24242f] pl-9 pr-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-rose-500"
              />
            </div>
            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              className="bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-gray-200 focus:outline-none"
            >
              <option value="all">All Providers</option>
              {distinctProviders.map((p) => (
                <option key={p} value={p}>
                  {p.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
            {filteredCatalog.map((m) => {
              const free = isModelFree(m);
              const inFreeQueue = config.freeModelsQueue.includes(m.id);
              const inPaidQueue = config.paidModelsQueue.includes(m.id);

              return (
                <div
                  key={`${m.provider}-${m.id}`}
                  className="p-3 bg-[#0b0b0e] border border-[#1f1f28] flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-gray-100 truncate">{m.displayName}</span>
                        <span
                          className={`text-[9px] font-mono px-1.5 py-0.5 border uppercase ${
                            free
                              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                              : "bg-amber-500/10 border-amber-500/25 text-amber-300"
                          }`}
                        >
                          {free ? "FREE" : "PAID"}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-gray-500 truncate mt-0.5">
                        {m.provider.toUpperCase()} • {m.id}
                      </div>
                    </div>

                    <div className="text-right font-mono text-[10px] text-gray-400 shrink-0">
                      <div>{Math.round((m.contextWindow || 128000) / 1000)}K ctx</div>
                      <div className={free ? "text-emerald-400" : "text-amber-300"}>
                        {free
                          ? "$0.00 / 1M"
                          : `$${m.pricing?.inputPer1M ?? 0} / $${m.pricing?.outputPer1M ?? 0}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1 border-t border-[#17171f]">
                    <button
                      type="button"
                      onClick={() => addToQueue(free ? "free" : "paid", m.id)}
                      disabled={free ? inFreeQueue : inPaidQueue}
                      className={`px-2.5 py-1 text-[10px] font-mono font-bold border transition flex items-center gap-1 ${
                        (free ? inFreeQueue : inPaidQueue)
                          ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                          : "bg-[#15151d] hover:bg-[#1f1f2a] border-[#292935] text-gray-200"
                      }`}
                    >
                      {(free ? inFreeQueue : inPaidQueue) ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" /> Queued
                        </>
                      ) : (
                        <>
                          <Plus className="w-3 h-3" /> {free ? "+ Free Queue" : "+ Paid Queue"}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectModelAndChat(m.id)}
                      className="ml-auto px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[10px] font-mono font-bold transition"
                    >
                      Use in Chat
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
