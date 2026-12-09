/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import {
  MessageSquare,
  Users,
  Database,
  Wifi,
  Sparkles,
  RefreshCw,
  Clock,
  ShieldAlert,
  Menu,
  Activity,
  Compass,
  Code,
  Brain
} from "lucide-react";

import { ProviderInfo, ModelInfo, ChatMessage, FileMetadata, CrewAgent, ChatSession, CustomProvider, RoutingMode, OpenRoutingConfig, PromptTemplate } from "./types";
import { DEFAULT_SYSTEM_PROMPTS, DEFAULT_SYSTEM_INSTRUCTION } from "./data/defaultSystemPrompts";
import Sidebar from "./components/Sidebar";
import AdminLoginGate from "./components/AdminLoginGate";
import RightRail from "./components/RightRail";
import MainContent from "./components/MainContent";
import CommandBar from "./components/CommandBar";
import DiagnosticPanel from "./components/DiagnosticPanel";
import ProviderSettings from "./components/ProviderSettings";
import CustomModelSettings from "./components/CustomModelSettings";
import SystemLogPanel from "./components/SystemLogPanel";
import { CommandContext } from "./core/commands/commandRegistry";
import { parseAndExecuteSlashCommand } from "./core/commands/slashCommandParser";
import { runAgentTask } from "./core/agents/runAgentTask";
import { logger } from "./core/utils/systemLogger";
import { runSwarmTask } from "./core/swarm/runSwarmTask";
import { extractMemories } from "./core/memory/memoryExtractor";
import { routeModel, buildCascadeQueue, CascadeQueueEntry } from "./core/agents/modelRouter";
import {
  getApiKeys,
  loadApiKeys,
  purgeLegacyCredentialCache,
  setApiKey,
  deleteApiKey
} from "./lib/encryption";
import { systemEvents } from "./core/utils/systemEvents";

export function parseThinkingTags(text: string): { content: string; reasoning: string } {
  let content = text;
  let reasoning = "";

  // Regex to match closed <think>...</think> tags
  const closedRegex = /<think>([\s\S]*?)<\/think>/g;
  let match;
  
  while ((match = closedRegex.exec(text)) !== null) {
    reasoning += (reasoning ? "\n\n" : "") + match[1].trim();
  }
  
  content = content.replace(closedRegex, "").trim();

  // Check if there is an unclosed <think> tag at the end (common during streaming)
  const openIndex = content.indexOf("<think>");
  if (openIndex !== -1) {
    const unfinishedReasoning = content.slice(openIndex + 7);
    reasoning += (reasoning ? "\n\n" : "") + unfinishedReasoning.trim();
    content = content.slice(0, openIndex).trim();
  }

  return { content, reasoning };
}

// Default prepopulated Providers
const DEFAULT_PROVIDERS: ProviderInfo[] = [
  { id: "openai", name: "OpenAI", logo: "[O]", apiKeyPlaceholder: "sk-...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" },
  { id: "anthropic", name: "Anthropic", logo: "[A]", apiKeyPlaceholder: "sk-ant-...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" },
  { id: "google", name: "Google Gemini", logo: "[G]", apiKeyPlaceholder: "AIzaSy...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" },
  { id: "deepseek", name: "DeepSeek", logo: "[D]", apiKeyPlaceholder: "sk-...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" },
  { id: "groq", name: "Groq", logo: "[Q]", apiKeyPlaceholder: "gsk_...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" },
  { id: "nvidia", name: "Nvidia NIM", logo: "[N]", apiKeyPlaceholder: "nvapi-...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" },
  { id: "openrouter", name: "OpenRouter", logo: "[R]", apiKeyPlaceholder: "sk-or-v1-...", hasKey: false, color: "border-gray-500 bg-gray-500/10 text-gray-400" }
];

function ConsoleApp() {
  type Panel = "chat" | "code" | "data" | "providers" | "media" | "memory" | "research" | "routing" | "tools" | "free-tier" | "gateway";
  const [activePanel, setActivePanel] = useState<Panel>("chat");
  const [showOnboarding, setShowOnboarding] = useState(true);
  const [hasSeenIntro, setHasSeenIntro] = useState(true);
  const [providers, setProviders] = useState<ProviderInfo[]>(DEFAULT_PROVIDERS);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [routingMode, setRoutingMode] = useState<RoutingMode>("best_match");
  const [cooldownMap, setCooldownMap] = useState<Record<string, number>>({});
  const [openRoutingConfig, setOpenRoutingConfig] = useState<OpenRoutingConfig>(() => {
    const defaultCfg: OpenRoutingConfig = {
      freeModelsQueue: [
        "openrouter/free",
        "deepseek/deepseek-r1:free",
        "meta-llama/llama-3.3-70b-instruct:free",
        "qwen/qwen-2.5-72b-instruct:free",
        "llama-3.3-70b-versatile"
      ],
      paidModelsQueue: [
        "openrouter/auto",
        "deepseek-v3",
        "gpt-4o-mini",
        "claude-3-5-haiku",
        "gemini-2.5-flash"
      ],
      autoCascadeOnLimit: true,
      allowPaidFallback: true,
      preferFreeFirst: true,
      useOpenRouterNativeFallback: true
    };
    try {
      const saved = localStorage.getItem("alo_ai_open_routing_config");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.paidModelsQueue)) {
          // Older builds stored invented model ids; normalise them on load.
          parsed.paidModelsQueue = parsed.paidModelsQueue.map((id: string) =>
            id === "gemini-4-hydrogen"
              ? "gemini-2.5-flash"
              : id === "gemini-4-neon"
                ? "gemini-2.5-pro"
                : id === "gemini-3.1-flash-lite"
                  ? "gemini-2.0-flash-lite"
                  : id
          );
        }
        return { ...defaultCfg, ...parsed };
      }
    } catch (e) {}
    return defaultCfg;
  });
  const [systemPrompts, setSystemPrompts] = useState<PromptTemplate[]>(() => {
    try {
      const saved = localStorage.getItem("alo_ai_system_prompt_library");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Ensure all built-in defaults exist while preserving usage counts & custom prompts
          const existingIds = new Set(parsed.map((p: PromptTemplate) => p.id));
          const missingDefaults = DEFAULT_SYSTEM_PROMPTS.filter((d) => !existingIds.has(d.id));
          return [...parsed, ...missingDefaults];
        }
      }
    } catch (e) {
      console.error("Failed to parse system prompt library", e);
    }
    return DEFAULT_SYSTEM_PROMPTS;
  });

  const [systemInstruction, setSystemInstruction] = useState(DEFAULT_SYSTEM_INSTRUCTION);

  // Responsive UI States
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isRightRailOpen, setIsRightRailOpen] = useState(false);

  // Prevent mobile overlay conflict
  useEffect(() => {
    if (isSidebarOpen && window.innerWidth < 768) {
      setIsRightRailOpen(false);
    }
  }, [isSidebarOpen]);

  useEffect(() => {
    if (isRightRailOpen && window.innerWidth < 768) {
      setIsSidebarOpen(false);
    }
  }, [isRightRailOpen]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [isCustomSettingsOpen, setIsCustomSettingsOpen] = useState(false);
  const [isLogsOpen, setIsLogsOpen] = useState(false);
  const [customProviders, setCustomProviders] = useState<CustomProvider[]>(() => {
    const savedCustom = localStorage.getItem("alo_ai_custom_providers") || localStorage.getItem("muah_ai_custom_providers");
    if (savedCustom) {
      try {
        return JSON.parse(savedCustom);
      } catch (e) {
        console.error("Failed to parse custom providers", e);
      }
    }
    return [];
  });

  // Core Active Session state
  const [session, setSession] = useState<ChatSession>({
    id: `session-${Date.now()}`,
    name: "New Chat",
    messages: [],
    activeModelIds: [],
    fileIds: [],
    budgetLimit: 5.0,
    currentSpend: 0.0,
    systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
    systemPromptId: "sys-alo-orchestrator",
    createdAt: new Date().toISOString()
  });

  // Sessions list for persistence
  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    const savedSessions = localStorage.getItem("alo_ai_sessions") || localStorage.getItem("muah_ai_sessions");
    if (savedSessions) {
      try {
        const parsed = JSON.parse(savedSessions);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch (e) {
        console.error("Failed to parse sessions on init", e);
      }
    }
    return [];
  });

  // Local files state
  const [files, setFiles] = useState<FileMetadata[]>([]);

  // Token tracker
  const totalTokensUsed = session.messages.reduce((acc, msg) => {
    const tokens = typeof msg.tokens === 'object' ? msg.tokens?.total || 0 : (msg.tokens || 0);
    return acc + (tokens || Math.floor((msg.content?.length || 0) / 4) + Math.floor((msg.reasoning?.length || 0) / 4));
  }, 0);
  const [freeOnly, setFreeOnly] = useState(false);

  // Command Bar State
  const [isCommandBarOpen, setIsCommandBarOpen] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const handleAbortRequest = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsSending(false);
    }
  };

  // Global Keyboard listener for Command Palette (Cmd+K / Ctrl+K) and Quick Shortcuts (G C, G W, etc.)
  useEffect(() => {
    let keyBuffer = "";
    let bufferTimeout: ReturnType<typeof setTimeout>;

    function handleKeyDown(e: KeyboardEvent) {
      // Toggle Command Bar with Cmd+K or Ctrl+K
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandBarOpen((prev) => !prev);
        return;
      }

      // Quick double-key shortcuts (Only when no input/textarea is focused)
      const isInputFocused = document.activeElement?.tagName === "INPUT" || document.activeElement?.tagName === "TEXTAREA";
      if (!isInputFocused && !e.metaKey && !e.ctrlKey && !e.altKey) {
        keyBuffer += e.key.toUpperCase();
        clearTimeout(bufferTimeout);

        // Map sequential characters
        if (keyBuffer === "GC" || keyBuffer === "G C") {
          setActivePanel("chat");
          keyBuffer = "";
        } else if (keyBuffer === "GW" || keyBuffer === "G W") {
          setActivePanel("code");
          keyBuffer = "";
        } else if (keyBuffer === "GD" || keyBuffer === "G D") {
          setActivePanel("data");
          keyBuffer = "";
        } else if (keyBuffer === "SC" || keyBuffer === "S C") {
          clearChat();
          keyBuffer = "";
        } else if (keyBuffer === "ST" || keyBuffer === "S T") {
          toggleTheme();
          keyBuffer = "";
        }

        bufferTimeout = setTimeout(() => {
          keyBuffer = "";
        }, 1000); // 1s window for sequential keys
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      clearTimeout(bufferTimeout);
    };
  }, []);

  // Save sessions to localStorage when they change
  useEffect(() => {
    if (sessions.length > 0) {
      localStorage.setItem("alo_ai_sessions", JSON.stringify(sessions));
    }
  }, [sessions]);

  useEffect(() => {
    localStorage.setItem("alo_ai_custom_providers", JSON.stringify(customProviders));
  }, [customProviders]);

  useEffect(() => {
    localStorage.setItem("alo_ai_open_routing_config", JSON.stringify(openRoutingConfig));
  }, [openRoutingConfig]);

  useEffect(() => {
    localStorage.setItem("alo_ai_system_prompt_library", JSON.stringify(systemPrompts));
  }, [systemPrompts]);

  // Sync current session into the sessions list
  useEffect(() => {
    // Auto-name the session if it's new and has messages
    if ((session.name === "New Chat" || session.name === "Yeni Sohbet") && session.messages.length > 0) {
      const firstUserMsg = session.messages.find(m => m.role === "user");
      if (firstUserMsg) {
        const newName = firstUserMsg.content.slice(0, 30) + (firstUserMsg.content.length > 30 ? "..." : "");
        setSession(prev => ({ ...prev, name: newName }));
        return; // The next effect run will handle the sync
      }
    }

    setSessions(prev => {
      // Don't save empty default sessions unless they are explicitly created
      if (session.messages.length === 0 && (session.name === "New Chat" || session.name === "Yeni Sohbet") && prev.length > 0) {
        return prev;
      }
      
      const index = prev.findIndex(s => s.id === session.id);
      if (index >= 0) {
        const updated = [...prev];
        updated[index] = session;
        return updated;
      } else {
        return [session, ...prev];
      }
    });
    localStorage.setItem("alo_ai_last_active_id", session.id);
  }, [session]);

  const handleNewChat = () => {
    const newSession: ChatSession = {
      id: `session-${Date.now()}`,
      name: "New Chat",
      messages: [],
      activeModelIds: [],
      fileIds: [],
      budgetLimit: 5.0,
      currentSpend: 0.0,
      systemInstruction: DEFAULT_SYSTEM_INSTRUCTION,
      systemPromptId: "sys-alo-orchestrator",
      createdAt: new Date().toISOString()
    };
    setSession(newSession);
    setSystemInstruction(DEFAULT_SYSTEM_INSTRUCTION);
    setActivePanel("chat");
  };

  const handleSwitchSession = (id: string) => {
    const target = sessions.find(s => s.id === id);
    if (target) {
      setSession(target);
      setSystemInstruction(target.systemInstruction || DEFAULT_SYSTEM_INSTRUCTION);
      setFiles([]);
      setActivePanel("chat");
      setIsSidebarOpen(false);
    }
  };

  const handleUpdateSessionSystemInstruction = (nextInstruction: string, promptId?: string, targetSessionId?: string) => {
    const sid = targetSessionId || session.id;
    if (sid === session.id) {
      setSystemInstruction(nextInstruction);
      setSession(prev => ({
        ...prev,
        systemInstruction: nextInstruction,
        systemPromptId: promptId
      }));
    }
    setSessions(prev =>
      prev.map(s =>
        s.id === sid
          ? { ...s, systemInstruction: nextInstruction, systemPromptId: promptId }
          : s
      )
    );
  };

  const handleApplySystemPrompt = (prompt: PromptTemplate, targetSessionId?: string) => {
    handleUpdateSessionSystemInstruction(prompt.content, prompt.id, targetSessionId);
    setSystemPrompts(prev =>
      prev.map(p =>
        p.id === prompt.id
          ? { ...p, usageCount: (p.usageCount || 0) + 1, updatedAt: new Date().toISOString() }
          : p
      )
    );
  };

  const handleSaveSystemPrompt = (
    draft: { id?: string; title: string; description: string; content: string; category: string },
    applyToSessionId?: string
  ) => {
    const now = new Date().toISOString();
    let savedPrompt: PromptTemplate;

    if (draft.id) {
      const existing = systemPrompts.find(p => p.id === draft.id);
      savedPrompt = {
        id: draft.id,
        title: draft.title,
        description: draft.description,
        content: draft.content,
        category: draft.category,
        tags: existing?.tags || [draft.category.toLowerCase()],
        isBuiltIn: existing?.isBuiltIn ?? false,
        usageCount: existing?.usageCount || 0,
        createdAt: existing?.createdAt || now,
        updatedAt: now
      };
      setSystemPrompts(prev => prev.map(p => (p.id === draft.id ? savedPrompt : p)));
    } else {
      savedPrompt = {
        id: `sys-custom-${Date.now()}`,
        title: draft.title,
        description: draft.description,
        content: draft.content,
        category: draft.category,
        tags: [draft.category.toLowerCase()],
        isBuiltIn: false,
        usageCount: applyToSessionId ? 1 : 0,
        createdAt: now,
        updatedAt: now
      };
      setSystemPrompts(prev => [savedPrompt, ...prev]);
    }

    if (applyToSessionId) {
      handleUpdateSessionSystemInstruction(savedPrompt.content, savedPrompt.id, applyToSessionId);
    }
  };

  const handleDeleteSystemPrompt = (promptId: string) => {
    setSystemPrompts(prev => prev.filter(p => p.id !== promptId || p.isBuiltIn));
  };

  const handleDeleteSession = (id: string) => {
    setSessions(prev => {
      const filtered = prev.filter(s => s.id !== id);
      if (filtered.length === 0) {
        // Don't allow 0 sessions, create a new one
        const fresh: ChatSession = {
          id: `session-${Date.now()}`,
          name: "New Chat",
          messages: [],
          activeModelIds: [],
          fileIds: [],
          budgetLimit: 5.0,
          currentSpend: 0.0,
          createdAt: new Date().toISOString()
        };
        setSession(fresh);
        return [fresh];
      }
      
      if (id === session.id) {
        setSession(filtered[0]);
      }
      return filtered;
    });
  };

  const clearChat = () => {
    setSession((prev) => ({
      ...prev,
      messages: []
    }));
  };

  const resetWorkspace = () => {
    setSession((prev) => ({
      ...prev,
      messages: [],
      currentSpend: 0.0
    }));
    setFiles([]);
    
  };

  const addSystemMessage = (content: string, toolCalls?: any[]) => {
    const sysMsg: ChatMessage = {
      id: `system-${Date.now()}`,
      role: "assistant",
      content,
      modelId: "system",
      timestamp: new Date().toLocaleTimeString(),
      toolCalls
    };
    setSession((prev) => ({
      ...prev,
      messages: [...prev.messages, sysMsg]
    }));
  };

  const toggleTheme = () => {
    const isLight = document.documentElement.classList.toggle("light");
    addSystemMessage(isLight ? "[i] **Switched to Light theme mode.**" : "[i] **Switched to Dark theme mode.**");
  };

  const commandBarContext: CommandContext = {
    setActivePanel: (panel: string) => setActivePanel(panel as any),
    runTool: async (toolId: string, input: any) => {
      const res = await fetch("/api/tool/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId, input })
      });
      return await res.json();
    },
    clearChat,
    resetWorkspace,
    addSystemMessage,
    toggleTheme,
    sendMessage: (text, mode, customSys, aiMode) => {
      setActivePanel("chat");
      handleSendMessage(text, mode || "best_match", customSys || "", aiMode || "balanced");
    }
  };

  // Load Models on Mount
  useEffect(() => {
    async function loadModels() {
      try {
        const keysObj = getApiKeys();
        let allModels: ModelInfo[] = [];

        for (const [providerId, customApiKey] of Object.entries(keysObj)) {
          if (!customApiKey) continue;
          try {
            // The key stays server-side: send only the provider id and let the
            // server resolve the credential from its encrypted vault.
            const res = await fetch("/api/validate-key", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ providerId })
            });
            if (res.ok) {
              const data = await res.json();
              if (data.success && data.models && Array.isArray(data.models)) {
                const newModels = data.models.map((m: any) => ({
                  id: m.id,
                  provider: m.provider,
                  displayName: m.name,
                  category: ["text", "code"],
                  contextWindow: m.contextWindow || 128000,
                  maxOutputTokens: 4096, // Add default maxOutputTokens
                  pricing: m.pricing || { inputPer1M: 0, outputPer1M: 0, currency: "USD" },
                  isFree: m.isFree,
                  capabilities: {
                    functionCalling: true,
                    vision: true,
                    streaming: true,
                    jsonMode: true
                  },
                  status: "active",
                  health: {
                    consecutiveFailures: 0,
                    avgLatencyMs: 200,
                    successRate: 100
                  },
                  isNew: false
                }));
                allModels = [...allModels, ...newModels];
              }
            }
          } catch (e) {
            console.warn(`Failed to load models for ${providerId}`, e);
          }
        }
        
        // Also fetch default models if needed from /api/models
        try {
          const res = await fetch("/api/models");
          if (res.ok) {
            const defaultModels = await res.json();
            allModels = [...allModels, ...defaultModels.filter((dm: any) => !allModels.some((am: any) => am.id === dm.id))];
          }
        } catch(e) {}
        
        setModels(allModels);
      } catch (err) {
        console.warn("Could not fetch models:", err);
        setModels([]);
      }
    }
    loadModels();
  }, []);

  // Onboarding Escape handler
  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setHasSeenIntro(true);
      }
    }
    if (!hasSeenIntro) {
      window.addEventListener("keydown", handleGlobalKeyDown);
    }
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [hasSeenIntro]);

  // Provider credentials live in the server-side encrypted vault. Remove any
  // copy left behind by the old localStorage implementation, then hydrate the
  // in-memory view (metadata only) from the server.
  useEffect(() => {
    purgeLegacyCredentialCache();
    loadApiKeys()
      .then((keysObj) => {
        const providersWithKeys = Object.keys(keysObj);
        if (providersWithKeys.length > 0) {
          setProviders((prev) =>
            prev.map((p) => (providersWithKeys.includes(p.id) ? { ...p, hasKey: true } : p))
          );
        }
      })
      .catch((e) => console.error("Failed to load credential vault:", e));
  }, []);

  // Update a single provider's API key
  const handleUpdateApiKey = async (providerId: string, key: string) => {
    try {
      if (key.trim()) {
        const saved = await setApiKey(providerId, key);
        setProviders((prev) =>
          prev.map((p) => (p.id === providerId ? { ...p, hasKey: saved } : p))
        );
      } else {
        await deleteApiKey(providerId);
        setProviders((prev) =>
          prev.map((p) => (p.id === providerId ? { ...p, hasKey: false } : p))
        );
      }
    } catch (e) {
      console.error("Failed to update the credential vault:", e);
    }
  };

  // Perform quick key verification check
  const handleValidateKey = async (providerId: string) => {
    addSystemMessage(`[~] **Verifying ${providerId.toUpperCase()} API key...** Connecting to provider network.`, [{
      toolId: "api_verify",
      toolName: "API Verification Module",
      input: { provider: providerId },
      output: { status: "pending" },
      success: true,
      latencyMs: 150
    }]);

    try {
      const keysObj = getApiKeys();
      const customApiKey = keysObj[providerId];

      if (!customApiKey) {
        addSystemMessage(`[ERR] **${providerId.toUpperCase()} API Key Validation Failed:** Key cannot be empty.`);
        return;
      }

      const response = await fetch("/api/validate-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId, customApiKey })
      });

      const text = await response.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error(`Response is not JSON: ${text.slice(0, 50)}...`);
      }
      
      if (data.success) {
        addSystemMessage(`[OK] **${providerId.toUpperCase()} API Key Verified:** Connection succeeded. Models have been integrated into your workspace and are ready to select.`);
        if (data.models && Array.isArray(data.models)) {
          const newModelIds = data.models.map((m: any) => m.id);
          setModels(prev => {
            const otherModels = prev.filter(m => m.provider !== providerId);
            const newModels = data.models.map((m: any) => ({
              id: m.id,
              provider: m.provider,
              displayName: m.name,
              category: ["text", "code"], // default categories
              contextWindow: m.contextWindow || 128000,
              pricing: m.pricing || { inputPer1M: 0, outputPer1M: 0 },
              isFree: m.isFree,
              isNew: false
            }));
            return [...otherModels, ...newModels];
          });
          setSession(prev => {
            const recommendedModelId = newModelIds.find(id => id.includes("gpt-4o") || id.includes("claude-3-5") || id.includes("gemini-4") || id.includes("gemini-3") || id.includes("llama-3.3") || id.includes("deepseek-chat")) || newModelIds[0];
            let nextActiveIds = Array.from(new Set([...prev.activeModelIds, recommendedModelId]));
            
            // If in manual mode and multiple models become active, keep only the most recent one to enforce single selection
            if (routingMode === "manuel" && nextActiveIds.length > 1) {
              nextActiveIds = [recommendedModelId];
            }
            
            return {
              ...prev,
              activeModelIds: nextActiveIds
            };
          });
        }
      } else {
        addSystemMessage(`[ERR] **${providerId.toUpperCase()} API Key Validation Failed:** ${data.error || "Unknown error occurred."}`);
      }
    } catch (e: any) {
      addSystemMessage(`[ERR] **${providerId.toUpperCase()} API Key Validation Failed:** Connection error (${e.message}).`);
    }
  };

  // Toggle active models
  const handleToggleModel = (modelId: string) => {
    let warningTriggered = false;
    setSession((prev) => {
      const isCurrentlyActive = prev.activeModelIds.includes(modelId);
      let newActiveIds = [...prev.activeModelIds];

      if (routingMode === "manuel") {
        // Enforce exactly one active model in manual mode
        newActiveIds = [modelId];
      } else {
        if (isCurrentlyActive) {
          // Enforce at least one active model in parallel mode
          if (newActiveIds.length > 1) {
            newActiveIds = newActiveIds.filter((id) => id !== modelId);
          }
        } else {
          // Soft budget: Limit to 4 parallel comparison selections to avoid connection pool lockout
          if (newActiveIds.length < 4) {
            newActiveIds.push(modelId);
          } else {
            warningTriggered = true;
          }
        }
      }

      return { ...prev, activeModelIds: newActiveIds };
    });

    if (warningTriggered) {
      addSystemMessage("[WARN] Maximum of 4 concurrent comparison nodes allowed to prevent rate-limit throttling.");
    }
  };

  const handleSelectModel = (modelId: string) => {
    setSession((prev) => ({
      ...prev,
      activeModelIds: [modelId]
    }));
  };

  const handleSetComparisonModels = (modelIds: string[]) => {
    const uniqueIds = Array.from(new Set(modelIds.filter(Boolean))).slice(0, 4);
    setSession((prev) => ({
      ...prev,
      activeModelIds: uniqueIds
    }));
  };

  // Handle send message with Tool Orchestrator integration
  const handleSendMessage = async (
    text: string,
    mode: string,
    customSystemInstruction: string,
    aiMode: "fast" | "balanced" | "deep" | "agent" | "swarm" | "research" | "planner" = "balanced",
    isContinue: boolean = false,
    effortLevel: "low" | "medium" | "high" | "max" = "medium",
    behaviorMode: "normal" | "assistant" | "expert" | "architect" = "normal",
    selectedModelId?: string,
    deepThinkEnabled: boolean = false
  ) => {
    if (isSending) return;
    if ((!selectedModelId || selectedModelId === "") && session.activeModelIds.length === 0 && routingMode === "manuel" && !customProviders.some(p => p.isActive)) {
      addSystemMessage("[ERR] **No Active Model Selected:** In manual mode, select at least one model from Providers or activate a Custom GPU Provider.");
      return;
    }

    setIsSending(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const filesToSend = [...files];

    let textToProcess = text;
    if (!textToProcess.trim() && filesToSend.length > 0) {
      textToProcess = "Inspect and analyze the attached files.";
    }

    if (isContinue) {
      // Find the last user message
      const lastUserMessage = [...session.messages].reverse().find(m => m.role === "user");
      textToProcess = lastUserMessage?.content || "Please continue your previous response from where it left off.";
    } else {
      let displayContent = text;
      if (filesToSend.length > 0) {
        displayContent = (text.trim() ? text + "\n\n" : "") + filesToSend.map(f => `[+] **[File: ${f.name}]**`).join("\n");
      }

      const userMsg: ChatMessage = {
        id: `msg-${Date.now()}-user`,
        role: "user",
        content: displayContent,
        timestamp: new Date().toLocaleTimeString()
      };

      // Update session state with user message immediately
      setSession((prev) => ({
        ...prev,
        messages: [...prev.messages, userMsg]
      }));
    }

    // Intercept and parse slash commands
    if (textToProcess.startsWith("/")) {
      try {
        const slashRes = await parseAndExecuteSlashCommand(text, {
          clearChat,
          addSystemMessage,
          files: filesToSend
        });

        if (slashRes.isSlashCommand) {
          if (slashRes.message) {
            setFiles([]);
            const sysMsg: ChatMessage = {
              id: `system-${Date.now()}`,
              role: "assistant",
              content: slashRes.message,
              reasoning: slashRes.reasoning,
              modelId: "system",
              timestamp: new Date().toLocaleTimeString(),
              toolCalls: slashRes.toolResult ? [slashRes.toolResult] : undefined
            };
            setSession((prev) => ({
              ...prev,
              messages: [...prev.messages, sysMsg]
            }));
          }
          setIsSending(false);
          return;
        }
      } catch (err: any) {
        addSystemMessage(`[ERR] Error executing slash command: ${err.message}`);
        setIsSending(false);
        return;
      } finally {
        setIsSending(false);
      }
    }

    // Basic Intent & Capability Check
    if (textToProcess.toLowerCase().includes("search") || textToProcess.toLowerCase().includes("google") || textToProcess.toLowerCase().includes("web")) {
      const activeModels = session.activeModelIds.map(id => models.find(m => m.id === id)).filter(Boolean);
      const hasSearchTool = activeModels.some(m => m?.capabilities?.functionCalling);
      
      if (!hasSearchTool && !customProviders.some(p => p.isActive && p.enableWebServerTools)) {
        addSystemMessage("[i] **Tip:** Your prompt looks like it needs live web search. Enable the Web Search tool in the composer menu or turn on `ENABLE_WEB_SERVER_TOOLS` on your custom GPU provider.");
      }
    }

    // === Custom / Free GPU Provider Intercept (FCC Workflow + Cloud Fallback) ===
    const activeCustom =
      routingMode !== "open_cascade" && selectedModelId !== "cascade"
        ? customProviders.find(
            (p) =>
              p.isActive &&
              (!selectedModelId ||
                selectedModelId === "auto" ||
                selectedModelId === p.modelId ||
                p.modelIds?.includes(selectedModelId) ||
                p.fetchedModels?.includes(selectedModelId))
          )
        : undefined;
    
    if (activeCustom) {
      const customModelId =
        selectedModelId && selectedModelId !== "auto" && selectedModelId !== "hybrid"
          ? selectedModelId
          : activeCustom.modelId || activeCustom.modelIds?.[0] || activeCustom.fetchedModels?.[0] || "default";

      const apiHistory = session.messages.slice(-10).map(m => ({
        role: m.role,
        content: m.content
      }));

      const customReqStart = Date.now();
      try {
        const isLocalhost = activeCustom.baseUrl.includes('localhost') || activeCustom.baseUrl.includes('127.0.0.1');
        const apiFormat = activeCustom.apiFormat || "openai-compatible";
        let response;

        if (isLocalhost && apiFormat === "openai-compatible" && !activeCustom.enableToolCalling && !activeCustom.enableWebServerTools) {
          const targetUrl = activeCustom.baseUrl.endsWith("/chat/completions")
            ? activeCustom.baseUrl
            : activeCustom.baseUrl.replace(/\/+$/, "") + "/chat/completions";
          response = await fetch(targetUrl, {
            method: "POST",
            headers: { 
              "Content-Type": "application/json",
              ...(activeCustom.apiKey ? { "Authorization": `Bearer ${activeCustom.apiKey}` } : {})
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: customModelId,
              messages: [
                ...(systemInstruction ? [{ role: "system", content: systemInstruction }] : []),
                ...apiHistory,
                { role: "user", content: textToProcess }
              ],
              stream: false
            })
          });
        } else {
          // Proxy through server (CORS bypass + format translation + web server tools + tool-calling loop)
          response = await fetch("/api/chat/custom", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              baseUrl: activeCustom.baseUrl,
              apiKey: activeCustom.apiKey,
              modelId: customModelId,
              apiFormat,
              contextWindow: activeCustom.contextWindow || 32768,
              enableToolCalling: activeCustom.enableToolCalling ?? true,
              enableWebServerTools: activeCustom.enableWebServerTools ?? false,
              systemInstruction: customSystemInstruction || systemInstruction,
              messages: [...apiHistory, { role: "user", content: textToProcess }],
              stream: false
            })
          });
        }

        const responseText = await response.text();
        
        if (!response.ok) {
          let errMessage = `Request failed (${response.status})`;
          try {
             const errData = JSON.parse(responseText);
             errMessage = errData.error || errMessage;
          } catch(e) {
             console.error("Response is not JSON:", responseText);
             if (responseText.trim().startsWith("<")) {
               errMessage = `Received HTML response from server (${response.status}). Check your GPU tunnel URL.`;
             } else {
               errMessage = `Server error: ${response.statusText} (Response is not valid JSON)`;
             }
          }
          throw new Error(errMessage);
        }

        let data;
        try {
            data = JSON.parse(responseText);
        } catch(e) {
            console.error("JSON Parse Error. Content:", responseText);
            const snippet = responseText.trim().slice(0, 100);
            throw new Error(`Invalid JSON returned by custom server. Snippet: ${snippet}...`);
        }
        
        const assistantMsgId = `msg-${Date.now()}-custom`;
        const rawContent = data.choices?.[0]?.message?.content || "No response returned.";
        const parsed = parseThinkingTags(rawContent);
        const latencyMs = Date.now() - customReqStart;
        const estInTokens = data.usage?.prompt_tokens ?? Math.max(1, Math.ceil((textToProcess.length + (systemInstruction?.length || 0)) / 4));
        const estOutTokens = data.usage?.completion_tokens ?? Math.max(1, Math.ceil(rawContent.length / 4));

        setSession(prev => ({
          ...prev,
          messages: [...prev.messages, {
            id: assistantMsgId,
            role: "assistant",
            content: parsed.content || rawContent,
            reasoning: parsed.reasoning || data.choices?.[0]?.message?.reasoning_content || undefined,
            toolCalls: data.toolCalls?.length ? data.toolCalls : undefined,
            warning: data.warnings?.length ? data.warnings.join(" | ") : undefined,
            timestamp: new Date().toLocaleTimeString(),
            modelId: customModelId,
            routingReason: `Custom GPU (${apiFormat}): ${activeCustom.name}`,
            latencyMs,
            tokens: {
              input: estInTokens,
              output: estOutTokens,
              total: data.usage?.total_tokens ?? (estInTokens + estOutTokens)
            },
            cost: 0
          }]
        }));
        
        setIsSending(false);
        setFiles([]);
        return;
      } catch (err: any) {
        if (err.name === 'AbortError') return;

        // Cloud Fallback chain (e.g., OpenRouter / Groq / Gemini) when free/cloud GPU session times out
        const fallbacks = activeCustom.fallbackModels || [];
        const keysObj = getApiKeys();
        let fallbackSucceeded = false;

        for (const fbId of fallbacks) {
          const fbModelInfo = models.find(m => m.id === fbId);
          const inferredProvider =
            fbModelInfo?.provider ||
            (fbId.includes("/") ? "openrouter" : fbId.startsWith("gemini") ? "google" : fbId.startsWith("claude") ? "anthropic" : fbId.startsWith("deepseek") ? "deepseek" : fbId.includes("llama") || fbId.includes("mixtral") ? "groq" : "openai");
          const fbKey = keysObj[inferredProvider] || "";

          try {
            logger.warn(`[Fallback] GPU "${activeCustom.name}" failed (${err.message}). Failing over to ${fbId} (${inferredProvider}).`);
            const fbRes = await fetch("/api/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                messages: [...apiHistory, { role: "user", content: textToProcess }],
                modelId: fbId,
                providerId: inferredProvider,
                customApiKey: fbKey,
                routingMode: "manuel",
                aiMode,
                effortLevel,
                behaviorMode,
                webSearchEnabled: customSystemInstruction.includes("[WEB_SEARCH_REQUIRED]"),
                systemInstruction: systemInstruction,
                deepThinkEnabled
              })
            });

            if (fbRes.ok && !fbRes.headers.get("Content-Type")?.includes("text/event-stream")) {
              const fbData = await fbRes.json();
              const parsed = parseThinkingTags(fbData.content || "");
              setSession(prev => ({
                ...prev,
                messages: [...prev.messages, {
                  id: `msg-${Date.now()}-fallback`,
                  role: "assistant",
                  content: parsed.content || fbData.content,
                  reasoning: parsed.reasoning || fbData.reasoning,
                  timestamp: new Date().toLocaleTimeString(),
                  modelId: fbData.modelId || fbId,
                  fallbackTriggered: true,
                  warning: `GPU endpoint "${activeCustom.name}" timed out or errored (${err.message}). Failed over to cloud fallback "${fbId}".`,
                  routingReason: `Cloud Fallback: ${fbId}`
                }]
              }));
              fallbackSucceeded = true;
              break;
            }
          } catch (fbErr: any) {
            console.warn(`Fallback ${fbId} failed:`, fbErr.message);
          }
        }

        if (fallbackSucceeded) {
          setIsSending(false);
          setFiles([]);
          return;
        }

        setSession(prev => ({
          ...prev,
          messages: [...prev.messages, {
            id: `err-${Date.now()}`,
            role: "assistant",
            content: `[ERR] Custom provider (${activeCustom.name}) failed: ${err.message}`,
            timestamp: new Date().toLocaleTimeString(),
            error: err.message
          }]
        }));
        setIsSending(false);
        return;
      }
    }

    // Intercept and run as Multi-Agent Swarm
    if (aiMode === "swarm") {
      logger.info(`[Swarm] Starting task: "${textToProcess.substring(0, 50)}..."`, { goal: textToProcess });
      setFiles([]);
      const swarmMsgId = `msg-${Date.now()}-swarm`;
      const initialSwarmMsg: ChatMessage = {
        id: swarmMsgId,
        role: "assistant",
        content: "[SYS] **Starting Multi-Agent Swarm...**\nAssigning specialist agents and preparing parallel research & coding pipelines.",
        modelId: "swarm",
        timestamp: new Date().toLocaleTimeString(),
        agentTask: {
          id: `swarm-task-${Date.now()}`,
          goal: textToProcess,
          steps: [],
          status: "idle"
        }
      };

      setSession((prev) => ({
        ...prev,
        messages: [...prev.messages, initialSwarmMsg]
      }));

      try {
        await runSwarmTask(textToProcess, {
          onProgress: (progressTask) => {
            setSession((prevSession) => {
              const updatedMessages = prevSession.messages.map((msg) => {
                if (msg.id === swarmMsgId) {
                  const runningStep = progressTask.steps.find((s: any) => s.status === "running");
                  let content = `### [SYS] Swarm Team Active\n\n`;
                  if (progressTask.status === "running") {
                    content += `[*] **Status:** Agents running in parallel...\n`;
                    if (runningStep) {
                      content += `-> **Current Step:** *${runningStep.description}*\n`;
                    }
                  } else if (progressTask.status === "completed") {
                    logger.info("[Swarm] Task completed successfully.");
                    content += `[OK] **Status:** Swarm completed all tasks!\n\n`;
                    if (progressTask.result) {
                      content += progressTask.result.finalAnswer;
                    }
                  } else if (progressTask.status === "failed") {
                    logger.error("[Swarm] Task failed.");
                    content += `[ERR] **Status:** Swarm execution failed.\n`;
                  }

                  const mappedToolCalls = progressTask.steps
                    .filter((s: any) => s.status === "completed" || s.status === "failed")
                    .map((s: any) => ({
                      toolId: s.id,
                      toolName: s.toolId || s.id,
                      input: { status: s.status },
                      output: s.output || { description: s.description },
                      success: s.status === "completed",
                      latencyMs: 150
                    }));

                  return {
                    ...msg,
                    content,
                    agentTask: progressTask,
                    error: progressTask.status === "failed" ? "Swarm execution error" : undefined,
                    toolCalls: mappedToolCalls.length > 0 ? mappedToolCalls : undefined
                  };
                }
                return msg;
              });
              return {
                ...prevSession,
                messages: updatedMessages
              };
            });
          }
        });
      } catch (err: any) {
        let errMsg = err.message;
        if (errMsg && errMsg.includes('429')) {
          errMsg = "API rate limit reached. Please wait a moment and try again.";
        }
        setSession((prevSession) => {
          const updatedMessages = prevSession.messages.map((msg) => {
            if (msg.id === swarmMsgId) {
              return {
                ...msg,
                content: `[ERR] **Error during Swarm execution:** ${errMsg}`,
                error: errMsg
              };
            }
            return msg;
          });
          return {
            ...prevSession,
            messages: updatedMessages
          };
        });
      } finally {
        setIsSending(false);
      }
      return;
    }

    // Intercept and run as Planner Agent
    if (aiMode === "planner") {
      logger.info(`[Planner] Starting task planning: "${textToProcess.substring(0, 50)}..."`);
      const plannerMsgId = `msg-${Date.now()}-planner`;
      const initialPlannerMsg: ChatMessage = {
        id: plannerMsgId,
        role: "assistant",
        content: "[SYS] **Engaging Cognitive Planner...**\nAnalyzing task complexity and generating an execution roadmap.",
        modelId: "planner",
        timestamp: new Date().toLocaleTimeString()
      };

      setSession((prev) => ({
        ...prev,
        messages: [...prev.messages, initialPlannerMsg]
      }));

      try {
        const { generateProjectPlan } = await import("./core/agents/planner");
        const plan = await generateProjectPlan(textToProcess);
        
        const planMarkdown = `### Strategic Project Plan\n\n**Goal:** ${plan.goal}\n**Complexity Score:** ${plan.complexity}/10\n\n**Roadmap:**\n${plan.steps.map(s => `- [${s.status === 'completed' ? 'X' : ' '}] **${s.title}** (${s.estimatedEffort}): ${s.description}`).join("\n")}\n\n**Recommended AI Team:** ${plan.suggestedModels.join(", ")}`;

        setSession((prevSession) => {
          const updatedMessages = prevSession.messages.map((msg) => {
            if (msg.id === plannerMsgId) {
              return {
                ...msg,
                content: planMarkdown
              };
            }
            return msg;
          });
          return { ...prevSession, messages: updatedMessages };
        });
      } catch (err: any) {
        setSession((prevSession) => {
          const updatedMessages = prevSession.messages.map((msg) => {
            if (msg.id === plannerMsgId) {
              return { ...msg, content: `[ERR] Planning error: ${err.message}`, error: err.message };
            }
            return msg;
          });
          return { ...prevSession, messages: updatedMessages };
        });
      } finally {
        setIsSending(false);
      }
      return;
    }

    // Intercept and run as Research Agent
    if (aiMode === "research") {
      logger.info(`[Research] Starting deep research: "${textToProcess.substring(0, 50)}..."`);
      const researchMsgId = `msg-${Date.now()}-research`;
      const initialResearchMsg: ChatMessage = {
        id: researchMsgId,
        role: "assistant",
        content: "[SYS] **Starting Deep Research Layer...**\nPreparing multi-source web crawling and cognitive synthesis.",
        modelId: "research",
        timestamp: new Date().toLocaleTimeString()
      };

      setSession((prev) => ({
        ...prev,
        messages: [...prev.messages, initialResearchMsg]
      }));

      try {
        const { runDeepResearch } = await import("./core/agents/researchAgent");
        const result = await runDeepResearch(textToProcess);
        
        setSession((prevSession) => {
          const updatedMessages = prevSession.messages.map((msg) => {
            if (msg.id === researchMsgId) {
              return {
                ...msg,
                content: `### [OK] Deep Research Completed\n\n**Query:** ${result.query}\n\n**Findings:**\n${result.findings.join("\n")}\n\n**Summary:**\n${result.summary}\n\n**Sources:** ${result.sources.join(", ")}`
              };
            }
            return msg;
          });
          return { ...prevSession, messages: updatedMessages };
        });
      } catch (err: any) {
        setSession((prevSession) => {
          const updatedMessages = prevSession.messages.map((msg) => {
            if (msg.id === researchMsgId) {
              return { ...msg, content: `[ERR] Research error: ${err.message}`, error: err.message };
            }
            return msg;
          });
          return { ...prevSession, messages: updatedMessages };
        });
      } finally {
        setIsSending(false);
      }
      return;
    }

    // Intercept and run as Autonomous AI Agent
    if (aiMode === "agent") {
      logger.info(`[Agent] Starting autonomous agent: "${textToProcess.substring(0, 50)}..."`);
      setFiles([]);
      const agentMsgId = `msg-${Date.now()}-agent`;
      const initialAgentMsg: ChatMessage = {
        id: agentMsgId,
        role: "assistant",
        content: "[SYS] **Starting Autonomous Agent...**\nPreparing the optimal action plan for your objective.",
        modelId: "agent",
        timestamp: new Date().toLocaleTimeString(),
        agentTask: {
          id: `task-${Date.now()}`,
          goal: textToProcess,
          steps: [],
          status: "idle"
        }
      };

      setSession((prev) => ({
        ...prev,
        messages: [...prev.messages, initialAgentMsg]
      }));

      try {
        // Use selected model if available, otherwise fallback
        const activeModelId = session.activeModelIds[0] || "gpt-4o";
        const activeModelInfo = models.find((m) => m.id === activeModelId) || models[0];
        let customApiKey = "";
        try {
          const keysObj = getApiKeys();
          customApiKey = activeModelInfo ? (keysObj[activeModelInfo.provider] || "") : "";
        } catch (e) {
          console.error("Error reading credentials cache in agent:", e);
        }

        await runAgentTask(textToProcess, {
          files: filesToSend,
          modelId: activeModelId,
          providerId: activeModelInfo?.provider,
          customApiKey,
          onProgress: (progressTask) => {
            setSession((prevSession) => {
              const updatedMessages = prevSession.messages.map((msg) => {
                if (msg.id === agentMsgId) {
                  const runningStep = progressTask.steps.find((s) => s.status === "running");
                  let content = `### [SYS] Autonomous Agent Running\n\n`;
                  if (progressTask.status === "running") {
                    content += `[*] **Status:** Executing steps sequentially...\n`;
                    if (runningStep) {
                      content += `-> **Current Step:** *${runningStep.description}*\n`;
                    }
                  } else if (progressTask.status === "completed") {
                    content += `[OK] **Status:** All steps completed successfully!\n\n`;
                    if (progressTask.result) {
                      content += progressTask.result.finalAnswer;
                    }
                  } else if (progressTask.status === "failed") {
                    content += `[ERR] **Status:** Agent execution failed.\n`;
                  }

                  const mappedToolCalls = progressTask.steps
                    .filter((s) => s.status === "completed" || s.status === "failed")
                    .map((s) => ({
                      toolId: s.id,
                      toolName: s.toolId,
                      input: s.input,
                      output: s.output || null,
                      success: s.status === "completed",
                      latencyMs: 150
                    }));

                  return {
                    ...msg,
                    content,
                    agentTask: progressTask,
                    error: progressTask.status === "failed" ? "Agent execution error" : undefined,
                    toolCalls: mappedToolCalls.length > 0 ? mappedToolCalls : undefined
                  };
                }
                return msg;
              });
              return {
                ...prevSession,
                messages: updatedMessages
              };
            });
          }
        });
      } catch (err: any) {
        let errMsg = err.message;
        if (errMsg && errMsg.includes('429')) {
          errMsg = "API quota limit reached. Please wait a moment and try again.";
        }
        setSession((prevSession) => {
          const updatedMessages = prevSession.messages.map((msg) => {
            if (msg.id === agentMsgId) {
              return {
                ...msg,
                content: `[ERR] **Error during agent execution:** ${errMsg}`,
                error: errMsg
              };
            }
            return msg;
          });
          return {
            ...prevSession,
            messages: updatedMessages
          };
        });
      } finally {
        setIsSending(false);
      }
      return;
    }

    // Real Backend-Driven Tool Execution Orchestrator
    const apiHistory = session.messages.map(m => ({
      role: m.role,
      content: m.content
    }));

    const toolCallsExecuted: {
      toolId: string;
      toolName: string;
      input: any;
      output: any;
      success: boolean;
      latencyMs: number;
    }[] = [];

    let prependedContext = "";
    const textLower = text.toLowerCase();

    // Determine if web search should be provided as a tool (only if requested in system instruction)
    const isWebSearchAllowed = customSystemInstruction.includes("[WEB_SEARCH_REQUIRED]");
    const cleanedInstructions = customSystemInstruction.replace("[WEB_SEARCH_REQUIRED]", "");
    
    // Inject Cognitive Memory into system instruction
    const { memoryStore } = await import("./core/memory/memoryStore");
    const memoryContext = memoryStore.getContextString();
    const finalSystemInstruction = `${cleanedInstructions}${memoryContext}`;

    const startThinkTime = Date.now();
    try {
      let finalActiveModelId =
        selectedModelId && selectedModelId !== "auto" && selectedModelId !== "hybrid" && selectedModelId !== "cascade"
          ? selectedModelId
          : session.activeModelIds[0] || "gpt-4o";
      let routingReason = "";
      
      const keysObj = getApiKeys();
      const hasKeys = Object.entries(keysObj).filter(([_, v]) => !!v).map(([k, _]) => k);

      let queueEntries: CascadeQueueEntry[] = [];

      if (routingMode === "open_cascade") {
        queueEntries = buildCascadeQueue(models, {
          hasKeys,
          freeModelsQueue: openRoutingConfig.freeModelsQueue,
          paidModelsQueue: openRoutingConfig.paidModelsQueue,
          allowPaidFallback: freeOnly ? false : openRoutingConfig.allowPaidFallback,
          cooldownMap
        });

        if (queueEntries.length === 0) {
          setSession((prev) => ({
            ...prev,
            messages: [...prev.messages, {
              id: `system-${Date.now()}`,
              role: "assistant",
              content: "[WARN] **No active models in Open Cascade queue.** Configure an API key (e.g. OpenRouter / Groq / OpenAI) or reset model cooldowns under **Open Routing**.",
              modelId: "system",
              timestamp: new Date().toLocaleTimeString()
            }]
          }));
          setIsSending(false);
          return;
        }

        finalActiveModelId = queueEntries[0].modelId;
        routingReason = `Open Cascade (${queueEntries[0].tier.toUpperCase()}): ${queueEntries[0].displayName}`;
        handleSelectModel(finalActiveModelId);
      } else if (routingMode === "best_match") {
        logger.info(`[Routing] Finding best model for: "${text.substring(0, 30)}..."`);
        const routingResult = routeModel(text, models, { freeOnly, hasKeys });
        
        if (routingResult) {
          finalActiveModelId = routingResult.selectedModel.id;
          routingReason = routingResult.reason;
          logger.info(`[Routing] Selected model: ${finalActiveModelId} (${routingReason})`);
          
          const providerId = routingResult.selectedModel.provider;
          const isKeyMissing = !hasKeys.includes(providerId);
          
          if (isKeyMissing) {
            const fallbackWithKey = models.find(m => m.status !== "inactive" && hasKeys.includes(m.provider));
            if (fallbackWithKey) {
              finalActiveModelId = fallbackWithKey.id;
              routingReason = `Best match was ${routingResult.selectedModel.displayName}, but ${providerId.toUpperCase()} API key is missing, so auto-routed to ${fallbackWithKey.displayName}.`;
            } else {
              setSession((prev) => ({
                ...prev,
                messages: [...prev.messages, {
                  id: `system-${Date.now()}`,
                  role: "assistant",
                  content: `[WARN] **API Key Not Configured:** Best match for this task is **${routingResult.selectedModel.displayName}**, but no API key is entered for **${providerId.toUpperCase()}**.\n\nOpen **Providers** or **Open Routing** in the sidebar to enter an API key or plug in a **Custom / Free GPU Server**.`,
                  modelId: "system",
                  timestamp: new Date().toLocaleTimeString()
                }]
              }));
              setIsSending(false);
              return;
            }
          }

          if (openRoutingConfig.autoCascadeOnLimit) {
            queueEntries = buildCascadeQueue(models, {
              hasKeys,
              freeModelsQueue: openRoutingConfig.freeModelsQueue,
              paidModelsQueue: openRoutingConfig.paidModelsQueue,
              allowPaidFallback: freeOnly ? false : openRoutingConfig.allowPaidFallback,
              cooldownMap,
              preferredFirstModelId: finalActiveModelId
            });
          } else {
            queueEntries = [
              { modelId: finalActiveModelId, providerId: routingResult.selectedModel.provider, displayName: routingResult.selectedModel.displayName, tier: "free" },
              ...routingResult.fallbackModels.map(m => ({ modelId: m.id, providerId: m.provider, displayName: m.displayName, tier: "paid" as const }))
            ];
          }
        } else if (freeOnly) {
          setSession((prev) => ({
            ...prev,
            messages: [...prev.messages, {
              id: `system-${Date.now()}`,
              role: "assistant",
              content: "[ERR] **No suitable free model found for this task.** Turn off Free Only mode or configure another provider.",
              modelId: "system",
              timestamp: new Date().toLocaleTimeString()
            }]
          }));
          setIsSending(false);
          return;
        }
        
        handleSelectModel(finalActiveModelId);
      } else if (routingMode === "manuel") {
        if (openRoutingConfig.autoCascadeOnLimit) {
          queueEntries = buildCascadeQueue(models, {
            hasKeys,
            freeModelsQueue: openRoutingConfig.freeModelsQueue,
            paidModelsQueue: openRoutingConfig.paidModelsQueue,
            allowPaidFallback: freeOnly ? false : openRoutingConfig.allowPaidFallback,
            cooldownMap,
            preferredFirstModelId: finalActiveModelId
          });
        }
        if (queueEntries.length === 0) {
          const found = models.find(m => m.id === finalActiveModelId);
          queueEntries = [{
            modelId: finalActiveModelId,
            providerId: found?.provider || "openai",
            displayName: found?.displayName || finalActiveModelId,
            tier: "free"
          }];
        }
      }

      let success = false;
      let lastError = "";

      if (routingMode === "parallel") {
        // Side-by-side Parallel model comparison mode! Run requests to active models concurrently.
        let activeModelIds = session.activeModelIds.filter(id => id !== "system");

        if (activeModelIds.length < 2) {
          // Pick 2 distinct models automatically for side-by-side comparison
          const modelsWithKeys = models.filter(m => m.status !== "inactive" && hasKeys.includes(m.provider));
          const candidatePool = modelsWithKeys.length >= 2
            ? modelsWithKeys
            : models.filter(m =>
                ["gpt-4o-mini", "claude-3-5-haiku", "deepseek-v3", "gemini-2.5-flash", "gemini-2.0-flash-lite"].includes(m.id) &&
                m.status !== "inactive"
              );
          const fallbackPool = candidatePool.length >= 2 ? candidatePool : models;
          const merged = Array.from(new Set([...activeModelIds, ...fallbackPool.map(m => m.id)]));
          activeModelIds = merged.slice(0, 2);
          setSession(prev => ({ ...prev, activeModelIds }));
        }

        const comparisonGroupId = `cmp-${Date.now()}`;
        const userPayloadText = text.trim() || "Inspect and analyze attached files.";
        const placeholderEntries = activeModelIds.map((modelId, idx) => ({
          modelId,
          assistantMsgId: `msg-${Date.now()}-${idx}-${modelId.replace(/[^a-zA-Z0-9_-]/g, "_")}`
        }));

        // Render all comparison columns immediately side-by-side in streaming state
        setSession((prev) => ({
          ...prev,
          messages: [
            ...prev.messages,
            ...placeholderEntries.map(({ modelId, assistantMsgId }) => ({
              id: assistantMsgId,
              role: "assistant" as const,
              content: "",
              timestamp: new Date().toLocaleTimeString(),
              modelId,
              routingReason: "Parallel Comparison",
              comparisonGroupId,
              isStreaming: true
            }))
          ]
        }));
        setFiles([]);

        const parallelPromises = placeholderEntries.map(async ({ modelId, assistantMsgId }) => {
          const reqStart = Date.now();
          const matchedCustom = customProviders.find(
            (cp) =>
              cp.modelId === modelId ||
              cp.modelIds?.includes(modelId) ||
              cp.fetchedModels?.includes(modelId)
          );

          const activeModelInfo = models.find((m) => m.id === modelId);
          const providerId = activeModelInfo?.provider || "openai";
          const customApiKey = keysObj[providerId] || "";

          const estimateTokensAndCost = (outText: string) => {
            const inTokens = Math.max(1, Math.ceil((userPayloadText.length + (finalSystemInstruction?.length || 0)) / 4));
            const outTokens = Math.max(1, Math.ceil(outText.length / 4));
            const pricing = activeModelInfo?.pricing || { inputPer1M: 0, outputPer1M: 0 };
            const cost = (inTokens * pricing.inputPer1M + outTokens * pricing.outputPer1M) / 1000000;
            return {
              tokens: { input: inTokens, output: outTokens, total: inTokens + outTokens },
              cost
            };
          };

          try {
            // Support Custom GPU Server models directly inside side-by-side comparison
            if (matchedCustom && !activeModelInfo) {
              const apiFormat = matchedCustom.apiFormat || "openai-compatible";
              const response = await fetch("/api/chat/custom", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({
                  baseUrl: matchedCustom.baseUrl,
                  apiKey: matchedCustom.apiKey,
                  modelId,
                  apiFormat,
                  contextWindow: matchedCustom.contextWindow || 32768,
                  enableToolCalling: matchedCustom.enableToolCalling ?? true,
                  enableWebServerTools: matchedCustom.enableWebServerTools ?? false,
                  systemInstruction: finalSystemInstruction || "",
                  messages: [...apiHistory, { role: "user", content: userPayloadText }],
                  stream: false
                })
              });

              const responseText = await response.text();
              if (!response.ok) {
                let errMsg = `Custom GPU error (${response.status})`;
                try {
                  errMsg = JSON.parse(responseText).error || errMsg;
                } catch {}
                throw new Error(errMsg);
              }
              const data = JSON.parse(responseText);
              const rawContent = data.choices?.[0]?.message?.content || "No response returned.";
              const parsed = parseThinkingTags(rawContent);
              const latencyMs = Date.now() - reqStart;
              const inTokens = data.usage?.prompt_tokens ?? Math.max(1, Math.ceil((userPayloadText.length + (finalSystemInstruction?.length || 0)) / 4));
              const outTokens = data.usage?.completion_tokens ?? Math.max(1, Math.ceil(rawContent.length / 4));

              setSession((prev) => ({
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: parsed.content || rawContent,
                        reasoning: parsed.reasoning || data.choices?.[0]?.message?.reasoning_content || undefined,
                        toolCalls: data.toolCalls?.length ? data.toolCalls : undefined,
                        warning: data.warnings?.length ? data.warnings.join(" | ") : undefined,
                        latencyMs,
                        tokens: {
                          input: inTokens,
                          output: outTokens,
                          total: data.usage?.total_tokens ?? (inTokens + outTokens)
                        },
                        cost: 0,
                        isStreaming: false
                      }
                    : m
                )
              }));
              return;
            }

            const response = await fetch("/api/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                messages: [...apiHistory, { role: "user", content: userPayloadText }],
                modelId: modelId,
                providerId: providerId,
                customApiKey,
                routingMode,
                aiMode,
                effortLevel,
                behaviorMode,
                webSearchEnabled: isWebSearchAllowed,
                systemInstruction: finalSystemInstruction || "",
                deepThinkEnabled,
                attachedFiles: filesToSend.map(f => ({
                  name: f.name,
                  content: f.content
                }))
              })
            });

            if (!response.ok) {
              const contentType = response.headers.get("Content-Type");
              if (contentType && contentType.includes("application/json")) {
                const errData = await response.json();
                throw new Error(errData.error || `Request failed (${response.status})`);
              } else {
                const errText = await response.text();
                console.error("Non-JSON Error Response:", errText);
                throw new Error(`Server error (${response.status})`);
              }
            }

            if (response.headers.get("Content-Type")?.includes("text/event-stream")) {
              const reader = response.body?.getReader();
              const decoder = new TextDecoder();

              let fullContent = "";
              let currentThinking = "";
              let buffer = "";
              let streamErr: string | null = null;
              let receivedDone = false;

              if (reader) {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;

                  const chunk = decoder.decode(value, { stream: true });
                  buffer += chunk;
                  const lines = buffer.split("\n");
                  buffer = lines.pop() || "";

                  for (const line of lines) {
                    if (line.startsWith("data: ")) {
                      const dataStr = line.slice(6);
                      if (dataStr === "[DONE]") break;

                      try {
                        const data = JSON.parse(dataStr);

                        if (data.type === "content") {
                          fullContent += data.content;
                          const parsed = parseThinkingTags(fullContent);
                          setSession((prev) => ({
                            ...prev,
                            messages: prev.messages.map(m =>
                              m.id === assistantMsgId
                                ? {
                                    ...m,
                                    content: parsed.content,
                                    reasoning: currentThinking
                                      ? currentThinking + (parsed.reasoning ? "\n\n" + parsed.reasoning : "")
                                      : parsed.reasoning
                                  }
                                : m
                            )
                          }));
                        } else if (data.type === "reasoning") {
                          currentThinking += data.content;
                          const parsed = parseThinkingTags(fullContent);
                          setSession((prev) => ({
                            ...prev,
                            messages: prev.messages.map(m =>
                              m.id === assistantMsgId
                                ? {
                                    ...m,
                                    reasoning: currentThinking + (parsed.reasoning ? "\n\n" + parsed.reasoning : "")
                                  }
                                : m
                            )
                          }));
                        } else if (data.type === "notification") {
                          systemEvents.emit("system", data.message);
                        } else if (data.type === "tool_start") {
                          const { tool } = data;
                          logger.info(`[Tool] Tool started: ${tool.toolName}`, tool.input);
                          setSession((prev) => ({
                            ...prev,
                            messages: prev.messages.map(m =>
                              m.id === assistantMsgId ? {
                                ...m,
                                toolCalls: [...(m.toolCalls || []), tool]
                              } : m
                            )
                          }));
                        } else if (data.type === "tool_end") {
                          const { tool } = data;
                          logger.info(`[Tool] Tool finished: ${tool.toolName}`, { success: tool.success });
                          setSession((prev) => ({
                            ...prev,
                            messages: prev.messages.map(m =>
                              m.id === assistantMsgId ? {
                                ...m,
                                toolCalls: (m.toolCalls || []).map(tc => tc.toolId === tool.toolId ? tool : tc)
                              } : m
                            )
                          }));
                        } else if (data.type === "done") {
                          receivedDone = true;
                          const metadata = data.metadata || {};
                          const finalRaw = metadata.content || fullContent;
                          const parsed = parseThinkingTags(finalRaw);
                          const fallbackEst = estimateTokensAndCost(finalRaw);
                          const finalLatency = metadata.latencyMs ?? (Date.now() - reqStart);
                          const finalTokens = metadata.tokens || fallbackEst.tokens;
                          const finalCost = typeof metadata.cost === "number" ? metadata.cost : fallbackEst.cost;

                          setSession((prev) => ({
                            ...prev,
                            currentSpend: prev.currentSpend + finalCost,
                            messages: prev.messages.map(m =>
                              m.id === assistantMsgId ? {
                                ...m,
                                ...metadata,
                                id: assistantMsgId,
                                comparisonGroupId,
                                routingReason: "Parallel Comparison",
                                content: parsed.content,
                                reasoning: currentThinking
                                  ? currentThinking + (parsed.reasoning ? "\n\n" + parsed.reasoning : "")
                                  : parsed.reasoning,
                                latencyMs: finalLatency,
                                tokens: finalTokens,
                                cost: finalCost,
                                isStreaming: false
                              } : m
                            )
                          }));
                        } else if (data.type === "error") {
                          streamErr = data.message || "Upstream stream error.";
                          break;
                        }
                      } catch (e) {}
                    }
                  }
                  if (streamErr) break;
                }
              }

              if (streamErr) {
                throw new Error(streamErr);
              }

              if (!receivedDone) {
                const parsed = parseThinkingTags(fullContent);
                const fallbackEst = estimateTokensAndCost(fullContent);
                setSession((prev) => ({
                  ...prev,
                  currentSpend: prev.currentSpend + fallbackEst.cost,
                  messages: prev.messages.map(m =>
                    m.id === assistantMsgId ? {
                      ...m,
                      content: parsed.content || fullContent,
                      reasoning: currentThinking || parsed.reasoning || undefined,
                      latencyMs: m.latencyMs ?? (Date.now() - reqStart),
                      tokens: m.tokens || fallbackEst.tokens,
                      cost: typeof m.cost === "number" ? m.cost : fallbackEst.cost,
                      isStreaming: false
                    } : m
                  )
                }));
              }
            } else {
              const respText = await response.text();
              const chatData = JSON.parse(respText);
              const rawContent = chatData.content || "Error: Failed to generate response.";
              const parsed = parseThinkingTags(rawContent);
              const fallbackEst = estimateTokensAndCost(rawContent);
              const finalLatency = chatData.latencyMs ?? (Date.now() - reqStart);
              const finalTokens = chatData.tokens || fallbackEst.tokens;
              const finalCost = typeof chatData.cost === "number" ? chatData.cost : fallbackEst.cost;

              setSession((prev) => ({
                ...prev,
                currentSpend: prev.currentSpend + finalCost,
                messages: prev.messages.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: parsed.content || rawContent,
                        reasoning: chatData.reasoning || parsed.reasoning || "",
                        appliedParams: chatData.appliedParams,
                        latencyMs: finalLatency,
                        tokens: finalTokens,
                        cost: finalCost,
                        isStreaming: false
                      }
                    : m
                )
              }));
            }
          } catch (modelErr: any) {
            if (modelErr?.name === "AbortError") {
              setSession((prev) => ({
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === assistantMsgId ? { ...m, isStreaming: false, error: "Request stopped by user." } : m
                )
              }));
              return;
            }
            console.error(`Parallel model execution failed for ${modelId}:`, modelErr);
            setSession((prev) => ({
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: `[ERR] Parallel Comparison Error: ${modelErr.message}`,
                      error: modelErr.message,
                      latencyMs: Date.now() - reqStart,
                      isStreaming: false
                    }
                  : m
              )
            }));
          }
        });

        await Promise.all(parallelPromises);
        success = true;
      } else {
        // Sequential / Open-Cascade flow (Free #1 -> Free #2 -> ... -> Paid Fallback)
        const failedModels: Array<{ modelId: string; tier: string; reason: string }> = [];
        const useFastFailover = routingMode === "open_cascade" || openRoutingConfig.autoCascadeOnLimit;

        for (let queueIndex = 0; queueIndex < queueEntries.length; queueIndex++) {
          const entry = queueEntries[queueIndex];
          const currentModelId = entry.modelId;
          const providerId = entry.providerId;
          const customApiKey = keysObj[providerId] || "";
          const tierLabel = entry.tier === "free" ? "FREE" : "PAID";

          const openRouterFallbacks =
            providerId === "openrouter" && openRoutingConfig.useOpenRouterNativeFallback
              ? queueEntries
                  .slice(queueIndex + 1)
                  .filter((q) => q.providerId === "openrouter")
                  .slice(0, 2)
                  .map((q) => q.modelId)
              : [];

          const isFailoverAttempt = failedModels.length > 0;
          const failoverBanner = isFailoverAttempt
            ? `Switched automatically after ${failedModels.map((f) => `${f.modelId} (${f.reason})`).join(" → ")} hit limit/error. Now running on ${tierLabel} model ${currentModelId}.`
            : undefined;

          try {
            const response = await fetch("/api/chat", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                messages: [...apiHistory, { role: "user", content: text.trim() || "Inspect and analyze attached files." }],
                modelId: currentModelId,
                providerId: providerId,
                customApiKey,
                routingMode,
                aiMode,
                effortLevel,
                behaviorMode,
                webSearchEnabled: isWebSearchAllowed,
                systemInstruction: finalSystemInstruction || "",
                deepThinkEnabled,
                fallbackModels: openRouterFallbacks,
                fastFailover: useFastFailover,
                attachedFiles: filesToSend.map(f => ({
                  name: f.name,
                  content: f.content
                }))
              })
            });

            if (response.ok && response.headers.get("Content-Type")?.includes("text/event-stream")) {
              setFiles([]);
              const reader = response.body?.getReader();
              const decoder = new TextDecoder();
              const assistantMsgId = `msg-${Date.now()}-assistant`;

              // Add initial empty message
              setSession((prev) => ({
                ...prev,
                messages: [...prev.messages, {
                  id: assistantMsgId,
                  role: "assistant",
                  content: "",
                  timestamp: new Date().toLocaleTimeString(),
                  modelId: currentModelId,
                  fallbackTriggered: isFailoverAttempt,
                  warning: failoverBanner,
                  routingReason: isFailoverAttempt
                    ? `${tierLabel} Failover (${currentModelId})`
                    : routingReason || `${tierLabel} (${currentModelId})`
                }]
              }));

              let fullContent = "";
              let currentThinking = "";
              let toolCalls: any[] = [];
              let buffer = "";
              let streamError: string | null = null;

              if (reader) {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  
                  const chunk = decoder.decode(value, { stream: true });
                  buffer += chunk;
                  const lines = buffer.split("\n");
                  buffer = lines.pop() || "";
                  
                  for (const line of lines) {
                    if (line.startsWith("data: ")) {
                      const dataStr = line.slice(6);
                      if (dataStr === "[DONE]") break;
                      
                      let data: any;
                      try {
                        data = JSON.parse(dataStr);
                      } catch (e) {
                        console.error("Error parsing stream chunk:", e, line);
                        continue;
                      }

                      if (data.type === "content") {
                        fullContent += data.content;
                        const parsed = parseThinkingTags(fullContent);
                        setSession((prev) => ({
                          ...prev,
                          messages: prev.messages.map(m => 
                            m.id === assistantMsgId ? { 
                              ...m, 
                              content: parsed.content,
                              reasoning: currentThinking ? (currentThinking + (parsed.reasoning ? "\n\n" + parsed.reasoning : "")) : parsed.reasoning
                            } : m
                          )
                        }));
                      } else if (data.type === "reasoning") {
                        currentThinking += data.content;
                        const parsed = parseThinkingTags(fullContent);
                        setSession((prev) => ({
                          ...prev,
                          messages: prev.messages.map(m => 
                            m.id === assistantMsgId ? { 
                              ...m, 
                              reasoning: currentThinking + (parsed.reasoning ? "\n\n" + parsed.reasoning : "")
                            } : m
                          )
                        }));
                      } else if (data.type === "tool_start") {
                        toolCalls.push(data.tool);
                        setSession((prev) => ({
                          ...prev,
                          messages: prev.messages.map(m => 
                            m.id === assistantMsgId ? { ...m, toolCalls: [...toolCalls] } : m
                          )
                        }));
                      } else if (data.type === "tool_end") {
                        const idx = toolCalls.findIndex(t => t.toolId === data.tool.toolId);
                        if (idx !== -1) toolCalls[idx] = data.tool;
                        setSession((prev) => ({
                          ...prev,
                          messages: prev.messages.map(m => 
                            m.id === assistantMsgId ? { ...m, toolCalls: [...toolCalls] } : m
                          )
                        }));
                      } else if (data.type === "done") {
                        const metadata = data.metadata;
                        const finalContentToParse = metadata?.content || fullContent;
                        const parsed = parseThinkingTags(finalContentToParse);
                        setSession((prev) => ({
                          ...prev,
                          messages: prev.messages.map(m => 
                            m.id === assistantMsgId ? { 
                              ...m, 
                              ...metadata,
                              content: parsed.content,
                              reasoning: currentThinking ? (currentThinking + (parsed.reasoning ? "\n\n" + parsed.reasoning : "")) : parsed.reasoning
                            } : m
                          )
                        }));

                        // Background Memory Extraction
                        const keysObjMem = getApiKeys();
                        const apiKey = keysObjMem["openai"] || keysObjMem["anthropic"] || keysObjMem["google"] || "";
                        fetch("/api/memory/extract", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ messages: [...apiHistory, { role: "user", content: text }, { role: "assistant", content: finalContentToParse }], apiKey })
                        }).catch(e => console.error("Memory extract error:", e));
                      } else if (data.type === "error") {
                        streamError = data.message || "Upstream provider stream failed.";
                        break;
                      }
                    }
                  }

                  if (streamError) break;
                }
              }

              if (streamError) {
                if (!fullContent.trim()) {
                  setSession((prev) => ({
                    ...prev,
                    messages: prev.messages.filter((m) => m.id !== assistantMsgId)
                  }));
                }
                throw new Error(streamError);
              }

              success = true;
              break;
            } else {
              const textOutput = await response.text();
              
              if (response.ok) {
                let chatData;
                try {
                  chatData = JSON.parse(textOutput);
                } catch(e) {
                  if (textOutput.trim().startsWith("<")) {
                    throw new Error("Received HTML response from server (invalid API endpoint URL).");
                  }
                  throw new Error("Invalid JSON response returned by server.");
                }
                
                const rawContent = chatData.content || "Sorry, no response was generated.";
                let finalReasoning = chatData.reasoning || "";
                
                const parsed = parseThinkingTags(rawContent);
                const finalContent = parsed.content;
                if (parsed.reasoning) {
                  finalReasoning = finalReasoning ? finalReasoning + "\n\n" + parsed.reasoning : parsed.reasoning;
                }
                
                const assistantMsg: ChatMessage = {
                  id: `msg-${Date.now()}-assistant`,
                  role: "assistant",
                  content: finalContent,
                  reasoning: finalReasoning,
                  toolCalls: chatData.toolCalls?.length > 0 ? chatData.toolCalls : undefined,
                  appliedParams: chatData.appliedParams,
                  timestamp: new Date().toLocaleTimeString(),
                  modelId: chatData.modelId || currentModelId,
                  fallbackTriggered: isFailoverAttempt,
                  warning: failoverBanner,
                  routingReason: isFailoverAttempt
                    ? `${tierLabel} Failover (${chatData.modelId || currentModelId})`
                    : routingReason || `${tierLabel} (${chatData.modelId || currentModelId})`,
                  latencyMs: chatData.latencyMs,
                  tokens: chatData.tokens,
                  cost: chatData.cost
                };

                setSession((prev) => ({
                  ...prev,
                  messages: [...prev.messages, assistantMsg]
                }));

                const keysObjMem = getApiKeys();
                const apiKey = keysObjMem["openai"] || keysObjMem["anthropic"] || keysObjMem["google"] || "";
                fetch("/api/memory/extract", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ messages: [...apiHistory, { role: "user", content: text }, { role: "assistant", content: finalContent }], apiKey })
                }).catch(e => console.error("Memory extract error:", e));

                success = true;
                break;
              } else {
                let errData: any = {};
                try {
                  errData = JSON.parse(textOutput);
                } catch (e) {
                  errData = { error: `Server Error (${response.status}): ${textOutput.slice(0, 100)}...` };
                }
                throw new Error(errData.error || `Server returned status ${response.status}.`);
              }
            }
          } catch (e: any) {
            if (e?.name === "AbortError") throw e;
            lastError = e?.message || "Model request failed";
            failedModels.push({ modelId: currentModelId, tier: tierLabel, reason: lastError.slice(0, 80) });
            if (/429|402|rate.?limit|quota|credit|exhausted|limit|timeout|unavailable|502|503|overloaded/i.test(lastError)) {
              setCooldownMap((prev) => ({ ...prev, [currentModelId]: Date.now() + 5 * 60 * 1000 }));
            }
            logger.warn(`[Cascade] Model ${currentModelId} (${tierLabel}) failed: ${lastError}. Trying next in queue...`);
          }
        }
      }

      if (!success) {
        throw new Error(lastError || "All models in the routing queue failed.");
      }

    } catch (err: any) {
      if (err.name === 'AbortError') {
        console.log('Request aborted');
        return;
      }
      console.error("Chat API call failed:", err);
      let errMsg = err.message;
      if (errMsg && errMsg.includes('429')) {
        errMsg = "API rate limit exceeded. Please wait a moment and try again.";
      }
      
      const errorMsg: ChatMessage = {
        id: `msg-${Date.now()}-error`,
        role: "assistant",
        content: `[ERR] **Execution Error:** ${errMsg}`,
        timestamp: new Date().toLocaleTimeString(),
        modelId: "system",
        error: errMsg,
        toolCalls: toolCallsExecuted.length > 0 ? toolCallsExecuted : undefined
      };
      setSession((prev) => ({
        ...prev,
        messages: [...prev.messages, errorMsg]
      }));
    } finally {
      setIsSending(false);
      abortControllerRef.current = null;
      
      // Auto-extract memories after exchange
      if (session.messages.length > 0) {
        setTimeout(() => {
          extractMemories(session.messages).catch(console.error);
        }, 1000);
      }
    }
  };

  // Process file upload
  const handleUploadFile = async (name: string, size: number, content: string) => {
    try {
      const res = await fetch("/api/files/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: name, fileSize: size, fileContent: content })
      });
      if (res.ok) {
        const data: FileMetadata = await res.json();
        setFiles((prev) => [...prev, data]);
      } else {
        throw new Error("Could not register file chunk with parse server.");
      }
    } catch (err: any) {
      console.error(err);
      setSession((prev) => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: `system-file-error-${Date.now()}`,
            role: "system",
            content: `[ERR] Failed to upload ${name}: ${err.message || err}`,
            timestamp: new Date().toLocaleTimeString()
          }
        ]
      }));
    }
  };

  const handleRemoveFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
  };

  // Query file contents contextually
  const handleQueryFileContent = async (query: string, fileContents: string) => {
    // We send a request to /api/chat using active model to synthesize the query answer
    const searchPrompt = `
      Here is the contents of our indexed codebase file:
      -----------------------------------------
      ${fileContents}
      -----------------------------------------
      
      User wants to know: "${query}".
      Please respond as a Senior Developer giving a crisp, direct, highly factual answer based ONLY on the source file above. If relevant, include exact snippets.
    `;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelId: "meta/llama-3.1-405b-instruct",
          providerId: "nvidia",
          messages: [{ role: "user", content: searchPrompt }],
          systemInstruction: "You are a highly precise file query indexing compiler."
        })
      });

      if (res.ok) {
        const data = await res.json();
        return data.content;
      } else {
        throw new Error("Failed to compile query result on backend.");
      }
    } catch (err: any) {
      return `Error summarizing file: ${err.message}`;
    }
  };

  // Strategic Deep Research handler (B.4)
  const handleDeepResearch = async (topic: string) => {
    try {
      const res = await fetch("/api/research/deep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic })
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  };

  // Image Generation handler (G.1)
  const handleGenerateImage = async (prompt: string) => {
    try {
      const keysObj = getApiKeys();
      const apiKey = keysObj["openai"] || keysObj["anthropic"] || keysObj["google"] || "";
      const res = await fetch("/api/media/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, apiKey })
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  };

  // Text-to-Speech handler (G.2 / Speech-to-Speech)
  const handleSynthesizeSpeech = async (text: string, lang: string = "en-US") => {
    try {
      const keysObj = getApiKeys();
      const apiKey = keysObj["openai"] || keysObj["anthropic"] || keysObj["google"] || "";
      const res = await fetch("/api/media/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, apiKey })
      });
      const data = await res.json();
      if (data && data.success) {
        return data;
      } else {
        throw new Error((data && data.error) || "Server speech synthesis failed.");
      }
    } catch (err: any) {
      console.warn("[TTS Fallback] Starting local browser speech synthesis:", err.message);
      
      // Native Web Speech API fallback
      if (typeof window !== "undefined" && window.speechSynthesis) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = lang;
          
          const voices = window.speechSynthesis.getVoices();
          const langPrefix = lang.split("-")[0];
          const preferredVoice = voices.find(v => v.lang.toLowerCase().includes(langPrefix.toLowerCase()));
          if (preferredVoice) {
            utterance.voice = preferredVoice;
          }
          
          window.speechSynthesis.speak(utterance);
          const mockWave = Array.from({ length: 40 }, () => Math.round(15 + Math.random() * 80));
          return { 
            success: true, 
            url: "local-speech-synthesis", 
            waveData: mockWave,
            note: "Using local browser Web Speech synthesizer."
          };
        } catch (synthErr: any) {
          return { success: false, error: `Local speech synthesis also failed: ${synthErr.message}` };
        }
      }
      return { success: false, error: err.message };
    }
  };

  return (
    <div className="w-screen h-screen bg-[#09090d] text-gray-200 flex flex-col overflow-hidden font-sans select-none" id="app-root-container">
      {/* Top Application Bar */}
      <div className="h-14 border-b border-[#1f1f26] px-4 md:px-5 flex items-center justify-between bg-[#0c0c10]/40 shrink-0" id="app-navbar">
        <div className="flex items-center gap-2 md:gap-4 overflow-x-auto no-scrollbar max-w-[85%] sm:max-w-none">
          {/* Mobile Sidebar Toggle Button */}
          <button 
            onClick={() => setIsSidebarOpen(true)} 
            className="lg:hidden p-2 bg-[#16161f] rounded-xl border border-[#1f1f26] text-gray-400 hover:text-white transition-colors"
            title="Open Provider & Workspace Menu"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>

        {/* Right Info and Drawer trigger */}
        <div className="flex items-center gap-4">
          <button
            onClick={() => setHasSeenIntro(false)}
            className="hidden md:flex items-center gap-1.5 text-[10px] uppercase text-gray-400 hover:text-rose-400 font-mono tracking-wider font-semibold transition-colors"
            title="Show System Guide"
          >
            [ GUIDE ]
          </button>

          {/* Mount point for Model Selector Dropdown from ChatHub */}
          <div id="topbar-settings-anchor" className="relative shrink-0 z-50"></div>
        </div>
      </div>

      {/* Main Workspace Frame */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Control Column */}
        <Sidebar
          activePanel={activePanel}
          setActivePanel={(panel) => setActivePanel(panel as Panel)}
          providers={providers}
          models={models}
          activeModelIds={session.activeModelIds}
          onToggleModel={handleToggleModel}
          onUpdateApiKey={handleUpdateApiKey}
          onValidateKey={handleValidateKey}
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          sessions={sessions}
          activeSessionId={session.id}
          onNewChat={handleNewChat}
          onSwitchSession={handleSwitchSession}
          onDeleteSession={handleDeleteSession}
          onOpenCustomSettings={() => setIsCustomSettingsOpen(true)}
          onOpenLogs={() => setIsLogsOpen(true)}
        />

        {/* Core Screen Router */}
        <div className="flex-1 h-full flex flex-col overflow-hidden bg-[#111114]">
          {activePanel === "providers" ? (
            <ProviderSettings
              providers={providers}
              models={models}
              activeModelIds={session.activeModelIds}
              onToggleModel={handleToggleModel}
              onUpdateApiKey={handleUpdateApiKey}
              onValidateKey={handleValidateKey}
              freeOnly={freeOnly}
              setFreeOnly={setFreeOnly}
              customProviders={customProviders}
              onUpdateCustomProviders={setCustomProviders}
              onOpenCustomSettings={() => setIsCustomSettingsOpen(true)}
              onApplyModelConfig={(modelId: string) => {
                handleSelectModel(modelId);
                setActivePanel("chat");
              }}
              systemPrompts={systemPrompts}
              sessions={sessions}
              activeSession={session}
              currentSystemInstruction={session.systemInstruction ?? systemInstruction}
              onApplySystemPrompt={handleApplySystemPrompt}
              onSaveSystemPrompt={handleSaveSystemPrompt}
              onDeleteSystemPrompt={handleDeleteSystemPrompt}
              onSwitchSession={handleSwitchSession}
              onOpenChat={() => setActivePanel("chat")}
            />
          ) : (
            <MainContent
              activePanel={activePanel}
              session={session}
              models={models}
              providers={providers}
              isSending={isSending}
              routingMode={routingMode}
              onChangeRoutingMode={setRoutingMode}
              systemInstruction={session.systemInstruction ?? systemInstruction}
              onUpdateSystemInstruction={(val) => handleUpdateSessionSystemInstruction(val)}
              systemPrompts={systemPrompts}
              activeSystemPromptId={session.systemPromptId}
              onApplySystemPrompt={(prompt) => handleApplySystemPrompt(prompt, session.id)}
              onSaveSystemPrompt={(draft) => handleSaveSystemPrompt(draft, session.id)}
              onOpenPromptLibrary={() => setActivePanel("providers")}
              files={files}
              onUploadFile={handleUploadFile}
              onRemoveFile={handleRemoveFile}
              onQueryFileContent={handleQueryFileContent}
              onDeepResearch={handleDeepResearch}
              onGenerateImage={handleGenerateImage}
              onSynthesizeSpeech={handleSynthesizeSpeech}
              onSendMessage={handleSendMessage}
              onAbort={handleAbortRequest}
              onSelectModel={handleSelectModel}
              onSetComparisonModels={handleSetComparisonModels}
              onNewChat={handleNewChat}
              onClearHistory={clearChat}
              onToggleHistory={() => setIsRightRailOpen(true)}
              onToggleDiagnostics={() => setShowDiagnostics(!showDiagnostics)}
              freeOnly={freeOnly}
              customProviders={customProviders}
              onActivateCustomProvider={(id) => {
                const updated = customProviders.map(p => ({ ...p, isActive: p.id === id }));
                setCustomProviders(updated);
              }}
              onOpenCustomSettings={() => setIsCustomSettingsOpen(true)}
              openRoutingConfig={openRoutingConfig}
              onUpdateOpenRoutingConfig={setOpenRoutingConfig}
              cooldownMap={cooldownMap}
              onClearCooldowns={() => setCooldownMap({})}
              onUpdateApiKey={handleUpdateApiKey}
              onValidateKey={handleValidateKey}
              openRouterApiKey={getApiKeys()["openrouter"] || ""}
              onOpenRoutingHub={() => setActivePanel("routing")}
              onSelectModelAndChat={(modelId) => {
                handleSelectModel(modelId);
                setRoutingMode("manuel");
                setActivePanel("chat");
              }}
              onActivateCascadeAndChat={() => {
                setRoutingMode("open_cascade");
                setActivePanel("chat");
              }}
              onAskAiWithPrompt={(prompt) => {
                setActivePanel("chat");
                handleSendMessage(prompt, routingMode, session.systemInstruction ?? systemInstruction, "balanced");
              }}
              onIntegrateCustomProvider={(newProvider) => {
                setCustomProviders((prev) => {
                  const deactivated = prev.map((p) => ({ ...p, isActive: false }));
                  const existingIdx = deactivated.findIndex((p) => p.id === newProvider.id);
                  if (existingIdx >= 0) {
                    const updated = [...deactivated];
                    updated[existingIdx] = { ...newProvider, isActive: true };
                    return updated;
                  }
                  return [newProvider, ...deactivated];
                });
              }}
              onOpenChat={() => setActivePanel("chat")}
            />
          )}
        </div>

        {/* Right Telemetry Column */}
        <RightRail
          session={session}
          sessions={sessions}
          models={models}
          totalTokensUsed={totalTokensUsed}
          isOpen={isRightRailOpen}
          onClose={() => setIsRightRailOpen(false)}
          onSwitchSession={handleSwitchSession}
          onDeleteSession={handleDeleteSession}
        />

        {activePanel === "chat" && showDiagnostics && (
          <div className="w-80 h-full shrink-0 hidden lg:block border-l border-zinc-900/40">
            <DiagnosticPanel />
          </div>
        )}
      </div>

      {/* Onboarding Modal */}
      {!hasSeenIntro && (
        <div className="fixed inset-0 bg-[#060608]/90 backdrop-blur-sm z-[9999] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#111116] border border-[#2b2b36]  max-w-lg w-full p-6 sm:p-8 relative animate-fade-in text-gray-200">
            <div className="absolute top-4 right-4">
              <button
                onClick={() => setHasSeenIntro(true)}
                className="text-gray-600 hover:text-gray-300 transition text-[10px] uppercase tracking-widest font-mono"
              >
                [ CLOSE ]
              </button>
            </div>
            
            <div className="space-y-8">
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-gray-100 tracking-widest uppercase">System Guide</h2>
                <p className="text-xs text-gray-500 font-mono">Developer-Grade Multi-Model & GPU Orchestration Console</p>
              </div>

              <div className="space-y-6 pt-2">
                <div className="space-y-2">
                  <h3 className="text-gray-300 font-mono text-xs uppercase tracking-wide">01. Smart Cognitive Routing</h3>
                  <p className="text-xs text-gray-500 leading-relaxed font-sans">
                    You don't need to pick a model manually. Alo AI analyzes your prompt complexity and domain to select the best cloud or custom GPU model automatically.
                  </p>
                </div>

                <div className="space-y-2">
                  <h3 className="text-gray-300 font-mono text-xs uppercase tracking-wide">02. Plug Any Free or Cloud GPU</h3>
                  <p className="text-xs text-gray-500 leading-relaxed font-sans">
                    Connect RunPod, Colab, vLLM, or Ollama tunnels under Providers → Custom Providers, enable ≥32K context + proxy web tools, and configure cloud fallback models.
                  </p>
                </div>
              </div>

              <div className="pt-4 flex flex-col gap-4">
                <button
                  onClick={() => setHasSeenIntro(true)}
                  className="w-full h-10 bg-gray-100 hover:bg-white text-[#111116] font-semibold text-xs tracking-widest uppercase transition-colors"
                >
                  Launch System
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Initial Welcome Onboarding Modal */}
      {showOnboarding && (
        <div className="fixed inset-0 bg-[#060608]/95 backdrop-blur-sm z-[10001] flex items-center justify-center p-4 overflow-y-auto" id="welcome-onboarding-modal">
          <div className="bg-[#111116] border border-[#2b2b36]  max-w-md w-full p-6 sm:p-8 relative animate-fade-in text-gray-200 font-sans">
            <div className="space-y-8">
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-gray-100 tracking-widest uppercase">ALO AI</h2>
                <p className="text-xs text-gray-500 font-mono">Multi-Agent & Open-Source GPU OS</p>
              </div>

              <div className="space-y-6 py-4 border-y border-[#262630]/60">
                <div className="space-y-1">
                  <h3 className="text-gray-300 font-mono text-xs uppercase tracking-wide">Auto Routing Mode</h3>
                  <p className="text-xs text-gray-500 leading-relaxed font-sans">
                    Automatically chooses the best cloud or open-source model for each prompt.
                  </p>
                </div>
                <div className="space-y-1">
                  <h3 className="text-gray-300 font-mono text-xs uppercase tracking-wide">Custom GPU & HuggingFace</h3>
                  <p className="text-xs text-gray-500 leading-relaxed font-sans">
                    Plug in vLLM, Ollama, or RunPod GPU endpoints with auto-discovery and cloud fallbacks.
                  </p>
                </div>
                <div className="space-y-1">
                  <h3 className="text-gray-300 font-mono text-xs uppercase tracking-wide">Autonomous Agent Teams</h3>
                  <p className="text-xs text-gray-500 leading-relaxed font-sans">
                    Run multi-agent Swarm, Deep Research, and IDE workflows with sandbox tools.
                  </p>
                </div>
              </div>

              <div className="pt-2">
                <button
                  id="onboarding-start-btn"
                  onClick={() => setShowOnboarding(false)}
                  className="w-full h-10 bg-gray-100 hover:bg-white text-[#111116] font-semibold text-xs tracking-widest uppercase transition-colors flex items-center justify-center"
                >
                  Confirm & Start
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Command Bar Overlay */}
      <CommandBar
        isOpen={isCommandBarOpen}
        onClose={() => setIsCommandBarOpen(false)}
        context={commandBarContext}
      />

      <CustomModelSettings 
        isOpen={isCustomSettingsOpen}
        onClose={() => setIsCustomSettingsOpen(false)}
        providers={customProviders}
        onSave={setCustomProviders}
        availableModels={models}
      />

      <SystemLogPanel 
        isOpen={isLogsOpen}
        onClose={() => setIsLogsOpen(false)}
      />
    </div>
  );
}

/**
 * Entry point. The console is useless without a session (every /api route is
 * closed), so the gate runs first and only then mounts the console.
 */
export default function App() {
  return (
    <AdminLoginGate>
      <ConsoleApp />
    </AdminLoginGate>
  );
}
