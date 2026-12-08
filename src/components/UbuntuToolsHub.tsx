import React, { useEffect, useMemo, useState } from "react";
import {
  Terminal,
  Server,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  ExternalLink,
  Search,
  RefreshCw,
  Sparkles,
  ShieldCheck,
  Cpu
} from "lucide-react";
import { UBUNTU_FREE_TOOLS, UbuntuFreeTool } from "../data/ubuntuFreeTools";
import { copyTextToClipboard } from "../core/utils/clipboard";

interface UbuntuToolsHubProps {
  onAskAiWithPrompt: (prompt: string) => void;
}

interface UbuntuHostStatus {
  host: {
    osName: string;
    platform: string;
    arch: string;
    nodeVersion: string;
    cpus: number;
    totalMemGb: number;
    freeMemGb: number;
  };
  tools: Record<string, { installed: boolean; path?: string }>;
}

const CATEGORIES: Array<"All" | UbuntuFreeTool["category"]> = [
  "All",
  "AI & Dev",
  "Video & Audio",
  "Files & Text",
  "System & Containers",
  "Networking & Web",
  "Image & OCR",
  "Research & Learning"
];

export default function UbuntuToolsHub({ onAskAiWithPrompt }: UbuntuToolsHubProps) {
  const [selectedCategory, setSelectedCategory] = useState<"All" | UbuntuFreeTool["category"]>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [showInstalledOnly, setShowInstalledOnly] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [hostStatus, setHostStatus] = useState<UbuntuHostStatus | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [showDeployGuide, setShowDeployGuide] = useState(false);

  const scanHost = async () => {
    setIsScanning(true);
    setScanError(null);
    try {
      const res = await fetch("/api/tools/ubuntu-status");
      const data = await res.json();
      if (data.success) {
        setHostStatus({ host: data.host, tools: data.tools || {} });
      } else {
        setScanError(data.error || "Could not scan host environment.");
      }
    } catch (err: any) {
      setScanError(err.message || "Network error scanning host.");
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    scanHost();
  }, []);

  const handleCopy = (id: string, text: string) => {
    copyTextToClipboard(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const filteredTools = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return UBUNTU_FREE_TOOLS.filter((t) => {
      if (selectedCategory !== "All" && t.category !== selectedCategory) return false;
      if (showInstalledOnly) {
        if (!t.binaryKey || !hostStatus?.tools?.[t.binaryKey]?.installed) return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.summary.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.sourceSection.toLowerCase().includes(q) ||
        t.ubuntuInstall.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery, showInstalledOnly, hostStatus]);

  const installedCount = useMemo(() => {
    if (!hostStatus?.tools) return 0;
    return UBUNTU_FREE_TOOLS.filter((t) => t.binaryKey && hostStatus.tools[t.binaryKey]?.installed).length;
  }, [hostStatus]);

  return (
    <div className="flex flex-col h-full bg-[#0b0b0e] text-gray-200 p-6 md:p-8 lg:p-10 overflow-y-auto font-sans">
      <div className="max-w-5xl mx-auto w-full space-y-6 fade-in">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1f1f26] pb-6">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
              <Terminal className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight font-display uppercase">
                Ubuntu Free &amp; Open-Source Tools
              </h1>
              <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">
                Verified 100% free, no-payment open-source tools curated from your directories for running on Ubuntu Server.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowDeployGuide(!showDeployGuide)}
              className={`px-3 py-2 text-xs font-mono font-bold border transition flex items-center gap-1.5 ${
                showDeployGuide
                  ? "bg-rose-500/15 border-rose-500/30 text-rose-300"
                  : "bg-[#121218] border-[#23232c] text-gray-300 hover:text-white"
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              Ubuntu Server Setup
            </button>
            <button
              type="button"
              onClick={scanHost}
              disabled={isScanning}
              className="px-3 py-2 bg-[#121218] hover:bg-[#1a1a22] border border-[#23232c] text-xs font-mono font-bold text-emerald-400 flex items-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? "animate-spin" : ""}`} />
              {isScanning ? "Scanning..." : "Scan Host"}
            </button>
          </div>
        </div>

        {/* Host Environment Status Bar */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="p-3.5 bg-[#111116] border border-[#1f1f26]">
            <span className="text-[10px] font-mono uppercase text-gray-500 block">Host OS</span>
            <span className="text-xs font-bold text-white mt-1 block truncate">
              {hostStatus ? hostStatus.host.osName : scanError ? "Unavailable" : "Detecting..."}
            </span>
          </div>
          <div className="p-3.5 bg-[#111116] border border-[#1f1f26]">
            <span className="text-[10px] font-mono uppercase text-gray-500 block">Runtime &amp; CPU</span>
            <span className="text-xs font-bold text-gray-200 mt-1 block font-mono">
              {hostStatus ? `Node ${hostStatus.host.nodeVersion} • ${hostStatus.host.cpus} vCPU` : "—"}
            </span>
          </div>
          <div className="p-3.5 bg-[#111116] border border-[#1f1f26]">
            <span className="text-[10px] font-mono uppercase text-gray-500 block">Host Memory</span>
            <span className="text-xs font-bold text-gray-200 mt-1 block font-mono">
              {hostStatus ? `${hostStatus.host.freeMemGb} GB free / ${hostStatus.host.totalMemGb} GB` : "—"}
            </span>
          </div>
          <div className="p-3.5 bg-[#111116] border border-[#1f1f26]">
            <span className="text-[10px] font-mono uppercase text-gray-500 block">Detected CLI Tools</span>
            <span className="text-xs font-bold text-emerald-400 mt-1 block font-mono">
              {installedCount} / {UBUNTU_FREE_TOOLS.filter((t) => t.binaryKey).length} installed on host
            </span>
          </div>
        </div>

        {/* Ubuntu Server Deployment Guide Drawer */}
        {showDeployGuide && (
          <div className="p-5 bg-[#111116] border border-rose-500/20 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-rose-400 uppercase tracking-widest font-mono flex items-center gap-2">
                <Cpu className="w-4 h-4" /> Running Alo AI on Ubuntu 22.04 / 24.04 Server
              </h2>
              <span className="text-[10px] font-mono text-gray-500">Port 3000 • Production Build</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 bg-[#0b0b0e] border border-[#1f1f28] space-y-2">
                <div className="font-bold text-gray-200">1. Install Dependencies &amp; Build</div>
                <pre className="text-[11px] font-mono text-emerald-300 bg-black/40 p-2.5 overflow-x-auto">
{`sudo apt update && sudo apt install -y git ffmpeg python3
npm install
npm run build
NODE_ENV=production npm start`}
                </pre>
              </div>
              <div className="p-3.5 bg-[#0b0b0e] border border-[#1f1f28] space-y-2">
                <div className="font-bold text-gray-200">2. Reverse Proxy (Caddy Auto-HTTPS) + Local AI</div>
                <pre className="text-[11px] font-mono text-amber-300 bg-black/40 p-2.5 overflow-x-auto">
{`# Caddyfile:
your-domain.com {
  reverse_proxy localhost:3000
}
# Optional local free models via Ollama:
curl -fsSL https://ollama.com/install.sh | sh`}
                </pre>
              </div>
            </div>
          </div>
        )}

        {/* Search & Category Filters */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search free Ubuntu tools (e.g. ffmpeg, ollama, caddy, ocr, docker)..."
                className="w-full bg-[#111116] border border-[#23232c] pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500/50 font-mono"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowInstalledOnly(!showInstalledOnly)}
              className={`px-3.5 py-2 text-xs font-mono font-bold border transition shrink-0 ${
                showInstalledOnly
                  ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                  : "bg-[#111116] border-[#23232c] text-gray-400 hover:text-white"
              }`}
            >
              {showInstalledOnly ? "✓ Installed on Host Only" : "Show Installed Only"}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-[11px] font-mono border transition ${
                  selectedCategory === cat
                    ? "bg-rose-500/15 border-rose-500/30 text-rose-300 font-bold"
                    : "bg-[#111116] border-[#1f1f26] text-gray-400 hover:text-gray-200"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Tools Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredTools.map((tool) => {
            const hostCheck = tool.binaryKey ? hostStatus?.tools?.[tool.binaryKey] : undefined;
            const isInstalled = hostCheck?.installed === true;

            return (
              <div
                key={tool.id}
                className="p-4 bg-[#111116] border border-[#1f1f26] hover:border-[#2e2e3a] transition flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-bold text-white">{tool.name}</h3>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 uppercase">
                          FREE • NO PAYWALL
                        </span>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 bg-zinc-900 border border-zinc-800 text-zinc-400">
                          {tool.deployType}
                        </span>
                      </div>
                      <p className="text-[10px] font-mono text-gray-500 mt-1">
                        {tool.category} • {tool.license}
                      </p>
                    </div>

                    {tool.binaryKey && (
                      <div
                        className={`flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono border shrink-0 ${
                          isInstalled
                            ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                            : "bg-zinc-900/70 border-zinc-800 text-zinc-500"
                        }`}
                        title={isInstalled ? `Found at ${hostCheck?.path}` : "Not installed on current host"}
                      >
                        {isInstalled ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                        <span>{isInstalled ? "Installed" : "Not on host"}</span>
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-gray-300 leading-relaxed">{tool.summary}</p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-[#1b1b22]">
                  <div className="flex items-center justify-between gap-2 bg-[#09090c] border border-[#1c1c24] px-2.5 py-2">
                    <code className="text-[10px] font-mono text-emerald-300 truncate">{tool.ubuntuInstall}</code>
                    <button
                      type="button"
                      onClick={() => handleCopy(tool.id, tool.ubuntuInstall)}
                      className="text-gray-400 hover:text-white shrink-0 p-1"
                      title="Copy Ubuntu install command"
                    >
                      {copiedId === tool.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={tool.officialUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-mono text-gray-400 hover:text-white flex items-center gap-1"
                    >
                      Official Repo <ExternalLink className="w-3 h-3" />
                    </a>

                    <button
                      type="button"
                      onClick={() =>
                        onAskAiWithPrompt(
                          `How do I set up and use ${tool.name} (${tool.officialUrl}) on Ubuntu Server? Give practical commands.`
                        )
                      }
                      className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[10px] font-mono font-bold flex items-center gap-1 transition"
                    >
                      <Sparkles className="w-3 h-3" />
                      Ask Alo AI
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {filteredTools.length === 0 && (
          <div className="p-8 text-center border border-[#1f1f26] bg-[#111116] text-xs text-gray-500">
            No matching free Ubuntu tools found for your current filter.
          </div>
        )}

        {/* Verification Notice */}
        <div className="p-4 border border-emerald-500/15 bg-emerald-500/5 flex items-start gap-3">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <p className="text-[11px] text-gray-400 leading-relaxed">
            Every entry above was verified from your directory list for zero-payment open-source licensing, official repository URLs, and Ubuntu Server compatibility. Paid SaaS, proprietary paywalls, and unverified third-party mirrors were excluded.
          </p>
        </div>
      </div>
    </div>
  );
}
