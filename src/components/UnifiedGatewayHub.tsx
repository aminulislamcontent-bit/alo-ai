import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Cloud,
  Code2,
  Copy,
  Database,
  Download,
  FileText,
  Gauge,
  Globe,
  HeartPulse,
  Key,
  Layers,
  Lock,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Search,
  Server,
  Shield,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  Users,
  Zap
} from "lucide-react";
import {
  AccountAuthType,
  AccountRotationStrategy,
  AloKeyScope,
  ComboTarget,
  CompressionMode,
  CustomProvider,
  GatewayStateSnapshot,
  ProviderAccount,
  ProviderCapability,
  SmartCombo
} from "../types";
import {
  ECOSYSTEM_GATEWAYS,
  EcosystemCategory,
  EcosystemGatewayItem
} from "../data/gatewayEcosystem";
import { copyTextToClipboard } from "../core/utils/clipboard";

interface UnifiedGatewayHubProps {
  customProviders?: CustomProvider[];
  onAskAiWithPrompt?: (prompt: string) => void;
}

type AdminSection =
  | "registry"
  | "accounts"
  | "add-provider"
  | "keys"
  | "models"
  | "routing"
  | "fallback"
  | "free-tier"
  | "quotas"
  | "analytics"
  | "health"
  | "integrations"
  | "audit-logs"
  | "security";

const ADMIN_SECTIONS: Array<{
  id: AdminSection;
  label: string;
  group: "Providers" | "Gateway" | "Observability" | "Governance";
  icon: any;
}> = [
  { id: "registry", label: "Provider Registry", group: "Providers", icon: Database },
  { id: "accounts", label: "Connected Accounts", group: "Providers", icon: Users },
  { id: "add-provider", label: "Add Provider", group: "Providers", icon: Plus },
  { id: "models", label: "Model Registry", group: "Gateway", icon: Layers },
  { id: "routing", label: "Routing Rules", group: "Gateway", icon: Route },
  { id: "fallback", label: "Smart Fallback", group: "Gateway", icon: Zap },
  { id: "free-tier", label: "Free Tier Manager", group: "Gateway", icon: Sparkles },
  { id: "quotas", label: "Quota Dashboard", group: "Observability", icon: Gauge },
  { id: "analytics", label: "Usage Analytics", group: "Observability", icon: BarChart3 },
  { id: "health", label: "Health Monitoring", group: "Observability", icon: HeartPulse },
  { id: "keys", label: "API Keys", group: "Governance", icon: Key },
  { id: "integrations", label: "Project Integrations", group: "Governance", icon: Code2 },
  { id: "audit-logs", label: "Audit Logs", group: "Governance", icon: FileText },
  { id: "security", label: "Security Settings", group: "Governance", icon: Lock }
];

const ALL_SCOPES: AloKeyScope[] = [
  "chat",
  "combos",
  "image",
  "video",
  "audio",
  "embeddings",
  "tools",
  "admin"
];

const COMPRESSION_OPTIONS: Array<{ value: CompressionMode; label: string; desc: string }> = [
  { value: "off", label: "Off (Raw)", desc: "No token rewriting" },
  { value: "rtk", label: "RTK Compactor", desc: "Deduplicates system lines & minifies JSON/logs" },
  { value: "caveman_lite", label: "Caveman Lite", desc: "Strips filler + concise hint" },
  { value: "caveman_full", label: "Caveman Ultra", desc: "Terse technical output directive" },
  { value: "stacked", label: "Stacked RTK + Caveman", desc: "Maximum token savings" }
];

const CAPABILITY_OPTIONS: ProviderCapability[] = [
  "chat",
  "coding",
  "reasoning",
  "vision",
  "embeddings",
  "image",
  "video",
  "tts",
  "stt",
  "translation",
  "web_search",
  "web_fetch",
  "local"
];

export default function UnifiedGatewayHub({
  customProviders = []
}: UnifiedGatewayHubProps) {
  const [activeSection, setActiveSection] = useState<AdminSection>("registry");
  const [state, setState] = useState<GatewayStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Registry Filter
  const [regSearch, setRegSearch] = useState("");
  const [regCatFilter, setRegCatFilter] = useState<string>("all");

  // Add Provider Account Form
  const [acctProvider, setAcctProvider] = useState("google");
  const [acctLabel, setAcctLabel] = useState("");
  const [acctAuthType, setAcctAuthType] = useState<AccountAuthType>("api_key");
  const [acctSecret, setAcctSecret] = useState("");
  const [acctBaseUrl, setAcctBaseUrl] = useState("");
  const [acctPriority, setAcctPriority] = useState(1);
  const [acctWeight, setAcctWeight] = useState(100);
  const [acctQuota, setAcctQuota] = useState(1500000);
  const [acctExpiresAt, setAcctExpiresAt] = useState("");

  // Account Secret Rotation / Edit inline
  const [editingAcctId, setEditingAcctId] = useState<string | null>(null);
  const [rotateSecretInput, setRotateSecretInput] = useState("");
  const [verifyingIds, setVerifyingIds] = useState<Record<string, boolean>>({});
  const [verifyingAll, setVerifyingAll] = useState(false);

  // Custom Plugin Registration Form
  const [pluginId, setPluginId] = useState("");
  const [pluginName, setPluginName] = useState("");
  const [pluginBaseUrl, setPluginBaseUrl] = useState("");
  const [pluginModels, setPluginModels] = useState("");
  const [pluginCaps, setPluginCaps] = useState<ProviderCapability[]>(["chat", "coding"]);

  // API Keys Form
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyApp, setNewKeyApp] = useState("Production App");
  const [newKeyProject, setNewKeyProject] = useState("default");
  const [newKeyRpm, setNewKeyRpm] = useState(120);
  const [newKeyQuota, setNewKeyQuota] = useState(2000000);
  const [newKeyBudgetUsd, setNewKeyBudgetUsd] = useState("");
  const [newKeyAllowedModels, setNewKeyAllowedModels] = useState("");
  const [newKeyScopes, setNewKeyScopes] = useState<AloKeyScope[]>([
    "chat",
    "combos",
    "image",
    "video",
    "audio",
    "embeddings",
    "tools"
  ]);
  const [revealedPlainKey, setRevealedPlainKey] = useState<string | null>(null);

  // Routing / Smart Combo Editor
  const [editingComboId, setEditingComboId] = useState<string>("alo-auto");
  const [comboId, setComboId] = useState("alo-auto");
  const [comboName, setComboName] = useState("ALO Auto Intelligent Router");
  const [comboDesc, setComboDesc] = useState("");
  const [comboStrategy, setComboStrategy] = useState<AccountRotationStrategy>("priority_failover");
  const [comboCompression, setComboCompression] = useState<CompressionMode>("rtk");
  const [comboLoopGuard, setComboLoopGuard] = useState(true);
  const [comboAllowPaid, setComboAllowPaid] = useState(true);
  const [comboTargets, setComboTargets] = useState<ComboTarget[]>([]);
  const [draftTargetProvider, setDraftTargetProvider] = useState("google");
  const [draftTargetModel, setDraftTargetModel] = useState("gemini-2.5-flash");
  const [draftTargetTier, setDraftTargetTier] = useState<"free" | "paid">("free");

  // Playground
  const [pgModel, setPgModel] = useState("alo-auto");
  const [pgCompression, setPgCompression] = useState<CompressionMode>("rtk");
  const [pgPrompt, setPgPrompt] = useState("Reply with OK and identify which model/provider answered.");
  const [pgRunning, setPgRunning] = useState(false);
  const [pgResult, setPgResult] = useState<any>(null);

  // Project Integrations & SDK
  const [snippetTool, setSnippetTool] = useState<
    "alo-sdk" | "claude-code" | "cursor" | "codex" | "opencode" | "curl" | "python"
  >("alo-sdk");
  const [selectedSnippetModel, setSelectedSnippetModel] = useState("alo-auto");
  const [sdkSource, setSdkSource] = useState<string>("");

  // Audit & Ledger Filter
  const [ledgerFilter, setLedgerFilter] = useState("");
  const [auditView, setAuditView] = useState<"admin" | "requests">("admin");

  // Proxy Form & Ecosystem
  const [proxyName, setProxyName] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [proxyProtocol, setProxyProtocol] = useState<"gateway_sidecar" | "http" | "https" | "socks5">("gateway_sidecar");
  const [ecoCategory, setEcoCategory] = useState<"All" | EcosystemCategory>("All");
  const [ecoSearch, setEcoSearch] = useState("");

  const originUrl = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const canonicalBaseUrl = state?.canonicalBaseUrl || "https://api.alolabs.net/v1";
  const runtimeBaseUrl =
    state?.tunnel?.publicBaseUrl && state.tunnel.tunnelProvider !== "local"
      ? `${state.tunnel.publicBaseUrl.replace(/\/+$/, "")}/v1`
      : `${originUrl}/v1`;

  const flash = (type: "ok" | "err", text: string) => {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 6000);
  };

  const handleCopy = async (id: string, text: string) => {
    await copyTextToClipboard(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const fetchState = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/gateway/state");
      const data = await res.json();
      if (data.success && data.state) {
        setState(data.state);
      }
    } catch (err: any) {
      flash("err", err?.message || "Failed to load gateway state.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchState();
    fetch("/api/gateway/sdk")
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.code) setSdkSource(d.code);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!state?.combos) return;
    const found = state.combos.find((c) => c.id === editingComboId);
    if (found) {
      setComboId(found.id);
      setComboName(found.name);
      setComboDesc(found.description);
      setComboStrategy(found.strategy);
      setComboCompression(found.compression);
      setComboLoopGuard(found.loopGuard);
      setComboAllowPaid(found.allowPaidFallback);
      setComboTargets(found.targets);
    }
  }, [editingComboId, state?.combos]);

  const providerOptions = useMemo(() => {
    const ids = (state?.providers || []).map((p) => p.id);
    return ids.length ? ids : ["google", "gemini-openai", "openrouter", "groq", "openai", "anthropic", "custom"];
  }, [state?.providers]);

  const stableAliases = useMemo(
    () => (state?.combos || []).filter((c) => c.isStableAlias),
    [state?.combos]
  );

  const discoveredModelList = useMemo(() => {
    const items: Array<{ provider: string; model: string; source: "verified_account" | "registry_sample" }> = [];
    const seen = new Set<string>();
    for (const acct of state?.accounts || []) {
      for (const m of acct.discoveredModels || []) {
        const key = `${acct.provider}:${m}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({ provider: acct.provider, model: m, source: "verified_account" });
        }
      }
    }
    for (const p of state?.providers || []) {
      for (const m of p.sampleModels || []) {
        const key = `${p.id}:${m}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({ provider: p.id, model: m, source: "registry_sample" });
        }
      }
    }
    return items;
  }, [state?.accounts, state?.providers]);

  // Actions
  const handleToggleRegistryProvider = async (id: string, currentlyEnabled: boolean) => {
    const res = await fetch(`/api/gateway/registry/${encodeURIComponent(id)}/toggle`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !currentlyEnabled })
    });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      flash("ok", `Provider "${id}" ${!currentlyEnabled ? "enabled" : "disabled"} in Central Registry.`);
    }
  };

  const handleDeleteCustomPlugin = async (id: string) => {
    const res = await fetch(`/api/gateway/registry/${encodeURIComponent(id)}`, { method: "DELETE" });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      flash("ok", `Deleted custom provider plugin "${id}".`);
    }
  };

  const handleRegisterCustomPlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pluginId.trim() || !pluginBaseUrl.trim()) {
      flash("err", "Plugin ID and Base URL are required.");
      return;
    }
    try {
      const res = await fetch("/api/gateway/registry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: pluginId.trim(),
          name: pluginName.trim() || pluginId.trim().toUpperCase(),
          defaultBaseUrl: pluginBaseUrl.trim(),
          capabilities: pluginCaps,
          sampleModels: pluginModels
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to register plugin");
      setState(data.state);
      setAcctProvider(data.provider.id);
      setPluginId("");
      setPluginName("");
      setPluginBaseUrl("");
      setPluginModels("");
      flash("ok", `Registered custom provider "${data.provider.name}" (${data.provider.id}).`);
    } catch (err: any) {
      flash("err", err.message);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acctLabel.trim()) {
      flash("err", "Account label is required.");
      return;
    }
    try {
      const res = await fetch("/api/gateway/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: acctProvider,
          label: acctLabel.trim(),
          authType: acctAuthType,
          secretKey: acctSecret.trim(),
          baseUrl: acctBaseUrl.trim() || undefined,
          priority: acctPriority,
          weight: acctWeight,
          dailyTokenQuota: acctQuota,
          expiresAt: acctExpiresAt.trim() || undefined
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to add account.");
      setState(data.state);
      setAcctLabel("");
      setAcctSecret("");
      setAcctBaseUrl("");
      setAcctExpiresAt("");
      setActiveSection("accounts");
      flash("ok", `Connected ${acctProvider.toUpperCase()} account "${data.account.label}". Click Verify to test live API connectivity.`);
    } catch (err: any) {
      flash("err", err.message);
    }
  };

  const handleVerifyAccount = async (id: string) => {
    setVerifyingIds((prev) => ({ ...prev, [id]: true }));
    try {
      const res = await fetch(`/api/gateway/accounts/${id}/verify`, { method: "POST" });
      const data = await res.json();
      if (data.state) setState(data.state);
      const v = data.verification;
      flash(
        v?.ok ? "ok" : "err",
        v?.ok
          ? `Verified live connection (${v.latencyMs}ms, ${v.discoveredModels?.length || 0} models discovered).`
          : `Verification failed: ${v?.error || "Unknown upstream error"}`
      );
    } catch (err: any) {
      flash("err", err.message);
    } finally {
      setVerifyingIds((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleVerifyAllAccounts = async () => {
    setVerifyingAll(true);
    try {
      const res = await fetch("/api/gateway/accounts/verify-all", { method: "POST" });
      const data = await res.json();
      if (data.state) setState(data.state);
      const okCount = (data.results || []).filter((r: any) => r.ok).length;
      flash("ok", `Batch verification complete: ${okCount}/${(data.results || []).length} accounts healthy.`);
    } catch (err: any) {
      flash("err", err.message);
    } finally {
      setVerifyingAll(false);
    }
  };

  const handleToggleAccount = async (acct: ProviderAccount) => {
    const res = await fetch(`/api/gateway/accounts/${acct.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !acct.isActive })
    });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      flash("ok", `Account "${acct.label}" ${!acct.isActive ? "enabled" : "disabled"}.`);
    }
  };

  const handleRotateAccountSecret = async (id: string) => {
    if (!rotateSecretInput.trim()) return;
    const res = await fetch(`/api/gateway/accounts/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secretKey: rotateSecretInput.trim() })
    });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      setEditingAcctId(null);
      setRotateSecretInput("");
      flash("ok", "Account credential rotated & re-encrypted (AES-256-GCM). Click Verify to test.");
    }
  };

  const handleSyncFromBrowserVault = async () => {
    try {
      // Credential isolation: the browser sends no key material. The endpoint
      // reads the encrypted vault server-side; only non-secret provider config
      // is sent from here.
      const res = await fetch("/api/gateway/accounts/sync-browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customProviders })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Sync failed");
      setState(data.state);
      flash(
        "ok",
        data.importedCount > 0
          ? `Imported ${data.importedCount} authorized account(s) from Browser Vault.`
          : "All Browser Vault keys are already synced."
      );
    } catch (err: any) {
      flash("err", err.message);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) {
      flash("err", "Key name is required.");
      return;
    }
    try {
      const res = await fetch("/api/gateway/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newKeyName.trim(),
          appLabel: newKeyApp.trim() || "External App",
          projectScope: newKeyProject.trim() || "default",
          scopes: newKeyScopes,
          allowedModels: newKeyAllowedModels
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          rpmLimit: newKeyRpm,
          dailyTokenQuota: newKeyQuota,
          budgetLimitUsd: newKeyBudgetUsd ? Number(newKeyBudgetUsd) : undefined
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to issue ALO key.");
      setRevealedPlainKey(data.plaintextKey);
      setState(data.state);
      setNewKeyName("");
      flash("ok", `Issued ALO API key "${data.key.name}". Copy it now.`);
    } catch (err: any) {
      flash("err", err.message);
    }
  };

  const handleRevokeKey = async (id: string) => {
    const res = await fetch(`/api/gateway/keys/${id}/revoke`, { method: "POST" });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      flash("ok", "ALO API Key permanently revoked.");
    }
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comboId.trim() || comboTargets.length === 0) {
      flash("err", "Alias/Combo ID and at least one target are required.");
      return;
    }
    try {
      const existing = state?.combos.find((c) => c.id === comboId.trim());
      const res = await fetch("/api/gateway/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: comboId.trim(),
          name: comboName.trim() || comboId.trim(),
          description: comboDesc.trim() || "Custom ALO routing rule",
          serviceKind: existing?.serviceKind || "chat",
          strategy: comboStrategy,
          compression: comboCompression,
          loopGuard: comboLoopGuard,
          allowPaidFallback: comboAllowPaid,
          targets: comboTargets,
          isStableAlias: existing?.isStableAlias,
          isBuiltIn: existing?.isBuiltIn,
          isActive: true
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save route.");
      setState(data.state);
      flash("ok", `Saved routing rule for "${comboId.trim()}". All clients calling this alias immediately use the updated targets.`);
    } catch (err: any) {
      flash("err", err.message);
    }
  };

  const handleRunPlayground = async () => {
    if (!pgPrompt.trim()) return;
    setPgRunning(true);
    setPgResult(null);
    try {
      const res = await fetch("/api/gateway/playground", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: pgModel,
          prompt: pgPrompt,
          compression: pgCompression
        })
      });
      const data = await res.json();
      setPgResult(data);
      if (data.state) setState(data.state);
    } catch (err: any) {
      setPgResult({ success: false, error: err?.message || "Playground request failed." });
    } finally {
      setPgRunning(false);
    }
  };

  const handleProbeProxy = async (id: string) => {
    const res = await fetch(`/api/gateway/proxies/${id}/probe`, { method: "POST" });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      flash(
        data.healthy ? "ok" : "err",
        data.healthy ? `Sidecar reachable (${data.latencyMs}ms).` : `Endpoint offline (${data.error || "unreachable"}).`
      );
    }
  };

  const handleAttachEcosystemGateway = async (item: EcosystemGatewayItem) => {
    try {
      await fetch("/api/gateway/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: item.providerSlug,
          label: `${item.name} Sidecar`,
          authType: item.supportsOAuthPool ? "oauth_proxy" : "custom_gpu",
          baseUrl: item.defaultBaseUrl,
          priority: 2,
          weight: 100
        })
      });
      const proxyRes = await fetch("/api/gateway/proxies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: `eco-${item.id}`,
          name: `${item.name} (${item.repo})`,
          url: item.defaultBaseUrl,
          protocol: "gateway_sidecar",
          region: item.defaultPort ? `localhost:${item.defaultPort}` : "cloud",
          healthy: false,
          isActive: true
        })
      });
      const proxyData = await proxyRes.json();
      if (proxyData.success) setState(proxyData.state);
      flash("ok", `Attached ${item.name} to Multi-Account Pool & Proxy Nodes.`);
    } catch (err: any) {
      flash("err", err.message);
    }
  };

  const handleUpdateTunnel = async (patch: Record<string, any>) => {
    const res = await fetch("/api/gateway/tunnel", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    });
    const data = await res.json();
    if (data.success) {
      setState(data.state);
      flash("ok", "Gateway security & tunnel settings saved.");
    }
  };

  const handleExportCloudSync = async () => {
    const res = await fetch("/api/gateway/export-bundle");
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alo-gateway-sync-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    await fetchState();
    flash("ok", "Exported portable ALO Gateway config bundle (secrets excluded).");
  };

  const handleExportLedgerCsv = () => {
    if (!state?.ledger?.length) return;
    const headers = [
      "timestamp",
      "aloKeyName",
      "projectScope",
      "protocol",
      "serviceKind",
      "comboId",
      "provider",
      "accountLabel",
      "model",
      "status",
      "latencyMs",
      "inputTokens",
      "outputTokens",
      "tokenSource",
      "tokensSaved",
      "estimatedCostUsd"
    ];
    const rows = state.ledger.map((r) => headers.map((h) => JSON.stringify((r as any)[h] ?? "")).join(","));
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alo-quota-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Filtered Lists
  const filteredRegistry = useMemo(() => {
    const q = regSearch.trim().toLowerCase();
    return (state?.providers || []).filter((p) => {
      if (regCatFilter !== "all" && p.category !== regCatFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.capabilities.some((c) => c.includes(q))
      );
    });
  }, [state?.providers, regSearch, regCatFilter]);

  const filteredLedger = useMemo(() => {
    if (!state?.ledger) return [];
    const q = ledgerFilter.trim().toLowerCase();
    if (!q) return state.ledger;
    return state.ledger.filter(
      (r) =>
        r.model.toLowerCase().includes(q) ||
        r.provider.toLowerCase().includes(q) ||
        r.aloKeyName.toLowerCase().includes(q) ||
        (r.projectScope || "").toLowerCase().includes(q) ||
        (r.comboId || "").toLowerCase().includes(q)
    );
  }, [state?.ledger, ledgerFilter]);

  const filteredAuditLogs = useMemo(() => {
    if (!state?.auditLogs) return [];
    const q = ledgerFilter.trim().toLowerCase();
    if (!q) return state.auditLogs;
    return state.auditLogs.filter(
      (a) =>
        a.action.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        a.targetId.toLowerCase().includes(q)
    );
  }, [state?.auditLogs, ledgerFilter]);

  const projectAnalytics = useMemo(() => {
    const map = new Map<string, { project: string; calls: number; reported: number; estimated: number; cost: number }>();
    for (const r of state?.ledger || []) {
      const proj = r.projectScope || "default";
      const cur = map.get(proj) || { project: proj, calls: 0, reported: 0, estimated: 0, cost: 0 };
      cur.calls += 1;
      const tot = (r.inputTokens || 0) + (r.outputTokens || 0);
      if (r.tokenSource === "provider_reported") cur.reported += tot;
      else cur.estimated += tot;
      cur.cost += r.estimatedCostUsd || 0;
      map.set(proj, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.calls - a.calls);
  }, [state?.ledger]);

  const filteredEcosystem = useMemo(() => {
    const q = ecoSearch.trim().toLowerCase();
    return ECOSYSTEM_GATEWAYS.filter((g) => {
      if (ecoCategory !== "All" && g.category !== ecoCategory) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.repo.toLowerCase().includes(q) ||
        g.standoutFeature.toLowerCase().includes(q)
      );
    });
  }, [ecoCategory, ecoSearch]);

  const activeKeyTokenPreview = revealedPlainKey || state?.keys?.[0]?.keyPreview || "alo-live-<your-alo-key>";
  const integrationSnippets: Record<typeof snippetTool, { title: string; code: string }> = {
    "alo-sdk": {
      title: "Permanent ALO TypeScript SDK (sdk/alo-sdk.ts)",
      code: `import { AloClient } from "./sdk/alo-sdk";\n\nconst alo = new AloClient({\n  baseUrl: "${canonicalBaseUrl}", // or local ${runtimeBaseUrl}\n  apiKey: process.env.ALO_API_KEY!, // ${activeKeyTokenPreview}\n  defaultModel: "${selectedSnippetModel}"\n});\n\nconst reply = await alo.chat({\n  messages: [{ role: "user", content: "Summarize deployment health" }]\n});\nconsole.log(reply.choices[0].message.content);`
    },
    "claude-code": {
      title: "Claude Code (Anthropic Messages Translator)",
      code: `export ANTHROPIC_BASE_URL="${originUrl}"\nexport ANTHROPIC_AUTH_TOKEN="${activeKeyTokenPreview}"\nexport ANTHROPIC_MODEL="${selectedSnippetModel}"\nclaude`
    },
    cursor: {
      title: "Cursor / Windsurf (OpenAI Base URL Override)",
      code: `Base URL: ${canonicalBaseUrl}\nRuntime Dev URL: ${runtimeBaseUrl}\nAPI Key: ${activeKeyTokenPreview}\nModel: ${selectedSnippetModel}`
    },
    codex: {
      title: "OpenAI Codex CLI (~/.codex/config.toml)",
      code: `model = "${selectedSnippetModel}"\nmodel_provider = "alo"\n\n[model_providers.alo]\nname = "ALO Unified Gateway"\nbase_url = "${canonicalBaseUrl}"\nenv_key = "ALO_API_KEY"`
    },
    opencode: {
      title: "OpenCode / Cline / Roo Code",
      code: `{\n  "provider": "openai-compatible",\n  "baseURL": "${canonicalBaseUrl}",\n  "apiKey": "${activeKeyTokenPreview}",\n  "model": "${selectedSnippetModel}"\n}`
    },
    curl: {
      title: "Universal cURL (Zero Upstream Keys in Client)",
      code: `curl -X POST ${runtimeBaseUrl}/chat/completions \\\n  -H "Authorization: Bearer ${activeKeyTokenPreview}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${selectedSnippetModel}","messages":[{"role":"user","content":"Hello ALO"}]}'`
    },
    python: {
      title: "Python OpenAI SDK (Permanent Integration)",
      code: `from openai import OpenAI\n\nclient = OpenAI(\n    base_url="${canonicalBaseUrl}",\n    api_key="${activeKeyTokenPreview}",\n)\n\nres = client.chat.completions.create(\n    model="${selectedSnippetModel}",\n    messages=[{"role": "user", "content": "Health check"}],\n)\nprint(res.choices[0].message.content)`
    }
  };

  const summary = state?.summary;
  const now = Date.now();
  const alertsCount = (state?.accounts || []).filter(
    (a) => a.needsReauth || a.healthStatus === "needs_reauth" || a.healthStatus === "unhealthy" || (a.cooldownUntil && a.cooldownUntil > now)
  ).length;

  return (
    <div className="flex flex-col h-full bg-[#0b0b0e] text-gray-200 p-4 md:p-7 overflow-y-auto font-sans">
      <div className="max-w-7xl mx-auto w-full space-y-5 fade-in">
        {/* Top Infrastructure Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#1f1f26] pb-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 bg-rose-500/10 border border-rose-500/30 flex items-center justify-center shrink-0">
              <Network className="w-5 h-5 text-rose-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-bold text-white tracking-tight uppercase">
                  ALO AI — Permanent Unified API &amp; Central Provider Management
                </h1>
                <span className="text-[10px] font-mono px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                  {canonicalBaseUrl}
                </span>
              </div>
              <p className="text-xs text-gray-400 mt-1 max-w-3xl">
                Central Provider Registry, Encrypted Multi-Account Pool, Permanent Gateway Endpoints, 9 Stable Routing Aliases (<code>alo-auto</code>..<code>alo-local</code>), Real Quota Telemetry, and Scoped ALO API Keys.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={fetchState}
              className="px-3 py-2 bg-[#14141b] hover:bg-[#1d1d27] border border-[#2a2a36] text-xs font-mono text-gray-200 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleVerifyAllAccounts}
              disabled={verifyingAll}
              className="px-3 py-2 bg-[#14141b] hover:bg-[#1d1d27] border border-[#2a2a36] text-xs font-mono text-gray-200 flex items-center gap-1.5 cursor-pointer"
            >
              <HeartPulse className="w-3.5 h-3.5 text-rose-400" />
              {verifyingAll ? "Verifying..." : "Verify All"}
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {banner && (
          <div
            className={`p-3 border text-xs font-mono flex items-center justify-between ${
              banner.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-rose-500/10 border-rose-500/30 text-rose-300"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs opacity-70 hover:opacity-100 bg-transparent border-0 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* KPI Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono">
          <div className="p-3 bg-[#111116] border border-[#1f1f28]">
            <span className="text-[10px] text-gray-500 uppercase block">Registry Providers</span>
            <span className="text-lg font-bold text-white tabular-nums mt-0.5 block">
              {state?.providers.filter((p) => p.isEnabled).length ?? 0} / {state?.providers.length ?? 0}
            </span>
          </div>
          <div className="p-3 bg-[#111116] border border-[#1f1f28]">
            <span className="text-[10px] text-gray-500 uppercase block">Connected Accounts</span>
            <span className="text-lg font-bold text-indigo-300 tabular-nums mt-0.5 block">
              {state?.accounts.filter((a) => a.isActive).length ?? 0}
            </span>
          </div>
          <div className="p-3 bg-[#111116] border border-[#1f1f28]">
            <span className="text-[10px] text-gray-500 uppercase block">Active ALO Keys</span>
            <span className="text-lg font-bold text-emerald-300 tabular-nums mt-0.5 block">
              {state?.keys.filter((k) => k.isActive && !k.revokedAt).length ?? 0}
            </span>
          </div>
          <div className="p-3 bg-[#111116] border border-[#1f1f28]">
            <span className="text-[10px] text-gray-500 uppercase block">Stable Aliases</span>
            <span className="text-lg font-bold text-rose-300 tabular-nums mt-0.5 block">
              {stableAliases.length}
            </span>
          </div>
          <div className="p-3 bg-[#111116] border border-[#1f1f28]">
            <span className="text-[10px] text-gray-500 uppercase block">Confirmed Tokens</span>
            <span className="text-lg font-bold text-amber-300 tabular-nums mt-0.5 block">
              {(summary?.providerReportedTokens ?? 0).toLocaleString()}
            </span>
          </div>
          <div className="p-3 bg-[#111116] border border-[#1f1f28]">
            <span className="text-[10px] text-gray-500 uppercase block">Health Alerts</span>
            <span className={`text-lg font-bold tabular-nums mt-0.5 block ${alertsCount > 0 ? "text-rose-400" : "text-emerald-400"}`}>
              {alertsCount}
            </span>
          </div>
        </div>

        {/* 14-Section Admin Navigation */}
        <div className="p-2 bg-[#111116] border border-[#1f1f28] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1">
          {ADMIN_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`px-2.5 py-2 text-[11px] font-medium flex items-center gap-1.5 transition cursor-pointer text-left ${
                  active
                    ? "bg-rose-500/15 text-rose-300 border border-rose-500/35"
                    : "text-gray-400 hover:text-gray-200 border border-transparent hover:bg-[#171720]"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </div>

        {/* 1. PROVIDER REGISTRY */}
        {activeSection === "registry" && (
          <div className="space-y-4">
            <div className="p-4 bg-[#111116] border border-[#23232c] flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={regSearch}
                  onChange={(e) => setRegSearch(e.target.value)}
                  placeholder="Search providers or capabilities (chat, image, video, local, stt)..."
                  className="w-full bg-[#0b0b0e] border border-[#24242f] pl-9 pr-3 py-2 text-xs text-white"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  ["all", "All"],
                  ["commercial", "Commercial"],
                  ["free_tier", "Free Tier"],
                  ["coding_router", "Coding & Routers"],
                  ["local_gpu", "Local GPU"],
                  ["media_voice", "Voice/Media"],
                  ["custom_plugin", "Plugins"]
                ].map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setRegCatFilter(val)}
                    className={`px-2.5 py-1.5 text-[11px] font-mono border cursor-pointer ${
                      regCatFilter === val
                        ? "bg-rose-500/15 border-rose-500/35 text-rose-300"
                        : "bg-[#0b0b0f] border-[#20202a] text-gray-400"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredRegistry.map((prov) => {
                const connectedCount = (state?.accounts || []).filter((a) => a.provider === prov.id).length;
                return (
                  <div key={prov.id} className="p-4 bg-[#111116] border border-[#23232c] flex flex-col justify-between gap-3">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-white">{prov.name}</span>
                            <code className="text-[10px] font-mono text-indigo-300 bg-indigo-500/10 px-1.5 py-0.5">
                              {prov.id}
                            </code>
                            {connectedCount > 0 && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                                {connectedCount} connected
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-gray-500 mt-0.5 truncate">
                            {prov.defaultBaseUrl} • adapter: {prov.adapterType} • quota: {prov.quotaExposure}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleRegistryProvider(prov.id, prov.isEnabled)}
                          className={`px-2.5 py-1 text-[10px] font-mono font-bold border uppercase shrink-0 cursor-pointer ${
                            prov.isEnabled
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                              : "bg-zinc-900 border-zinc-700 text-zinc-400"
                          }`}
                        >
                          {prov.isEnabled ? "Enabled" : "Disabled"}
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {prov.capabilities.map((c) => (
                          <span key={c} className="text-[9px] font-mono px-1.5 py-0.5 bg-[#09090d] border border-[#20202a] text-gray-300 uppercase">
                            {c}
                          </span>
                        ))}
                      </div>

                      <div className="text-[11px] text-gray-400">
                        <span className="text-gray-500 font-mono">Tier/Limits:</span> {prov.freeTierSummary}
                      </div>
                      <div className="text-[11px] text-gray-500">{prov.officialRestrictions}</div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1c1c26]">
                      <div className="text-[10px] font-mono text-gray-500">
                        Auth: {prov.authMethods.join(", ")} {prov.supportsOAuth ? "(OAuth supported)" : ""}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {!prov.isBuiltIn && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomPlugin(prov.id)}
                            className="p-1.5 text-gray-500 hover:text-rose-400 border border-[#252530] bg-transparent cursor-pointer"
                            title="Delete custom plugin"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAcctProvider(prov.id);
                            setAcctBaseUrl(prov.defaultBaseUrl);
                            setAcctLabel(`${prov.name} Primary`);
                            setActiveSection("add-provider");
                          }}
                          className="px-3 py-1 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-300 text-[11px] font-mono cursor-pointer"
                        >
                          Connect Account →
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 2. CONNECTED ACCOUNTS */}
        {activeSection === "accounts" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 p-4 bg-[#111116] border border-[#23232c]">
              <div>
                <h2 className="text-xs font-bold text-indigo-300 uppercase tracking-widest font-mono">
                  Multi-Account Provider Pool ({state?.accounts.length ?? 0} Accounts)
                </h2>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Verify live credentials, inspect discovered models, rotate API keys, toggle active state, or add multiple accounts per provider.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSyncFromBrowserVault}
                  className="px-3 py-1.5 bg-[#171720] hover:bg-[#222230] border border-[#2b2b3a] text-xs font-mono text-gray-200 cursor-pointer"
                >
                  Sync Browser Vault
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection("add-provider")}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-xs font-mono font-bold text-white cursor-pointer"
                >
                  + Connect Provider
                </button>
              </div>
            </div>

            {(state?.accounts || []).length === 0 ? (
              <div className="p-8 bg-[#111116] border border-[#23232c] text-center text-xs font-mono text-gray-400">
                No accounts connected yet. Add an authorized account under "Add Provider" or click "Sync Browser Vault".
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {state!.accounts.map((acct) => {
                  const inCooldown = Boolean(acct.cooldownUntil && acct.cooldownUntil > now);
                  const pct = Math.min(100, Math.round((acct.usedTokensToday / Math.max(1, acct.dailyTokenQuota)) * 100));
                  const status = acct.healthStatus || "unverified";
                  return (
                    <div key={acct.id} className="p-4 bg-[#111116] border border-[#23232c] space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[10px] font-mono px-1.5 py-0.5 bg-rose-500/10 border border-rose-500/30 text-rose-300 uppercase">
                              {acct.provider}
                            </span>
                            <span className="text-sm font-bold text-white truncate">{acct.label}</span>
                          </div>
                          <div className="text-[11px] font-mono text-gray-500 mt-1 truncate">
                            {acct.keyPreview} • {acct.authType} • Priority {acct.priority}
                            {acct.baseUrl ? ` • ${acct.baseUrl}` : ""}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 text-[10px] font-mono border uppercase ${
                              status === "healthy"
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                : status === "needs_reauth"
                                ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
                                : status === "degraded" || inCooldown
                                ? "bg-amber-500/15 border-amber-500/30 text-amber-300"
                                : "bg-zinc-900 border-zinc-700 text-zinc-400"
                            }`}
                          >
                            {status.replace("_", " ")}
                          </span>
                        </div>
                      </div>

                      {acct.needsReauth && (
                        <div className="p-2 bg-rose-500/10 border border-rose-500/30 text-[11px] font-mono text-rose-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          Reauthorization required — rotate API key or refresh token.
                        </div>
                      )}

                      <div className="text-[10px] font-mono text-gray-400 space-y-1">
                        <div className="flex justify-between">
                          <span>{acct.successCount} ok / {acct.errorCount} err</span>
                          <span>{acct.usedTokensToday.toLocaleString()} / {acct.dailyTokenQuota.toLocaleString()} tok ({pct}%)</span>
                        </div>
                        <div className="h-1.5 bg-[#09090d] overflow-hidden">
                          <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                        </div>
                        {acct.discoveredModels && acct.discoveredModels.length > 0 && (
                          <div className="text-emerald-400/90 truncate">
                            Verified models ({acct.discoveredModels.length}): {acct.discoveredModels.slice(0, 4).join(", ")}
                          </div>
                        )}
                        {acct.lastError && (
                          <div className="text-rose-400 truncate">Last error: {acct.lastError}</div>
                        )}
                      </div>

                      {editingAcctId === acct.id && (
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            type="password"
                            value={rotateSecretInput}
                            onChange={(e) => setRotateSecretInput(e.target.value)}
                            placeholder="Paste replacement API key / token..."
                            className="flex-1 bg-[#09090d] border border-[#2a2a36] px-2.5 py-1.5 text-xs font-mono text-white"
                          />
                          <button
                            type="button"
                            onClick={() => handleRotateAccountSecret(acct.id)}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-mono cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1c1c26]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleVerifyAccount(acct.id)}
                            disabled={Boolean(verifyingIds[acct.id])}
                            className="px-2.5 py-1 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono cursor-pointer"
                          >
                            {verifyingIds[acct.id] ? "Testing..." : "Verify Connection"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAcctId(editingAcctId === acct.id ? null : acct.id);
                              setRotateSecretInput("");
                            }}
                            className="px-2.5 py-1 bg-[#181822] hover:bg-[#232330] border border-[#2c2c38] text-gray-200 text-[10px] font-mono cursor-pointer"
                          >
                            Replace Key
                          </button>
                          {inCooldown && (
                            <button
                              type="button"
                              onClick={async () => {
                                const r = await fetch(`/api/gateway/accounts/${acct.id}/reset-cooldown`, { method: "POST" });
                                const d = await r.json();
                                if (d.success) setState(d.state);
                              }}
                              className="px-2.5 py-1 bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-mono cursor-pointer"
                            >
                              Reset Cooldown
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleAccount(acct)}
                            className={`px-2.5 py-1 text-[10px] font-mono border uppercase cursor-pointer ${
                              acct.isActive
                                ? "bg-indigo-500/10 border-indigo-500/30 text-indigo-300"
                                : "bg-zinc-900 border-zinc-700 text-zinc-400"
                            }`}
                          >
                            {acct.isActive ? "Active" : "Disabled"}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await fetch(`/api/gateway/accounts/${acct.id}`, { method: "DELETE" });
                              const d = await r.json();
                              if (d.success) setState(d.state);
                            }}
                            className="p-1 text-gray-500 hover:text-rose-400 border border-[#23232c] bg-transparent cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 3. ADD PROVIDER */}
        {activeSection === "add-provider" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form onSubmit={handleAddAccount} className="lg:col-span-7 p-5 bg-[#111116] border border-[#23232c] space-y-4">
              <h2 className="text-xs font-bold text-indigo-300 uppercase tracking-widest font-mono flex items-center gap-2">
                <Users className="w-4 h-4" /> Connect Authorized Provider Account
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Provider</label>
                  <select
                    value={acctProvider}
                    onChange={(e) => setAcctProvider(e.target.value)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    {providerOptions.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Account Label *</label>
                  <input
                    type="text"
                    value={acctLabel}
                    onChange={(e) => setAcctLabel(e.target.value)}
                    placeholder="e.g. Google Gemini Prod #1"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Auth Method</label>
                  <select
                    value={acctAuthType}
                    onChange={(e) => setAcctAuthType(e.target.value as AccountAuthType)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    <option value="api_key">API Key (Encrypted AES-256-GCM)</option>
                    <option value="oauth_proxy">Official OAuth / CLI Proxy</option>
                    <option value="custom_gpu">Local GPU / vLLM / Ollama</option>
                    <option value="keyless">Keyless Local Endpoint</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">API Key / OAuth Token</label>
                  <input
                    type="password"
                    value={acctSecret}
                    onChange={(e) => setAcctSecret(e.target.value)}
                    placeholder="Paste provider API key..."
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Base URL Override (Optional)</label>
                  <input
                    type="text"
                    value={acctBaseUrl}
                    onChange={(e) => setAcctBaseUrl(e.target.value)}
                    placeholder="e.g. https://generativelanguage.googleapis.com/v1beta/openai"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Priority (1 = Highest)</label>
                  <input
                    type="number"
                    min={1}
                    value={acctPriority}
                    onChange={(e) => setAcctPriority(Number(e.target.value))}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Daily Token Cap</label>
                  <input
                    type="number"
                    min={1000}
                    step={50000}
                    value={acctQuota}
                    onChange={(e) => setAcctQuota(Number(e.target.value))}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Token Expiration Alert Date (Optional ISO)</label>
                  <input
                    type="text"
                    value={acctExpiresAt}
                    onChange={(e) => setAcctExpiresAt(e.target.value)}
                    placeholder="e.g. 2027-01-31T00:00:00Z"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-mono font-bold uppercase cursor-pointer"
                >
                  Save Encrypted Account
                </button>
              </div>
            </form>

            {/* Register Custom Plugin Provider */}
            <form onSubmit={handleRegisterCustomPlugin} className="lg:col-span-5 p-5 bg-[#111116] border border-[#23232c] space-y-4">
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono flex items-center gap-2">
                <Plus className="w-4 h-4" /> Register Custom Provider Plugin
              </h2>
              <p className="text-[11px] text-gray-400">
                Extend the Central Registry with any future OpenAI-compatible provider or private inference endpoint.
              </p>
              <div className="space-y-3">
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Provider Slug *</label>
                  <input
                    type="text"
                    value={pluginId}
                    onChange={(e) => setPluginId(e.target.value)}
                    placeholder="e.g. fireworks"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Display Name</label>
                  <input
                    type="text"
                    value={pluginName}
                    onChange={(e) => setPluginName(e.target.value)}
                    placeholder="e.g. Fireworks AI"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Base URL *</label>
                  <input
                    type="text"
                    value={pluginBaseUrl}
                    onChange={(e) => setPluginBaseUrl(e.target.value)}
                    placeholder="https://api.fireworks.ai/inference/v1"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Sample Models (Comma-separated)</label>
                  <input
                    type="text"
                    value={pluginModels}
                    onChange={(e) => setPluginModels(e.target.value)}
                    placeholder="accounts/fireworks/models/deepseek-v3"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Capabilities</label>
                  <div className="flex flex-wrap gap-1">
                    {CAPABILITY_OPTIONS.map((cap) => {
                      const on = pluginCaps.includes(cap);
                      return (
                        <button
                          key={cap}
                          type="button"
                          onClick={() =>
                            setPluginCaps((prev) => (prev.includes(cap) ? prev.filter((x) => x !== cap) : [...prev, cap]))
                          }
                          className={`px-2 py-0.5 text-[10px] font-mono border uppercase cursor-pointer ${
                            on
                              ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
                              : "bg-[#09090d] border-[#22222c] text-gray-500"
                          }`}
                        >
                          {cap}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-mono font-bold uppercase cursor-pointer"
              >
                Register Provider Plugin
              </button>
            </form>
          </div>
        )}

        {/* 4. API KEYS */}
        {activeSection === "keys" && (
          <div className="space-y-5">
            {revealedPlainKey && (
              <div className="p-4 bg-emerald-500/10 border border-emerald-500/40 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-300 font-mono uppercase">
                    New ALO API Key Issued — Save Now (Shown Once)
                  </span>
                  <button
                    type="button"
                    onClick={() => setRevealedPlainKey(null)}
                    className="text-xs text-emerald-400 bg-transparent border-0 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 p-2.5 bg-[#07070a] border border-emerald-500/30 text-xs font-mono text-white select-all">
                    {revealedPlainKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy("new-alo-key", revealedPlainKey)}
                    className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-bold cursor-pointer"
                  >
                    {copiedId === "new-alo-key" ? "Copied" : "Copy Key"}
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleCreateKey} className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                Issue Scoped ALO API Key (Project Scope, USD Budget, RPM &amp; Model Restrictions)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Key Name *</label>
                  <input
                    type="text"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="e.g. CRM Production Key"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Project Scope</label>
                  <input
                    type="text"
                    value={newKeyProject}
                    onChange={(e) => setNewKeyProject(e.target.value)}
                    placeholder="e.g. crm-backend"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Application Label</label>
                  <input
                    type="text"
                    value={newKeyApp}
                    onChange={(e) => setNewKeyApp(e.target.value)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">RPM Limit</label>
                  <input
                    type="number"
                    min={1}
                    value={newKeyRpm}
                    onChange={(e) => setNewKeyRpm(Number(e.target.value))}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Daily Token Quota</label>
                  <input
                    type="number"
                    min={1000}
                    step={50000}
                    value={newKeyQuota}
                    onChange={(e) => setNewKeyQuota(Number(e.target.value))}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">USD Budget Cap (Optional)</label>
                  <input
                    type="number"
                    step="0.5"
                    min={0}
                    value={newKeyBudgetUsd}
                    onChange={(e) => setNewKeyBudgetUsd(e.target.value)}
                    placeholder="Unlimited if blank"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">
                    Allowed Models / Aliases Allowlist (Optional comma-separated, e.g. alo-auto, alo-free)
                  </label>
                  <input
                    type="text"
                    value={newKeyAllowedModels}
                    onChange={(e) => setNewKeyAllowedModels(e.target.value)}
                    placeholder="Leave empty to allow all active aliases & models"
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-mono text-gray-500 uppercase mr-1">ACL Scopes:</span>
                  {ALL_SCOPES.map((sc) => {
                    const checked = newKeyScopes.includes(sc);
                    return (
                      <button
                        key={sc}
                        type="button"
                        onClick={() =>
                          setNewKeyScopes((prev) =>
                            prev.includes(sc) ? prev.filter((x) => x !== sc) : [...prev, sc]
                          )
                        }
                        className={`px-2 py-1 text-[10px] font-mono border uppercase cursor-pointer ${
                          checked
                            ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-300"
                            : "bg-[#0b0b0e] border-[#22222c] text-gray-500"
                        }`}
                      >
                        {sc}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-mono font-bold uppercase cursor-pointer"
                >
                  Issue ALO Key
                </button>
              </div>
            </form>

            <div className="bg-[#111116] border border-[#23232c] divide-y divide-[#1d1d26]">
              {(state?.keys || []).length === 0 ? (
                <div className="p-8 text-center text-xs font-mono text-gray-500">
                  No ALO API keys issued yet.
                </div>
              ) : (
                state!.keys.map((k) => {
                  const isRevoked = Boolean(k.revokedAt);
                  return (
                    <div key={k.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-white">{k.name}</span>
                          <span className="text-[10px] font-mono px-2 py-0.5 bg-indigo-500/10 border border-indigo-500/30 text-indigo-300">
                            project: {k.projectScope || "default"}
                          </span>
                          <code className="text-[11px] font-mono text-emerald-400">{k.keyPreview}</code>
                          {isRevoked && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 bg-rose-500/15 border border-rose-500/40 text-rose-300">
                              REVOKED
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-gray-500">
                          <span>Scopes: {k.scopes.join(", ")}</span>
                          <span>• {k.rpmLimit} RPM</span>
                          <span>• {k.usedTokensToday.toLocaleString()} / {k.dailyTokenQuota.toLocaleString()} tok</span>
                          {k.budgetLimitUsd !== undefined && (
                            <span>• ${(k.spentUsd || 0).toFixed(4)} / ${k.budgetLimitUsd.toFixed(2)} USD</span>
                          )}
                          {k.allowedModels?.length && (
                            <span>• Models: {k.allowedModels.join(", ")}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isRevoked && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                const r = await fetch(`/api/gateway/keys/${k.id}/toggle`, { method: "PATCH" });
                                const d = await r.json();
                                if (d.success) setState(d.state);
                              }}
                              className={`px-2.5 py-1 text-[10px] font-mono border uppercase cursor-pointer ${
                                k.isActive
                                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                  : "bg-zinc-900 border-zinc-700 text-zinc-400"
                              }`}
                            >
                              {k.isActive ? "Active" : "Paused"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeKey(k.id)}
                              className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-[10px] font-mono uppercase cursor-pointer"
                            >
                              Revoke
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await fetch(`/api/gateway/keys/${k.id}`, { method: "DELETE" });
                            const d = await r.json();
                            if (d.success) setState(d.state);
                          }}
                          className="p-1.5 text-gray-500 hover:text-rose-400 border border-[#23232c] bg-transparent cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* 5. MODEL REGISTRY */}
        {activeSection === "models" && (
          <div className="space-y-5">
            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                9 Permanent Stable Model Aliases (/v1/models)
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {stableAliases.map((alias) => (
                  <div key={alias.id} className="p-3.5 bg-[#0b0b0f] border border-[#1f1f2a] space-y-2">
                    <div className="flex items-center justify-between">
                      <code className="text-xs font-mono font-bold text-emerald-300">{alias.id}</code>
                      <span className="text-[10px] font-mono text-gray-500 uppercase">{alias.serviceKind}</span>
                    </div>
                    <div className="text-xs text-gray-300">{alias.name}</div>
                    <div className="text-[10px] font-mono text-indigo-300 truncate">
                      Primary: {alias.targets[0]?.provider}:{alias.targets[0]?.model}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingComboId(alias.id);
                        setActiveSection("routing");
                      }}
                      className="text-[10px] font-mono text-rose-300 hover:text-rose-200 bg-transparent border-0 p-0 cursor-pointer"
                    >
                      Configure Route →
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <h2 className="text-xs font-bold text-indigo-300 uppercase tracking-widest font-mono">
                Live Discovered &amp; Registry Upstream Models ({discoveredModelList.length})
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[420px] overflow-y-auto">
                {discoveredModelList.map((m) => (
                  <div key={`${m.provider}:${m.model}`} className="p-2.5 bg-[#0b0b0f] border border-[#1d1d26] flex items-center justify-between gap-2 text-xs font-mono">
                    <div className="min-w-0">
                      <div className="text-gray-200 truncate">{m.model}</div>
                      <div className="text-[10px] text-gray-500">{m.provider}</div>
                    </div>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 border shrink-0 ${
                        m.source === "verified_account"
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                          : "bg-zinc-900 border-zinc-800 text-zinc-400"
                      }`}
                    >
                      {m.source === "verified_account" ? "VERIFIED" : "CATALOG"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 6. ROUTING RULES */}
        {activeSection === "routing" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-2.5">
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                Select Alias or Combo to Route
              </h2>
              {(state?.combos || []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setEditingComboId(c.id)}
                  className={`w-full text-left p-3.5 border transition cursor-pointer ${
                    editingComboId === c.id
                      ? "bg-rose-500/10 border-rose-500/40"
                      : "bg-[#111116] border-[#23232c] hover:border-[#323240]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <code className="text-xs font-mono font-bold text-emerald-300">{c.id}</code>
                    <span className="text-[10px] font-mono text-gray-500">
                      {c.isStableAlias ? "STABLE ALIAS" : "SMART COMBO"}
                    </span>
                  </div>
                  <div className="text-[11px] text-gray-400 mt-1 truncate">
                    {c.targets.map((t) => `${t.provider}:${t.model}`).join(" → ")}
                  </div>
                </button>
              ))}
            </div>

            <form onSubmit={handleSaveRoute} className="lg:col-span-7 p-5 bg-[#111116] border border-[#23232c] space-y-4 h-fit">
              <h2 className="text-xs font-bold text-indigo-300 uppercase tracking-widest font-mono flex items-center gap-2">
                <Sliders className="w-4 h-4" /> Edit Routing Rule (Zero Client Changes Required)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Alias / Combo ID</label>
                  <input
                    type="text"
                    value={comboId}
                    onChange={(e) => setComboId(e.target.value)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Route Name</label>
                  <input
                    type="text"
                    value={comboName}
                    onChange={(e) => setComboName(e.target.value)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Load Balancing / Account Strategy</label>
                  <select
                    value={comboStrategy}
                    onChange={(e) => setComboStrategy(e.target.value as AccountRotationStrategy)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    <option value="priority_failover">Priority Failover</option>
                    <option value="round_robin">Round Robin Load Balance</option>
                    <option value="least_used">Least Used Account</option>
                    <option value="weighted">Weighted Distribution</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Token Compression</label>
                  <select
                    value={comboCompression}
                    onChange={(e) => setComboCompression(e.target.value as CompressionMode)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    {COMPRESSION_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-[10px] font-mono text-gray-400 uppercase block">
                  Ordered Provider &amp; Model Targets (1 = Primary)
                </label>
                <div className="flex flex-wrap gap-2">
                  <select
                    value={draftTargetProvider}
                    onChange={(e) => setDraftTargetProvider(e.target.value)}
                    className="bg-[#0b0b0e] border border-[#24242f] px-2.5 py-1.5 text-xs font-mono text-white"
                  >
                    {providerOptions.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={draftTargetModel}
                    onChange={(e) => setDraftTargetModel(e.target.value)}
                    placeholder="Model ID"
                    className="flex-1 min-w-[180px] bg-[#0b0b0e] border border-[#24242f] px-2.5 py-1.5 text-xs font-mono text-white"
                  />
                  <select
                    value={draftTargetTier}
                    onChange={(e) => setDraftTargetTier(e.target.value as "free" | "paid")}
                    className="bg-[#0b0b0e] border border-[#24242f] px-2.5 py-1.5 text-xs font-mono text-white"
                  >
                    <option value="free">Free</option>
                    <option value="paid">Paid</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      if (!draftTargetModel.trim()) return;
                      setComboTargets((prev) => [
                        ...prev,
                        { provider: draftTargetProvider, model: draftTargetModel.trim(), tier: draftTargetTier }
                      ]);
                    }}
                    className="px-3 py-1.5 bg-[#1b1b24] hover:bg-[#252532] border border-[#2f2f3f] text-xs font-mono text-white cursor-pointer"
                  >
                    + Add Target
                  </button>
                </div>

                <div className="space-y-1.5 pt-1">
                  {comboTargets.map((t, i) => (
                    <div key={`${t.provider}-${t.model}-${i}`} className="p-2 bg-[#09090d] border border-[#23232c] flex items-center justify-between text-xs font-mono">
                      <span>
                        {i + 1}. <strong className="text-emerald-300">{t.provider}</strong>:{t.model} ({t.tier})
                      </span>
                      <div className="flex items-center gap-2">
                        {i > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = [...comboTargets];
                              [next[i - 1], next[i]] = [next[i], next[i - 1]];
                              setComboTargets(next);
                            }}
                            className="text-[10px] text-indigo-300 bg-transparent border-0 cursor-pointer"
                          >
                            Move Up
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setComboTargets((prev) => prev.filter((_, idx) => idx !== i))}
                          className="text-rose-400 bg-transparent border-0 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-4 text-xs">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={comboLoopGuard} onChange={(e) => setComboLoopGuard(e.target.checked)} />
                    LoopGuard
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={comboAllowPaid} onChange={(e) => setComboAllowPaid(e.target.checked)} />
                    Allow Paid Fallback
                  </label>
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-mono font-bold uppercase cursor-pointer"
                >
                  Save Routing Rule
                </button>
              </div>
            </form>
          </div>
        )}

        {/* 7. SMART FALLBACK & LIVE PLAYGROUND */}
        {activeSection === "fallback" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                Active Failover Chains &amp; Controlled Fallback
              </h2>
              {(state?.combos || []).map((c) => (
                <div key={c.id} className="p-3 bg-[#0b0b0f] border border-[#1d1d26] space-y-2">
                  <div className="flex items-center justify-between">
                    <code className="text-xs font-mono font-bold text-emerald-300">{c.id}</code>
                    <span className="text-[10px] font-mono text-gray-400">
                      {c.allowPaidFallback ? "Free → Paid Fallback Allowed" : "Strict Free Only"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.targets.map((t, idx) => (
                      <React.Fragment key={`${t.provider}-${t.model}-${idx}`}>
                        <span className="text-[10px] font-mono px-2 py-0.5 bg-[#13131b] border border-[#262634] text-gray-200">
                          {idx + 1}. {t.provider}:{t.model}
                        </span>
                        {idx < c.targets.length - 1 && <ArrowRight className="w-3 h-3 text-gray-600" />}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-6 p-5 bg-[#111116] border border-[#23232c] space-y-4">
              <h2 className="text-xs font-bold text-emerald-300 uppercase tracking-widest font-mono flex items-center gap-2">
                <Play className="w-4 h-4" /> Live Gateway &amp; Failover Tester
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Alias / Model</label>
                  <select
                    value={pgModel}
                    onChange={(e) => setPgModel(e.target.value)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    {(state?.combos || []).map((c) => (
                      <option key={c.id} value={c.id}>{c.id}</option>
                    ))}
                    <option value="google:gemini-2.5-flash">google:gemini-2.5-flash</option>
                    <option value="gemini-openai:gemini-2.5-flash">gemini-openai:gemini-2.5-flash</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Compression</label>
                  <select
                    value={pgCompression}
                    onChange={(e) => setPgCompression(e.target.value as CompressionMode)}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    {COMPRESSION_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <textarea
                rows={3}
                value={pgPrompt}
                onChange={(e) => setPgPrompt(e.target.value)}
                className="w-full bg-[#0b0b0e] border border-[#24242f] p-3 text-xs text-white"
              />
              <button
                type="button"
                disabled={pgRunning}
                onClick={handleRunPlayground}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-mono font-bold uppercase cursor-pointer"
              >
                {pgRunning ? "Executing Gateway Call..." : "Test Routing & Failover"}
              </button>

              {pgResult && (
                <div className="p-3.5 bg-[#09090d] border border-[#1f1f2a] space-y-2 text-xs">
                  <div className="font-mono text-[11px] flex flex-wrap gap-2">
                    <span className={pgResult.success ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"}>
                      {pgResult.success ? `OK • ${pgResult.provider}:${pgResult.model}` : "FAILED"}
                    </span>
                    <span className="text-gray-400">{pgResult.latencyMs}ms</span>
                    {pgResult.tokenSource && <span className="text-indigo-300">tokens: {pgResult.tokenSource}</span>}
                  </div>
                  <div className="text-gray-200 whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {pgResult.success ? pgResult.content : pgResult.error}
                  </div>
                  {Array.isArray(pgResult.trace) && pgResult.trace.length > 0 && (
                    <div className="pt-2 border-t border-[#1c1c26] space-y-1 font-mono text-[10px]">
                      {pgResult.trace.map((step: any, i: number) => (
                        <div key={i} className="flex justify-between gap-2">
                          <span className={step.status === "ok" ? "text-emerald-300" : "text-rose-400 truncate"}>
                            {i + 1}. {step.provider}:{step.model} ({step.accountLabel}) {step.detail ? `— ${step.detail}` : ""}
                          </span>
                          <span className="text-gray-500 shrink-0">{step.latencyMs}ms</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 8. FREE TIER MANAGER */}
        {activeSection === "free-tier" && (
          <div className="space-y-5">
            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <h2 className="text-xs font-bold text-emerald-300 uppercase tracking-widest font-mono">
                Authorized Free Tiers &amp; Local GPU Providers
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(state?.providers || [])
                  .filter((p) => p.category === "free_tier" || p.category === "local_gpu" || p.id === "google")
                  .map((p) => (
                    <div key={p.id} className="p-3.5 bg-[#0b0b0f] border border-[#1d1d26] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white">{p.name}</span>
                        <code className="text-[10px] font-mono text-emerald-300">{p.id}</code>
                      </div>
                      <p className="text-[11px] text-gray-400">{p.freeTierSummary}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setAcctProvider(p.id);
                          setAcctBaseUrl(p.defaultBaseUrl);
                          setActiveSection("add-provider");
                        }}
                        className="px-2.5 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono cursor-pointer"
                      >
                        Configure Free Account →
                      </button>
                    </div>
                  ))}
              </div>
            </div>

            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                  18 Open-Source Gateways &amp; Free Router Ecosystem
                </h2>
                <input
                  type="text"
                  value={ecoSearch}
                  onChange={(e) => setEcoSearch(e.target.value)}
                  placeholder="Filter 18 gateways..."
                  className="bg-[#0b0b0e] border border-[#24242f] px-3 py-1.5 text-xs text-white md:w-64"
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredEcosystem.map((item) => (
                  <div key={item.id} className="p-3.5 bg-[#0b0b0f] border border-[#1f1f28] flex flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white">{item.name}</span>
                        <span className="text-[10px] font-mono text-indigo-300">{item.defaultBaseUrl}</span>
                      </div>
                      <p className="text-[11px] text-gray-400 mt-1">{item.standoutFeature}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAttachEcosystemGateway(item)}
                      className="w-fit px-3 py-1 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-mono cursor-pointer"
                    >
                      + Attach Sidecar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 9. QUOTA DASHBOARD */}
        {activeSection === "quotas" && (
          <div className="space-y-4">
            <div className="p-4 bg-[#111116] border border-[#23232c] text-xs text-gray-400">
              Quotas distinguish <strong className="text-emerald-300">Provider-Reported Credits / Rate-Limit Headers</strong> from <strong className="text-indigo-300">Locally Tracked Usage</strong>. Where a provider does not publish credit balances via API, it is explicitly marked <code>Unexposed</code>.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(state?.accounts || []).map((acct) => {
                const q = acct.providerQuota;
                return (
                  <div key={acct.id} className="p-4 bg-[#111116] border border-[#23232c] space-y-2.5 font-mono">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-white">{acct.label}</span>
                        <span className="text-[10px] text-gray-500 ml-2 uppercase">{acct.provider}</span>
                      </div>
                      <span
                        className={`text-[10px] px-2 py-0.5 border uppercase ${
                          q?.exposure === "provider_reported"
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                            : q?.exposure === "rate_limit_headers"
                            ? "bg-indigo-500/10 border-indigo-500/30 text-indigo-300"
                            : "bg-zinc-900 border-zinc-700 text-zinc-400"
                        }`}
                      >
                        {q?.exposure?.replace(/_/g, " ") || "unverified"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2 bg-[#09090d] border border-[#1d1d26]">
                        <div className="text-gray-500 text-[10px]">LOCAL TRACKED USAGE</div>
                        <div className="text-white mt-0.5">
                          {acct.usedTokensToday.toLocaleString()} / {acct.dailyTokenQuota.toLocaleString()} tok
                        </div>
                        <div className="text-gray-500 text-[10px]">{acct.requestsToday} calls today</div>
                      </div>
                      <div className="p-2 bg-[#09090d] border border-[#1d1d26]">
                        <div className="text-gray-500 text-[10px]">CONFIRMED PROVIDER QUOTA</div>
                        {q?.remainingCreditsUsd !== undefined ? (
                          <div className="text-emerald-300 mt-0.5">
                            ${q.remainingCreditsUsd.toFixed(4)} remaining
                          </div>
                        ) : q?.rpmRemaining !== undefined || q?.tpmRemaining !== undefined ? (
                          <div className="text-indigo-300 mt-0.5">
                            RPM rem: {q.rpmRemaining ?? "?"} • TPM rem: {q.tpmRemaining ?? "?"}
                          </div>
                        ) : (
                          <div className="text-zinc-400 mt-0.5">Unexposed by provider</div>
                        )}
                        {q?.resetAt && <div className="text-gray-500 text-[10px]">Reset: {q.resetAt}</div>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 10. USAGE ANALYTICS */}
        {activeSection === "analytics" && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono">
              <div className="p-4 bg-[#111116] border border-[#23232c]">
                <div className="text-[10px] text-gray-500 uppercase">Provider-Reported Tokens</div>
                <div className="text-xl font-bold text-emerald-300 mt-1">
                  {(summary?.providerReportedTokens ?? 0).toLocaleString()}
                </div>
                <div className="text-[10px] text-gray-500 mt-1">Verified directly from upstream usage payload</div>
              </div>
              <div className="p-4 bg-[#111116] border border-[#23232c]">
                <div className="text-[10px] text-gray-500 uppercase">Locally Estimated Tokens</div>
                <div className="text-xl font-bold text-amber-300 mt-1">
                  {(summary?.estimatedTokens ?? 0).toLocaleString()}
                </div>
                <div className="text-[10px] text-gray-500 mt-1">Heuristic estimate where upstream omitted usage</div>
              </div>
              <div className="p-4 bg-[#111116] border border-[#23232c]">
                <div className="text-[10px] text-gray-500 uppercase">Success / Failover / Failed</div>
                <div className="text-xl font-bold text-white mt-1">
                  {summary?.successfulRequests ?? 0} / {summary?.failoverRequests ?? 0} / {summary?.failedRequests ?? 0}
                </div>
                <div className="text-[10px] text-gray-500 mt-1">Avg latency: {summary?.avgLatencyMs ?? 0}ms</div>
              </div>
            </div>

            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-indigo-300 uppercase tracking-widest font-mono">
                  Per-Project Usage Breakdown
                </h2>
                <button
                  type="button"
                  onClick={handleExportLedgerCsv}
                  className="px-3 py-1.5 bg-[#171720] border border-[#2b2b3a] text-xs font-mono text-gray-200 cursor-pointer"
                >
                  Export CSV
                </button>
              </div>
              {projectAnalytics.length === 0 ? (
                <div className="text-xs font-mono text-gray-500">No project traffic recorded yet.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono">
                  {projectAnalytics.map((p) => (
                    <div key={p.project} className="p-3 bg-[#09090d] border border-[#1d1d26]">
                      <div className="text-xs font-bold text-white">{p.project}</div>
                      <div className="text-[11px] text-gray-400 mt-1">{p.calls} requests • ${p.cost.toFixed(5)} est USD</div>
                      <div className="text-[10px] text-emerald-400 mt-0.5">{p.reported.toLocaleString()} reported tok</div>
                      <div className="text-[10px] text-amber-300">{p.estimated.toLocaleString()} estimated tok</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 11. HEALTH MONITORING */}
        {activeSection === "health" && (
          <div className="space-y-5">
            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                  Live Provider Health &amp; Cooldown Circuit Breakers
                </h2>
                <button
                  type="button"
                  onClick={handleVerifyAllAccounts}
                  disabled={verifyingAll}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-bold cursor-pointer"
                >
                  {verifyingAll ? "Running Probes..." : "Verify All Connections"}
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(state?.accounts || []).map((a) => (
                  <div key={a.id} className="p-3 bg-[#0b0b0f] border border-[#1d1d26] flex items-center justify-between gap-2 text-xs font-mono">
                    <div className="min-w-0">
                      <div className="text-white font-bold truncate">{a.provider} — {a.label}</div>
                      <div className="text-[10px] text-gray-500">
                        Verified: {a.lastVerifiedAt ? new Date(a.lastVerifiedAt).toLocaleString() : "Never"}
                        {a.expiresAt ? ` • Expires: ${a.expiresAt}` : ""}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[10px] uppercase border ${
                        a.healthStatus === "healthy"
                          ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                          : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                      }`}
                    >
                      {a.healthStatus || "unverified"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <h2 className="text-xs font-bold text-amber-300 uppercase tracking-widest font-mono">
                Sidecar &amp; Proxy Nodes
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {(state?.proxies || []).map((px) => (
                  <div key={px.id} className="p-3 bg-[#0b0b0f] border border-[#1d1d26] flex items-center justify-between gap-2 text-xs font-mono">
                    <div className="min-w-0">
                      <div className="text-white font-bold truncate">{px.name}</div>
                      <div className="text-[10px] text-gray-500 truncate">{px.url}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleProbeProxy(px.id)}
                      className="px-2.5 py-1 bg-[#171720] border border-[#2b2b3a] text-[10px] text-gray-200 cursor-pointer"
                    >
                      Probe
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 12. PROJECT INTEGRATIONS */}
        {activeSection === "integrations" && (
          <div className="space-y-5">
            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono">
                    Permanent ALO Gateway Endpoints (Zero Provider Keys in Clients)
                  </h2>
                  <p className="text-xs text-gray-400 mt-1">
                    Integrate all external and internal projects using only this Base URL, an ALO API key, and a stable alias.
                  </p>
                </div>
                <select
                  value={selectedSnippetModel}
                  onChange={(e) => setSelectedSnippetModel(e.target.value)}
                  className="bg-[#0b0b0e] border border-[#252532] px-3 py-1.5 text-xs font-mono text-white"
                >
                  {(state?.combos || []).map((c) => (
                    <option key={c.id} value={c.id}>{c.id}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-xs">
                <div className="p-3 bg-[#09090d] border border-[#1f1f2a] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-gray-500">CANONICAL PRODUCTION BASE URL</div>
                    <code className="text-emerald-300">{canonicalBaseUrl}</code>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy("canon-url", canonicalBaseUrl)}
                    className="px-2.5 py-1 bg-[#171720] border border-[#2a2a38] text-[11px] cursor-pointer"
                  >
                    {copiedId === "canon-url" ? "Copied" : "Copy"}
                  </button>
                </div>
                <div className="p-3 bg-[#09090d] border border-[#1f1f2a] flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-gray-500">ACTIVE RUNTIME BASE URL</div>
                    <code className="text-indigo-300">{runtimeBaseUrl}</code>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy("rt-url", runtimeBaseUrl)}
                    className="px-2.5 py-1 bg-[#171720] border border-[#2a2a38] text-[11px] cursor-pointer"
                  >
                    {copiedId === "rt-url" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["alo-sdk", "ALO SDK (sdk/alo-sdk.ts)"],
                      ["claude-code", "Claude Code"],
                      ["cursor", "Cursor"],
                      ["codex", "Codex CLI"],
                      ["opencode", "OpenCode"],
                      ["curl", "cURL"],
                      ["python", "Python SDK"]
                    ] as const
                  ).map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSnippetTool(id)}
                      className={`px-3 py-1.5 text-xs font-mono border cursor-pointer ${
                        snippetTool === id
                          ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-300"
                          : "bg-[#0b0b0f] border-[#1e1e28] text-gray-400"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                {sdkSource && (
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([sdkSource], { type: "text/typescript" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "alo-sdk.ts";
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Download sdk/alo-sdk.ts
                  </button>
                )}
              </div>

              <div className="bg-[#07070a] border border-[#1f1f28] p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-mono text-gray-400">{integrationSnippets[snippetTool].title}</span>
                  <button
                    type="button"
                    onClick={() => handleCopy("snippet-box", integrationSnippets[snippetTool].code)}
                    className="px-2.5 py-1 bg-[#14141c] border border-[#2a2a38] text-[11px] font-mono text-gray-200 cursor-pointer"
                  >
                    {copiedId === "snippet-box" ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre className="text-xs font-mono text-emerald-300 overflow-x-auto whitespace-pre-wrap">
                  {integrationSnippets[snippetTool].code}
                </pre>
              </div>
            </div>
          </div>
        )}

        {/* 13. AUDIT LOGS */}
        {activeSection === "audit-logs" && (
          <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAuditView("admin")}
                  className={`px-3 py-1.5 text-xs font-mono border cursor-pointer ${
                    auditView === "admin"
                      ? "bg-rose-500/15 border-rose-500/40 text-rose-300"
                      : "bg-[#0b0b0f] border-[#20202a] text-gray-400"
                  }`}
                >
                  Admin &amp; Security Audit ({state?.auditLogs.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setAuditView("requests")}
                  className={`px-3 py-1.5 text-xs font-mono border cursor-pointer ${
                    auditView === "requests"
                      ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-300"
                      : "bg-[#0b0b0f] border-[#20202a] text-gray-400"
                  }`}
                >
                  Request &amp; Failover Logs ({state?.ledger.length ?? 0})
                </button>
              </div>
              <input
                type="text"
                value={ledgerFilter}
                onChange={(e) => setLedgerFilter(e.target.value)}
                placeholder="Filter redacted audit logs..."
                className="bg-[#0b0b0e] border border-[#24242f] px-3 py-1.5 text-xs text-white sm:w-64"
              />
            </div>

            {auditView === "admin" ? (
              <div className="divide-y divide-[#1a1a24] font-mono text-xs">
                {filteredAuditLogs.length === 0 ? (
                  <div className="py-8 text-center text-gray-500">No admin audit events recorded yet.</div>
                ) : (
                  filteredAuditLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <span className="text-indigo-300 mr-2">[{log.action}]</span>
                        <span className="text-gray-200">{log.summary}</span>
                      </div>
                      <span className="text-[10px] text-gray-500 shrink-0">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead>
                    <tr className="border-b border-[#1f1f28] text-[10px] text-gray-500 uppercase">
                      <th className="py-2 pr-3">Time</th>
                      <th className="py-2 pr-3">Key / Project</th>
                      <th className="py-2 pr-3">Alias / Model</th>
                      <th className="py-2 pr-3">Provider</th>
                      <th className="py-2 pr-3">Tokens (Source)</th>
                      <th className="py-2 pr-3">Failovers</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#191922]">
                    {filteredLedger.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pr-3 text-gray-400">{new Date(r.timestamp).toLocaleTimeString()}</td>
                        <td className="py-2 pr-3">
                          <div>{r.aloKeyName}</div>
                          <div className="text-[10px] text-gray-500">{r.projectScope || "default"}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <div className="text-white">{r.comboId || r.model}</div>
                          <div className="text-[10px] text-gray-500">{r.model}</div>
                        </td>
                        <td className="py-2 pr-3 text-gray-300">{r.provider}</td>
                        <td className="py-2 pr-3 text-gray-300">
                          {r.inputTokens}/{r.outputTokens}{" "}
                          <span className="text-[10px] text-indigo-300">({r.tokenSource})</span>
                        </td>
                        <td className="py-2 pr-3 text-gray-400">{r.failoverAttempts}</td>
                        <td className="py-2">
                          <span
                            className={`text-[10px] px-1.5 py-0.5 border uppercase ${
                              r.status === "success"
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                : r.status === "failover"
                                ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                                : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 14. SECURITY SETTINGS */}
        {activeSection === "security" && (
          <div className="space-y-5">
            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-3">
              <h2 className="text-xs font-bold text-emerald-300 uppercase tracking-widest font-mono flex items-center gap-2">
                <Shield className="w-4 h-4" /> Credential Encryption &amp; Key Governance Posture
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
                <div className="p-3 bg-[#09090d] border border-[#1d1d26]">
                  <div className="text-gray-500 text-[10px]">PROVIDER SECRETS</div>
                  <div className="text-emerald-300 mt-1 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" /> AES-256-GCM Encrypted
                  </div>
                </div>
                <div className="p-3 bg-[#09090d] border border-[#1d1d26]">
                  <div className="text-gray-500 text-[10px]">ALO API KEYS</div>
                  <div className="text-emerald-300 mt-1 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" /> SHA-256 One-Way Hash
                  </div>
                </div>
                <div className="p-3 bg-[#09090d] border border-[#1d1d26]">
                  <div className="text-gray-500 text-[10px]">SSRF &amp; LOG REDACTION</div>
                  <div className="text-emerald-300 mt-1 flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Active on All Endpoints
                  </div>
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#111116] border border-[#23232c] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-xs font-bold text-indigo-300 uppercase tracking-widest font-mono flex items-center gap-2">
                  <Cloud className="w-4 h-4" /> Tunnel, MITM Bridge &amp; Cloud Sync Config
                </h2>
                <button
                  type="button"
                  onClick={handleExportCloudSync}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-bold uppercase cursor-pointer"
                >
                  Export Config Bundle
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Tunnel Provider</label>
                  <select
                    value={state?.tunnel.tunnelProvider || "local"}
                    onChange={(e) => handleUpdateTunnel({ tunnelProvider: e.target.value })}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  >
                    <option value="local">Local Server</option>
                    <option value="cloudflare">Cloudflare Tunnel</option>
                    <option value="ngrok">ngrok HTTPS</option>
                    <option value="nginx_ssl">Ubuntu Nginx + SSL (api.alolabs.net)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[10px] font-mono text-gray-400 uppercase block mb-1">Public Gateway Base URL</label>
                  <input
                    type="text"
                    defaultValue={state?.tunnel.publicBaseUrl || canonicalBaseUrl.replace(/\/v1$/, "")}
                    onBlur={(e) => handleUpdateTunnel({ publicBaseUrl: e.target.value.trim() })}
                    className="w-full bg-[#0b0b0e] border border-[#24242f] px-3 py-2 text-xs font-mono text-white"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(state?.tunnel.mitmBridgeEnabled)}
                    onChange={(e) => handleUpdateTunnel({ mitmBridgeEnabled: e.target.checked })}
                  />
                  MITM Domain Interception ({(state?.tunnel.mitmInterceptDomains || []).join(", ")})
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={state?.tunnel.loopGuardEnabled !== false}
                    onChange={(e) => handleUpdateTunnel({ loopGuardEnabled: e.target.checked })}
                  />
                  Global LoopGuard
                </label>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
