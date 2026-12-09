import React, { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Send,
  Sparkles,
  Layers,
  Zap,
  Info,
  Check,
  Copy,
  Clock,
  Coins,
  Brain,
  ChevronDown,
  ChevronUp,
  Settings,
  Settings2,
  HelpCircle,
  Plus,
  Globe,
  FileText,
  Paperclip,
  Code,
  Sliders,
  Terminal,
  Activity,
  User,
  Shield,
  Menu,
  ChevronRight,
  Upload,
  BookOpen,
  Search,
  CheckCircle2,
  Cpu,
  Trash2,
  Play,
  Volume2,
  Image,
  BarChart2,
  ExternalLink,
  Download,
  Heart,
  MessageSquare,
  Mic,
  MicOff,
  X,
  XCircle,
  RotateCw,
  History,
  MessageSquarePlus,
  Trash,
  PanelRight,
  ArrowRight,
  Lightbulb,
  GitBranch,
  Columns2,
  ArrowLeftRight
} from "lucide-react";
import NeuralRoutingVisualizer from "./NeuralRoutingVisualizer";
import SystemNotificationCenter from "./SystemNotificationCenter";
import { ChatMessage, ModelInfo, ProviderInfo, FileMetadata, CustomProvider, RoutingMode, PromptTemplate } from "../types";
import { copyTextToClipboard } from "../core/utils/clipboard";
import { ThinkingAnimation } from "./ThinkingAnimation";
import { FileExplorer, FileNode } from "./FileExplorer";

function InfoTooltip({ text }: { text: string }) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onMouseEnter={() => setShow(true)}
        onMouseLeave={() => setShow(false)}
        onClick={() => setShow((s) => !s)}
        className="w-3.5 h-3.5 rounded-full bg-white/10 text-gray-400 text-[9px] flex items-center justify-center hover:bg-white/20 transition cursor-help font-semibold"
      >
        ?
      </button>
      {show && (
        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 p-2.5  bg-[#1a1a20] border border-[#2a2a32] text-[11px] text-gray-300 shadow-xl z-50 pointer-events-none leading-normal font-normal normal-case">
          {text}
        </div>
      )}
    </span>
  );
}

interface ChatHubProps {
  messages: ChatMessage[];
  models: ModelInfo[];
  providers: ProviderInfo[];
  activeModelIds: string[];
  onSendMessage: (text: string, routingMode: string, customSystemInstruction: string, aiMode: "fast" | "balanced" | "deep" | "agent" | "swarm" | "research" | "planner", isContinue?: boolean, effortLevel?: "low" | "medium" | "high" | "max", behaviorMode?: "normal" | "assistant" | "expert" | "architect", selectedModelId?: string, deepThinkEnabled?: boolean) => void;
  onAbort?: () => void;
  onSelectModel?: (modelId: string) => void;
  onSetComparisonModels?: (modelIds: string[]) => void;
  isSending: boolean;
  routingMode: RoutingMode;
  onChangeRoutingMode: (mode: RoutingMode) => void;
  systemInstruction: string;
  onUpdateSystemInstruction: (val: string) => void;
  systemPrompts?: PromptTemplate[];
  activeSystemPromptId?: string;
  onApplySystemPrompt?: (prompt: PromptTemplate) => void;
  onSaveSystemPrompt?: (draft: { title: string; description: string; content: string; category: string }) => void;
  onOpenPromptLibrary?: () => void;
  onNewChat: () => void;
  onClearHistory: () => void;
  onToggleHistory: () => void;
  onToggleDiagnostics?: () => void;
  freeOnly?: boolean;
  customProviders?: CustomProvider[];
  onActivateCustomProvider?: (id: string) => void;
  onOpenCustomSettings?: () => void;
  onOpenRoutingHub?: () => void;

  // Integrated cognitive tools props
  files: FileMetadata[];
  onUploadFile: (name: string, size: number, content: string) => Promise<void>;
  onRemoveFile: (id: string) => void;
  onQueryFileContent: (query: string, fileContents: string) => Promise<string>;
  onDeepResearch: (topic: string) => Promise<any>;
  onGenerateImage: (prompt: string) => Promise<any>;
  onSynthesizeSpeech: (text: string, lang?: string) => Promise<any>;
}

// Format markdown/think helper with elegant design
function CodeBlock({ node, inline, className, children, ...props }: any) {
  const match = /language-(\w+)/.exec(className || '');
  const isRunnable = match && (match[1] === 'javascript' || match[1] === 'typescript' || match[1] === 'js' || match[1] === 'ts');
  const [isRunning, setIsRunning] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  
  const runCode = async () => {
    setIsRunning(true);
    setOutput(null);
    try {
      const res = await fetch("/api/tool/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolId: "code_execution_tool",
          input: {
            code: String(children).replace(/\n$/, ''),
            language: match[1]
          }
        })
      });
      const data = await res.json();
      if (data.success && data.result) {
        setOutput(data.result.errors || data.result.output || "No output");
      } else {
        setOutput("Error: " + (data.error || "Execution failed"));
      }
    } catch (e: any) {
      setOutput("Error: " + e.message);
    } finally {
      setIsRunning(false);
    }
  };

  if (!inline && match) {
    return (
      <div className="relative group  overflow-hidden my-4 border border-[#232328]">
        <div className="flex items-center justify-between px-3 py-1.5 bg-[#1a1a22] border-b border-[#232328]">
          <span className="text-xs font-mono text-gray-400">{match[1]}</span>
          {isRunnable && (
            <button
              onClick={runCode}
              disabled={isRunning}
              className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 text-[10px] font-semibold transition disabled:opacity-50"
            >
              <Play className="w-3 h-3" />
              {isRunning ? "Running..." : "Run"}
            </button>
          )}
        </div>
        <div className="p-3 bg-[#09090b] overflow-x-auto text-sm">
          <code className={className} {...props}>
            {children}
          </code>
        </div>
        {output && (
          <div className="border-t border-[#232328] bg-[#0c0c0f] p-3 text-xs font-mono text-gray-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
            {output}
          </div>
        )}
      </div>
    );
  }
  return (
    <code className={className} {...props}>
      {children}
    </code>
  );
}

function AnimatedMarkdown({ 
  content, 
  enabled, 
  aiMode, 
  isStreaming,
  toolCalls 
}: { 
  content: string, 
  enabled?: boolean, 
  aiMode?: string, 
  isStreaming?: boolean,
  toolCalls?: any[]
}) {
  const [displayedText, setDisplayedText] = useState(content);
  
  useEffect(() => {
    setDisplayedText(content);
  }, [content]);

  return (
    <div className="prose prose-invert prose-sm max-w-none prose-pre:bg-transparent prose-pre:border-0 prose-pre:p-0 prose-p:leading-relaxed text-gray-300 font-sans relative">
      <ReactMarkdown 
        remarkPlugins={[remarkGfm]}
        components={{ code: CodeBlock }}
      >
        {displayedText}
      </ReactMarkdown>
      {isStreaming && (
        <ThinkingAnimation 
          aiMode={aiMode} 
          status={toolCalls && toolCalls.some(t => !t.success && !t.output) ? "Executing Tool..." : undefined}
        />
      )}
    </div>
  );
}

function RenderFormattedContent({ 
  content, 
  reasoning, 
  toolCalls,
  isLatestAssistantMessage,
  aiMode,
  isStreaming
}: { 
  content: string; 
  reasoning?: string; 
  toolCalls?: any[];
  isLatestAssistantMessage?: boolean;
  aiMode?: string;
  isStreaming?: boolean;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [isThinkingExpanded, setIsThinkingExpanded] = useState(true);
  const [isToolsExpanded, setIsToolsExpanded] = useState(false);

  // Auto-expand thinking panel when streaming or if content is empty (e.g. only thinking process exists so far)
  useEffect(() => {
    if (isStreaming || (!content && reasoning)) {
      setIsThinkingExpanded(true);
    }
  }, [isStreaming, content, reasoning]);

  const copyToClipboard = async (text: string, blockId: string) => {
    await copyTextToClipboard(text);
    setCopied(blockId);
    setTimeout(() => setCopied(null), 2000);
  };

  const parts = (content || "").split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-3.5 text-sm text-gray-300 leading-relaxed font-sans">
      
      {/* Real Reasoning / Akıl Yürütme */}
      {reasoning && (
        <div className="mb-4 bg-zinc-900/10 border border-zinc-800/40 rounded-2xl overflow-hidden transition-all duration-300 shadow-sm">
          <div 
            onClick={() => setIsThinkingExpanded(!isThinkingExpanded)}
            className="flex items-center justify-between px-4 py-2.5 bg-zinc-950/20 border-b border-zinc-900/30 cursor-pointer select-none hover:bg-zinc-900/10 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Brain className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
              <span className="text-[10px] font-bold tracking-wider text-zinc-400 font-mono uppercase">
                Reasoning Process (CoT)
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[9px] text-zinc-500 font-mono">
              <span className="font-semibold tracking-wider">{isThinkingExpanded ? "HIDE" : "SHOW"}</span>
              <ChevronDown className={`w-3 h-3 transition-transform duration-300 ${isThinkingExpanded ? "rotate-180" : ""}`} />
            </div>
          </div>
          
          {isThinkingExpanded && (
            <div className="p-4 font-mono text-[11px] text-zinc-400/90 leading-relaxed max-h-72 overflow-y-auto whitespace-pre-wrap bg-zinc-950/10 border-t border-zinc-950/25 select-text scrollbar-thin scrollbar-thumb-zinc-800/80 scrollbar-track-transparent">
              {reasoning}
              {isStreaming && !content && (
                <span className="inline-block w-1.5 h-3.5 ml-1 bg-rose-400 animate-pulse" />
              )}
            </div>
          )}
        </div>
      )}

      {/* Sources Section */}
      {toolCalls?.some(tc => tc.toolId === "web_search_tool" && tc.output?.results) && (
        <div className="mt-4 pt-3 border-t border-[#23232a]/60">
          <div className="flex items-center gap-1.5 mb-2 text-[10px] font-bold text-gray-500 uppercase tracking-widest">
            <ExternalLink className="w-3 h-3" />
            <span>Sources Referenced</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {toolCalls
              .filter(tc => tc.toolId === "web_search_tool" && tc.output?.results)
              .flatMap(tc => tc.output.results.slice(0, 5))
              .map((res: any, i: number) => {
                try {
                  const url = new URL(res.url);
                  return (
                    <a 
                      key={i}
                      href={res.url} 
                      target="_blank" 
                      rel="noreferrer"
                      className="flex items-center gap-1.5 px-2 py-1  bg-[#16161c] border border-[#23232a] text-[9px] text-gray-300 hover:text-blue-300 hover:border-blue-500/30 transition group max-w-[200px]"
                    >
                      <img 
                        src={`https://www.google.com/s2/favicons?domain=${url.hostname}&sz=32`} 
                        alt="" 
                        className="w-3 h-3  opacity-60 group-hover:opacity-100"
                        referrerPolicy="no-referrer"
                      />
                      <span className="truncate">{res.title || res.url}</span>
                    </a>
                  );
                } catch (e) {
                  return null;
                }
              })}
          </div>
        </div>
      )}

      {/* ReactMarkdown inside the content wrapper */}
      <AnimatedMarkdown content={content} enabled={isLatestAssistantMessage} aiMode={aiMode} isStreaming={isStreaming} toolCalls={toolCalls} />
    </div>
  );
}

export function SimpleSpinner({ modelId }: { modelId?: string }) {
  return (
    <div className="border border-[#23232c] bg-[#111116] rounded-[16px] rounded-tl-[4px] px-4 py-3 shadow-xl font-sans max-w-[85%] mr-auto flex items-center justify-between gap-3 my-4 animate-fade-in" id="alo-simple-spinner-container">
      <div className="flex items-center gap-2.5">
        <div className="w-4 h-4 border-2 border-fuchsia-500/20 border-t-fuchsia-500 rounded-full animate-spin" />
        <span className="text-xs text-gray-300 font-medium">
          Alo is generating a response...
        </span>
      </div>
      <span className="text-[9px] text-zinc-500 font-mono bg-[#17171f] px-2.5 py-0.5 border border-[#212126] rounded-full">
        {modelId ? modelId.split('/').pop()?.toUpperCase() : "COGNITIVE ROUTER"}
      </span>
    </div>
  );
}

export function AloThinkingSteps({ modelId, routingReason }: { modelId?: string; routingReason?: string }) {
  const [currentStep, setCurrentStep] = useState(0);
  const steps = [
    { label: "Analyzing query semantics and user intent...", duration: 600 },
    { label: `Selecting and optimizing ${modelId ? `${modelId.toUpperCase()}` : "best available LLM / GPU model"}...`, duration: 800 },
    { label: "Querying persistent episodic memory records...", duration: 700 },
    { label: "Compiling file context and system instructions...", duration: 600 },
    { label: "Launching cognitive reasoning engine...", duration: 900 },
    { label: "Streaming final response...", duration: 1000 }
  ];

  useEffect(() => {
    let active = true;
    const runSteps = (index: number) => {
      if (!active) return;
      if (index >= steps.length - 1) return;
      setTimeout(() => {
        if (!active) return;
        setCurrentStep(index + 1);
        runSteps(index + 1);
      }, steps[index].duration);
    };
    runSteps(0);
    return () => {
      active = false;
    };
  }, [modelId]);

  return (
    <div className="border border-[#23232c] bg-[#111116] rounded-[24px] rounded-tl-[4px] p-6 shadow-2xl font-sans max-w-[85%] mr-auto flex flex-col gap-4 my-4 animate-fade-in relative overflow-hidden" id="alo-thinking-steps-container">
      {/* Top ambient glowing neon border */}
      <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-rose-500 via-fuchsia-500 to-indigo-500 opacity-90" />
      <style>{`
        @keyframes aloWaveAnim {
          0% { transform: scaleY(0.2); }
          100% { transform: scaleY(1.1); }
        }
        @keyframes aloGlowPulse {
          0%, 100% { opacity: 0.3; }
          50% { opacity: 0.6; }
        }
      `}</style>

      <div className="flex items-center justify-between border-b border-[#212126]/50 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
          </span>
          <span className="font-extrabold text-[11px] text-transparent bg-clip-text bg-gradient-to-r from-rose-400 via-fuchsia-400 to-indigo-400 uppercase tracking-widest">
            Alo AI Cognitive Engine
          </span>
        </div>
        <span className="text-[10px] text-zinc-400 font-mono flex items-center gap-1.5 bg-[#17171f] px-2.5 py-0.5 border border-[#212126] rounded-full">
          {modelId ? modelId.split('/').pop()?.toUpperCase() : "COGNITIVE ROUTER"}
        </span>
      </div>

      {/* Steps List */}
      <div className="space-y-3.5 pl-1">
        {steps.map((step, idx) => {
          const isCompleted = idx < currentStep;
          const isActive = idx === currentStep;
          return (
            <div
              key={idx}
              className={`flex items-start gap-3 transition-all duration-300 ${
                isCompleted ? "opacity-55" : isActive ? "opacity-100 scale-[1.01]" : "opacity-25"
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {isCompleted ? (
                  <div className="w-4.5 h-4.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
                    <Check className="w-2.5 h-2.5 text-emerald-400" />
                  </div>
                ) : isActive ? (
                  <div className="w-4.5 h-4.5 rounded-full bg-fuchsia-500/10 border border-fuchsia-500/30 flex items-center justify-center animate-pulse">
                    <div className="w-2 h-2 rounded-full bg-gradient-to-r from-rose-400 to-fuchsia-500" />
                  </div>
                ) : (
                  <div className="w-4.5 h-4.5 rounded-full bg-zinc-800/20 border border-zinc-800/40 flex items-center justify-center">
                    <div className="w-1.5 h-1.5 rounded-full bg-zinc-600" />
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <span className={`text-xs font-semibold block leading-relaxed ${isActive ? "text-fuchsia-300" : "text-gray-300"}`}>
                  {step.label}
                </span>
                {isActive && idx === 1 && routingReason && (
                  <span className="text-[10px] text-zinc-500 italic mt-0.5 block leading-normal">
                    {routingReason}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Neural wave visualization */}
      <div className="flex items-center justify-center gap-1 py-2 bg-[#0e0e11] rounded-2xl border border-[#1d1d23] overflow-hidden relative">
        <div className="absolute inset-0 bg-gradient-to-r from-rose-500/5 via-fuchsia-500/5 to-indigo-500/5 opacity-50" />
        <div className="flex items-center gap-2 relative z-10">
          <span className="text-[10px] text-zinc-500 font-semibold tracking-wider uppercase">Alo Neural Waves</span>
          <div className="flex items-center gap-[3px] h-5">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => {
              const baseDurations = [1.2, 0.8, 1.4, 0.9, 1.1, 0.7, 1.3, 1.0, 1.2, 0.9, 1.1, 0.8];
              const colors = [
                "bg-rose-400", "bg-fuchsia-400", "bg-indigo-400",
                "bg-rose-500", "bg-fuchsia-500", "bg-indigo-500",
                "bg-rose-400", "bg-fuchsia-400", "bg-indigo-400",
                "bg-rose-500", "bg-fuchsia-500", "bg-indigo-500"
              ];
              return (
                <div
                  key={i}
                  className={`w-[2.5px] h-4 rounded-full ${colors[i - 1]} opacity-80 origin-center`}
                  style={{
                    animation: `aloWaveAnim ${baseDurations[i - 1]}s ease-in-out infinite alternate`,
                    animationDelay: `${i * 0.08}s`
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ChatHub({
  messages,
  models,
  providers,
  activeModelIds,
  onSendMessage,
  onAbort,
  onSelectModel,
  onSetComparisonModels,
  isSending,
  routingMode,
  onChangeRoutingMode,
  systemInstruction,
  onUpdateSystemInstruction,
  systemPrompts = [],
  activeSystemPromptId,
  onApplySystemPrompt,
  onSaveSystemPrompt,
  onOpenPromptLibrary,
  onNewChat,
  onClearHistory,
  onToggleHistory,
  onToggleDiagnostics,
  freeOnly,
  customProviders,
  onActivateCustomProvider,
  onOpenCustomSettings,
  onOpenRoutingHub,

  // Tools Props
  files,
  onUploadFile,
  onRemoveFile,
  onQueryFileContent,
  onDeepResearch,
  onGenerateImage,
  onSynthesizeSpeech
}: ChatHubProps) {
  const [inputText, setInputText] = useState("");
  const [showOutputsPanel, setShowOutputsPanel] = useState(false);
  const [generatedFiles, setGeneratedFiles] = useState<Array<{ id: string; name: string; size: number; createdAt: string; url: string }>>([]);

  // Speech-to-Speech (Voice-to-Voice) state
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [voiceLang, setVoiceLang] = useState<"en-US" | "bn-BD" | "tr-TR">("en-US");
  const lastSpokenMsgIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!autoSpeak || isSending || messages.length === 0) return;
    const lastMsg = messages[messages.length - 1];
    if (lastMsg.role === "assistant" && lastMsg.content && !lastMsg.error && lastSpokenMsgIdRef.current !== lastMsg.id) {
      lastSpokenMsgIdRef.current = lastMsg.id;
      onSynthesizeSpeech(lastMsg.content.slice(0, 600), voiceLang).catch(() => {});
    }
  }, [autoSpeak, isSending, messages, voiceLang]);

  const fetchGeneratedFiles = async () => {
    try {
      const res = await fetch("/api/files/list");
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setGeneratedFiles(data.files || []);
      }
    } catch (err) {
      console.error("Error fetching generated files:", err);
    }
  };

  const deleteGeneratedFile = async (fileId: string) => {
    try {
      const res = await fetch(`/api/files/${fileId}`, { method: "DELETE" });
      const data = await res.json();
      if (data.success) {
        showNotification("File deleted successfully.", "success");
        fetchGeneratedFiles();
      } else {
        showNotification(data.error || "Failed to delete file.", "error");
      }
    } catch (err: any) {
      showNotification(err.message || "Error deleting file.", "error");
    }
  };

  useEffect(() => {
    fetchGeneratedFiles();
  }, []);

  // Fetch generated files when isSending becomes false
  useEffect(() => {
    if (!isSending) {
      const timer = setTimeout(() => {
        fetchGeneratedFiles();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [isSending]);

  const [notification, setNotification] = useState<{ type: "error" | "info" | "success"; message: string } | null>(null);

  const showNotification = (message: string, type: "error" | "info" | "success" = "error") => {
    setNotification({ type, message });
    setTimeout(() => setNotification(null), 5000);
  };
  
  // Toggles for Advanced Options popover next to input box
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(true);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // States inside settings popover
  const [selectedModelType, setSelectedModelType] = useState<string>(() =>
    routingMode === "open_cascade" ? "cascade" : routingMode === "parallel" ? "hybrid" : "auto"
  );
  const [expandedProvider, setExpandedProvider] = useState<string | null>(null);
  const [effortLevel, setEffortLevel] = useState<"low" | "medium" | "high" | "max">("medium");
  const [behaviorMode, setBehaviorMode] = useState<"normal" | "assistant" | "expert" | "architect">("normal");
  const [aiMode, setAiMode] = useState<"fast" | "balanced" | "deep" | "agent" | "swarm" | "research" | "planner">("balanced");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPersonaOpen, setIsPersonaOpen] = useState(false);
  const [quickPromptTitle, setQuickPromptTitle] = useState("");
  const [showQuickSaveForm, setShowQuickSaveForm] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const personaRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Sync external routingMode changes into selector
  useEffect(() => {
    if (routingMode === "open_cascade") {
      setSelectedModelType("cascade");
    } else if (routingMode === "parallel") {
      setSelectedModelType("hybrid");
    } else if (routingMode === "best_match" && (selectedModelType === "cascade" || selectedModelType === "hybrid")) {
      setSelectedModelType("auto");
    }
  }, [routingMode]);

  // Sync external active model state only in manual mode
  useEffect(() => {
    if (activeModelIds && activeModelIds.length > 0 && routingMode === "manuel") {
      setSelectedModelType(activeModelIds[0]);
    }
  }, [activeModelIds, routingMode]);

  // Close Persona popover on outside click / Escape
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (personaRef.current && !personaRef.current.contains(event.target as Node)) {
        setIsPersonaOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsPersonaOpen(false);
      }
    }
    if (isPersonaOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isPersonaOpen]);

  // Available models for Side-by-Side Comparison A / B pickers (cloud + custom GPU servers)
  const comparableModelOptions = React.useMemo(() => {
    const keyedProviderIds = new Set(providers.filter((p) => p.hasKey).map((p) => p.id));
    const filteredModels = models.filter((m) => m.status !== "inactive" && (!freeOnly || m.isFree));
    const sorted = [...filteredModels].sort((a, b) => {
      const aKeyed = keyedProviderIds.has(a.provider) ? 0 : 1;
      const bKeyed = keyedProviderIds.has(b.provider) ? 0 : 1;
      if (aKeyed !== bKeyed) return aKeyed - bKeyed;
      return a.displayName.localeCompare(b.displayName);
    });

    const customOpts = (customProviders || []).flatMap((cp) => {
      const ids = Array.from(
        new Set([...(cp.modelIds || []), ...(cp.fetchedModels || []), ...(cp.modelId ? [cp.modelId] : [])])
      ).filter(Boolean);
      return ids.map((id) => ({
        id,
        label: `[GPU: ${cp.name}] ${id}`,
        provider: cp.name,
        isKeyed: true,
        isFree: true
      }));
    });

    const cloudOpts = sorted.map((m) => ({
      id: m.id,
      label: `${m.displayName} (${m.provider.toUpperCase()})`,
      provider: m.provider,
      isKeyed: keyedProviderIds.has(m.provider),
      isFree: !!m.isFree
    }));

    return [...customOpts, ...cloudOpts];
  }, [models, providers, customProviders, freeOnly]);

  const compareModelA = activeModelIds[0] || comparableModelOptions[0]?.id || "gpt-4o-mini";
  const compareModelB =
    activeModelIds[1] ||
    comparableModelOptions.find((o) => o.id !== compareModelA)?.id ||
    comparableModelOptions[1]?.id ||
    "claude-3-5-haiku";

  const handleToggleSideBySideCompare = () => {
    if (routingMode === "parallel") {
      onChangeRoutingMode("best_match");
      setSelectedModelType("auto");
    } else {
      const firstId = activeModelIds[0] || comparableModelOptions[0]?.id || "gpt-4o-mini";
      const secondId =
        activeModelIds[1] ||
        comparableModelOptions.find((o) => o.id !== firstId)?.id ||
        "claude-3-5-haiku";
      onSetComparisonModels?.([firstId, secondId]);
      onChangeRoutingMode("parallel");
      setSelectedModelType("hybrid");
    }
  };

  const activePersonaTemplate = React.useMemo(() => {
    return (
      systemPrompts.find((p) => p.id === activeSystemPromptId) ||
      systemPrompts.find((p) => p.content.trim() === systemInstruction.trim())
    );
  }, [systemPrompts, activeSystemPromptId, systemInstruction]);

  const [showToolMenu, setShowToolMenu] = useState(false);
  const toolMenuRef = useRef<HTMLDivElement>(null);

  const [isListening, setIsListening] = useState(false);

  const handleVoiceInput = () => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      setNotification({ type: "error", message: "Your browser does not support speech recognition." });
      return;
    }

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    const recognition = new SpeechRecognition();

    recognition.lang = voiceLang;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setIsListening(true);
      setNotification({ type: "info", message: `Listening (${voiceLang})...` });
    };

    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      setInputText(prev => prev + (prev ? " " : "") + transcript);
    };

    recognition.onerror = (event: any) => {
      setIsListening(false);
      setNotification({ type: "error", message: `Speech error: ${event.error}` });
    };

    recognition.onend = () => {
      setIsListening(false);
      setNotification(null);
    };

    try {
      if (isListening) {
        recognition.stop();
      } else {
        recognition.start();
      }
    } catch (err: any) {
      setIsListening(false);
      setNotification({ type: "error", message: `Could not start voice input: ${err?.message || "Unknown error"}` });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend(e as any);
    }
  };

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (settingsRef.current && !settingsRef.current.contains(event.target as Node)) {
        setIsSettingsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsSettingsOpen(false);
      }
    }
    if (isSettingsOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSettingsOpen]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 150)}px`;
    }
  }, [inputText]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (toolMenuRef.current && !toolMenuRef.current.contains(event.target as Node)) {
        setShowToolMenu(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowToolMenu(false);
      }
    }
    if (showToolMenu) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showToolMenu]);

  const [webResearchEnabled, setWebResearchEnabled] = useState(false);
  const [deepThinkEnabled, setDeepThinkEnabled] = useState(false);
  const [googleSearchMode, setGoogleSearchMode] = useState(false);

  // Integrated Deep Research states
  const [researchTopic, setResearchTopic] = useState("");
  const [isResearching, setIsResearching] = useState(false);
  const [researchReport, setResearchReport] = useState("");
  const [researchLogs, setResearchLogs] = useState<string[]>([]);
  const [researchStep, setResearchStep] = useState(0);

  // Integrated Media states
  const [imagePrompt, setImagePrompt] = useState("");
  const [isGeneratingImg, setIsGeneratingImg] = useState(false);
  const [generatedImgUrl, setGeneratedImgUrl] = useState("");
  const [ttsText, setTtsText] = useState("");
  const [isSynthesizingSpeech, setIsSynthesizingSpeech] = useState(false);
  const [waveData, setWaveData] = useState<number[]>([]);

  // Integrated Sandbox states
  const [sandboxCode, setSandboxCode] = useState(`// Enforce isolated memory limits\nconst data = [10, 20, 35, 50, 80];\nconst sum = data.map(x => x * 2).reduce((a, b) => a + b, 0);\nconsole.log("Memory Buffer Sum:", sum);`);
  const [sandboxLogs, setSandboxLogs] = useState("");
  const [isSandboxRunning, setIsSandboxRunning] = useState(false);
  const [generatedChartSvg, setGeneratedChartSvg] = useState<string | null>(null);

  // File Upload drag-and-drop state
  const [isDragging, setIsDragging] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [fileQueryResult, setFileQueryResult] = useState("");
  const [isQueryingFile, setIsQueryingFile] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPortalTarget(document.getElementById("topbar-settings-anchor"));
  }, []);

  // Pipeline step tracker
  const [pipelineStep, setPipelineStep] = useState<number>(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [previousScrollTop, setPreviousScrollTop] = useState<number | null>(null);

  // Auto-scroll to bottom
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isSending]);

  // Handle scroll events to show/hide scroll button
  useEffect(() => {
    const handleScroll = () => {
      if (scrollRef.current) {
        const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
        setShowScrollButton(scrollTop < scrollHeight - clientHeight - 150);
      }
    };
    const container = scrollRef.current;
    if (container) {
      container.addEventListener("scroll", handleScroll);
    }
    return () => container?.removeEventListener("scroll", handleScroll);
  }, []);

  const scrollToBottom = () => {
    if (scrollRef.current) {
      setPreviousScrollTop(scrollRef.current.scrollTop);
      scrollRef.current.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth"
      });
    }
  };

  const scrollToPrevious = () => {
    if (scrollRef.current && previousScrollTop !== null) {
      scrollRef.current.scrollTo({
        top: previousScrollTop,
        behavior: "smooth"
      });
      setPreviousScrollTop(null);
    }
  };

  // Simulated auto-routing animation steps
  useEffect(() => {
    if (isSending) {
      setPipelineStep(1);
      const timer1 = setTimeout(() => setPipelineStep(2), 600);
      const timer2 = setTimeout(() => setPipelineStep(3), 1200);
      const timer3 = setTimeout(() => setPipelineStep(4), 1800);
      const timer4 = setTimeout(() => setPipelineStep(5), 2400);
      const timer5 = setTimeout(() => setPipelineStep(6), 3000);
      return () => {
        clearTimeout(timer1);
        clearTimeout(timer2);
        clearTimeout(timer3);
        clearTimeout(timer4);
        clearTimeout(timer5);
      };
    } else {
      setPipelineStep(0);
    }
  }, [isSending]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const hasText = !!inputText.trim();
    const hasFiles = files && files.length > 0;
    if ((!hasText && !hasFiles) || isSending) return;

    // Inject parameters dynamically based on options
    let customInstructions = systemInstruction || "";
    
    if (behaviorMode === "assistant") {
      customInstructions += "\n[BEHAVIOR: ASSISTANT - Be explanatory, professional, and constructive.]";
    } else if (behaviorMode === "expert") {
      customInstructions += "\n[BEHAVIOR: EXPERT - Produce strictly typed, senior-level engineering code.]";
    } else if (behaviorMode === "architect") {
      customInstructions += "\n[BEHAVIOR: ARCHITECT - Design scalable software systems and clean architectural diagrams.]";
    }

    customInstructions += `\n[EFFORT LEVEL: ${effortLevel.toUpperCase()}]`;
    if (effortLevel === "max") {
      customInstructions += "\n[CRITICAL: Create deep reasoning blocks and think step-by-step before finalizing the answer.]";
    }

    if (webResearchEnabled || googleSearchMode) {
      customInstructions += "\n[WEB_SEARCH_REQUIRED]";
    }
    if (deepThinkEnabled) {
      customInstructions += "\n[DEEP COGNITIVE THINKING: ACTIVE - Put logical deductions inside <think>...</think> tags.]";
    }

    onSendMessage(inputText.trim(), routingMode, customInstructions, aiMode, false, effortLevel, behaviorMode, selectedModelType, deepThinkEnabled);
    setInputText("");
    setShowOnboarding(false);
  };

  // Model Metadata Helpers
  const getModelColor = (modelId?: string): string => {
    if (!modelId) return "border-zinc-700 bg-zinc-800";
    const model = models.find((m) => m.id === modelId);
    if (!model) return "border-zinc-700 bg-zinc-800";
    const provider = providers.find((p) => p.id === model.provider);
    return provider?.color || "border-zinc-700 bg-zinc-800";
  };

  const getModelDisplayName = (modelId?: string): string => {
    if (!modelId || modelId === "system") return "System Router";
    
    const found = models.find((m) => m.id === modelId);
    if (found) return found.displayName;
    
    // Better mapping for technical IDs
    const lowerId = modelId.toLowerCase();
    if (lowerId.includes("gpt-4o-mini")) return "GPT-4o Mini";
    if (lowerId.includes("gpt-4o")) return "GPT-4o Professional";
    if (lowerId.includes("gpt-4-turbo")) return "GPT-4 Turbo";
    if (lowerId.includes("claude-3-5-sonnet")) return "Claude 3.5 Sonnet";
    if (lowerId.includes("claude-3-5-haiku")) return "Claude 3.5 Haiku";
    if (lowerId.includes("claude-3-opus")) return "Claude 3 Opus";
    if (lowerId.includes("llama-3.1-405b")) return "Llama 3.1 (405B) Instruct";
    if (lowerId.includes("llama-3.1-70b")) return "Llama 3.1 70B Instruct";
    if (lowerId.includes("llama-3.1-8b")) return "Llama 3.1 8B Instruct";
    if (lowerId.includes("deepseek-v3")) return "DeepSeek V3";
    if (lowerId.includes("deepseek-r1")) return "DeepSeek R1 (Reasoning)";
    if (lowerId.includes("gemini-2.5-flash")) return "Gemini 2.5 Flash";
    if (lowerId.includes("gemini-2.5-pro")) return "Gemini 2.5 Pro";
    if (lowerId.includes("gemini-2.0-flash-lite")) return "Gemini 2.0 Flash Lite";
    if (lowerId.includes("dracarys")) return "Dracarys Llama 3.1 70B";
    
    // Fallback cleaning
    let clean = modelId.split('/').pop() || modelId;
    clean = clean.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    return clean;
  };

  const getModelLogo = (modelId?: string): string => {
    if (!modelId) return "[!]";
    const model = models.find((m) => m.id === modelId);
    return providers.find((p) => p.id === model?.provider)?.logo || "[SYS]";
  };

  const getAutoSuggestedModel = (text: string) => {
    const low = text.toLowerCase();
    if (low.includes("code") || low.includes("write") || low.includes("bug") || low.includes("debug")) {
      return { name: "GPT / Coder (Code + Engineering)", desc: "Direct software engineering solutions" };
    }
    if (low.includes("analyze") || low.includes("reason") || low.includes("compare") || low.includes("why")) {
      return { name: "Claude (Deep Reasoning)", desc: "Advanced analytical reasoning" };
    }
    if (low.includes("image") || low.includes("audio") || low.includes("pdf") || low.includes("file")) {
      return { name: "Multimodal Engine", desc: "Document and visual analysis" };
    }
    return { name: "Smart Auto Routing", desc: "Automatically selects optimal model" };
  };

  const suggestion = getAutoSuggestedModel(inputText);

  // Integrated Deep Research Run
  const handleStartResearch = async () => {
    if (!researchTopic.trim() || isResearching) return;
    setIsResearching(true);
    setResearchReport("");
    setResearchLogs(["[!] Planning: Analyzing topic and preparing multi-source crawler..."]);
    setResearchStep(1);

    try {
      const res = await onDeepResearch(researchTopic);
      if (res.success) {
        setResearchStep(2);
        for (const log of res.logs) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          setResearchLogs((prev) => [...prev, log]);
        }
        setResearchStep(3);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        setResearchReport(res.report);
        setResearchStep(4);
        setResearchLogs((prev) => [...prev, "Success: Deep research completed and report compiled."]);
      } else {
        throw new Error(res.error || "Search timed out.");
      }
    } catch (err: any) {
      setResearchLogs((prev) => [...prev, `[ERR] Error: ${err.message}`]);
    } finally {
      setIsResearching(false);
    }
  };

  // Integrated SVG Image generation
  const handleImgGenerate = async () => {
    if (!imagePrompt.trim() || isGeneratingImg) return;
    setIsGeneratingImg(true);
    setGeneratedImgUrl("");

    try {
      const res = await onGenerateImage(imagePrompt);
      if (res.success) {
        setGeneratedImgUrl(res.url);
      } else {
        throw new Error(res.error || "Could not generate image.");
      }
    } catch (err: any) {
      showNotification(`Image Generation Error: ${err.message}`, "error");
    } finally {
      setIsGeneratingImg(false);
    }
  };

  // Integrated Speech synthesis (TTS)
  const handleSpeechSynthesize = async () => {
    if (!ttsText.trim() || isSynthesizingSpeech) return;
    setIsSynthesizingSpeech(true);
    setWaveData([]);

    try {
      const res = await onSynthesizeSpeech(ttsText, voiceLang);
      if (res.success) {
        setWaveData(res.waveData || []);
      } else {
        throw new Error("Speech synthesis server did not respond.");
      }
    } catch (err: any) {
      showNotification(`Speech Synthesis Error: ${err.message}`, "error");
    } finally {
      setIsSynthesizingSpeech(false);
    }
  };

  // Integrated Isolated Sandbox Run
  const handleRunSandbox = async () => {
    if (isSandboxRunning) return;
    setIsSandboxRunning(true);
    setSandboxLogs("");
    setGeneratedChartSvg(null);

    try {
      const res = await fetch("/api/code/sandbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: sandboxCode })
      });
      if (res.ok) {
        const data = await res.json();
        setSandboxLogs(data.logs || "");
        if (data.chartSvg) {
          setGeneratedChartSvg(data.chartSvg);
        }
      } else {
        throw new Error("Could not communicate with isolated sandbox.");
      }
    } catch (err: any) {
      setSandboxLogs(`[WARN] Sandbox error: ${err.message}`);
    } finally {
      setIsSandboxRunning(false);
    }
  };

  // File analysis handler
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const processFile = async (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const banned = ["exe", "sh", "bat", "msi", "bin"];
    if (banned.includes(ext)) {
      showNotification("This file format is blocked for security reasons.", "error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showNotification("Maximum file size limit is 10MB.", "error");
      return;
    }

    const textTypes = ["txt","md","ts","tsx","js","jsx","json","csv",
                       "xml","yaml","yml","html","css","py","java","rs","go"];

    try {
      if (textTypes.includes(ext)) {
        const text = await file.text();
        await onUploadFile(file.name, file.size, text);
        showNotification(`"${file.name}" uploaded and indexed.`, "success");
      } else {
        showNotification(`Processing "${file.name}" on server...`, "info");
        
        const formData = new FormData();
        formData.append("file", file);

        const response = await fetch("/api/files/upload", {
          method: "POST",
          body: formData,
        });

        if (!response.ok) {
          throw new Error(`Server error: ${response.statusText}`);
        }

        const data = await response.json();
        if (data.id || data.success) {
          await onUploadFile(file.name, file.size, data.content || "");
          showNotification(`"${file.name}" parsed and indexed successfully.`, "success");
        } else {
          throw new Error(data.error || "File parsing failed.");
        }
      }
    } catch (err: any) {
      showNotification(`Upload error: ${err.message}`, "error");
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const droppedFiles = Array.from(e.dataTransfer.files) as File[];
    for (const f of droppedFiles) {
      await processFile(f);
    }
  };

  const triggerFileInput = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files;
    if (!selectedFiles || selectedFiles.length === 0) return;
    for (let i = 0; i < selectedFiles.length; i++) {
      await processFile(selectedFiles[i]);
    }
    e.target.value = '';
  };

  const handleFileQuerySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fileQuery.trim() || !selectedFileId || isQueryingFile) return;

    const targetFile = files.find(f => f.id === selectedFileId);
    if (!targetFile || !targetFile.content) return;

    setIsQueryingFile(true);
    setFileQueryResult("");

    try {
      const response = await onQueryFileContent(fileQuery, targetFile.content);
      setFileQueryResult(response);
    } catch (err: any) {
      setFileQueryResult(`Error: ${err.message}`);
    } finally {
      setIsQueryingFile(false);
    }
  };

  const suggestionCards = React.useMemo(() => [
    {
      title: "Plug Free GPU / vLLM",
      desc: "Connect Colab T4, RunPod, or Ollama with fallback models",
      prompt: "Explain how to connect my Colab T4 vLLM tunnel with 32K context and OpenRouter cloud fallback inside Alo AI."
    },
    {
      title: "Code & Engineering",
      desc: "Write clean TypeScript or debug complex systems",
      prompt: "Write a type-safe custom React hook store in TypeScript with optimistic updates and clean error boundaries."
    },
    {
      title: "Deep Research & Analysis",
      desc: "Technical comparison or multi-source synthesis",
      prompt: "Compare open-source Qwen2.5-Coder, Llama 3.3, and DeepSeek R1 architectures for coding agents on 16GB VRAM GPUs."
    },
    {
      title: "Voice & Creative Studio",
      desc: "Interactive dialogue or speech synthesis workflow",
      prompt: "Let's draft a crisp technical pitch and product roadmap for a multi-model AI assistant built on open-source weights."
    }
  ], []);

  return (
    <div className="flex-1 h-full flex flex-col bg-[#0e0e11] font-sans overflow-hidden relative" id="chat-hub-container">
      <NeuralRoutingVisualizer />
      {notification && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-2 px-4 py-3  bg-[#1b1b22] border border-[#2a2a35] text-xs text-gray-100 shadow-2xl animate-fade-in">
          <span>{notification.type === "error" ? "[ERR]" : notification.type === "info" ? "ℹ️" : "[OK]"}</span>
          <span className="font-medium">{notification.message}</span>
          <button type="button" onClick={() => setNotification(null)} className="ml-2 text-gray-500 hover:text-gray-100 font-bold text-sm">×</button>
        </div>
      )}
      <input 
        type="file" 
        ref={fileInputRef} 
        onChange={handleFileChange} 
        className="hidden" 
        multiple 
      />
      {/* Main content area (Flexible) */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Main conversation feed & Input layout */}
        <div className="flex-1 flex flex-col h-full overflow-hidden relative">
          {/* Main Conversation Feed Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6" ref={scrollRef}>
        
        {/* Onboarding State if messages empty */}
        {messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-12 px-6 max-w-2xl mx-auto font-sans select-none" id="empty-state-container">
            {/* Shimmering futuristic logo emblem for Alo AI */}
            <div className="relative mb-8 group" id="alo-logo-wrapper">
              {/* Outer glowing aura */}
              <div className="absolute inset-0 bg-gradient-to-r from-rose-500 via-fuchsia-600 to-indigo-500 rounded-full blur-2xl opacity-40 group-hover:opacity-60 transition duration-1000 animate-pulse" />
              
              {/* Spinning outer border ring */}
              <div className="relative w-24 h-24 rounded-full bg-gradient-to-tr from-rose-500 via-fuchsia-500 to-indigo-500 p-[2px] animate-spin [animation-duration:12s] shadow-xl shadow-rose-500/10">
                <div className="w-full h-full bg-[#0e0e11] rounded-full flex items-center justify-center" />
              </div>
              
              {/* Inner stationary logo */}
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-16 h-16 bg-gradient-to-tr from-rose-500 to-indigo-500 rounded-full p-[1px] flex items-center justify-center shadow-lg shadow-fuchsia-500/20">
                  <div className="w-full h-full bg-[#121216] rounded-full flex items-center justify-center relative overflow-hidden">
                    <div className="absolute inset-0 bg-rose-500/10 animate-ping [animation-duration:3.5s]" />
                    <Heart className="w-6 h-6 text-rose-400 relative z-10 animate-pulse" fill="currentColor" />
                  </div>
                </div>
              </div>
            </div>

            {/* Premium typographic branding */}
            <h1 className="text-5xl font-extrabold tracking-tight mb-3 text-transparent bg-clip-text bg-gradient-to-r from-rose-400 via-fuchsia-500 to-indigo-400 animate-fade-in">
              Alo AI
            </h1>

            {/* Slogan & tagline */}
            <p className="text-gray-400 text-sm font-medium tracking-wide mb-8 max-w-md mx-auto leading-relaxed">
              Multi-Model AI & Open-Source GPU Orchestrator
              <span className="text-gray-500 text-xs mt-1.5 block opacity-90">
                Smart cognitive routing, custom vLLM/Ollama GPU servers, HuggingFace Hub models & autonomous agents
              </span>
            </p>

            {/* Suggestion Prompt Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full max-w-lg mx-auto" id="quick-prompt-suggestions">
              {suggestionCards.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setInputText(item.prompt)}
                  className="flex flex-col items-start text-left p-4 bg-[#141419]/60 hover:bg-[#191922] border border-[#212126] hover:border-fuchsia-500/40 rounded-2xl transition-all duration-300 group shadow-lg hover:shadow-fuchsia-500/5 hover:-translate-y-0.5"
                >
                  <span className="font-semibold text-xs text-gray-200 group-hover:text-fuchsia-400 transition-colors flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-fuchsia-500 opacity-65 group-hover:opacity-100" />
                    {item.title}
                  </span>
                  <span className="text-[11px] text-gray-500 mt-1 leading-normal">
                    {item.desc}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          /* Real Message Stream */
          <div className="space-y-6 pb-4 max-w-6xl mx-auto w-full">
            {(() => {
              // Group consecutive parallel comparison assistant responses into side-by-side comparison blocks
              type RenderBlock =
                | { kind: "single"; msg: ChatMessage; idx: number }
                | { kind: "comparison"; groupId: string; items: { msg: ChatMessage; idx: number }[] };

              const blocks: RenderBlock[] = [];
              let i = 0;
              while (i < messages.length) {
                const msg = messages[i];
                const isCompareMsg =
                  msg.role === "assistant" &&
                  (!!msg.comparisonGroupId || msg.routingReason === "Parallel Comparison");

                if (isCompareMsg) {
                  const groupId = msg.comparisonGroupId || `legacy-cmp-${i}`;
                  const items: { msg: ChatMessage; idx: number }[] = [{ msg, idx: i }];
                  let j = i + 1;
                  while (j < messages.length) {
                    const nextMsg = messages[j];
                    const matchesSameGroup = msg.comparisonGroupId
                      ? nextMsg.comparisonGroupId === msg.comparisonGroupId
                      : nextMsg.role === "assistant" && nextMsg.routingReason === "Parallel Comparison" && !nextMsg.comparisonGroupId;
                    if (matchesSameGroup) {
                      items.push({ msg: nextMsg, idx: j });
                      j++;
                    } else {
                      break;
                    }
                  }
                  if (items.length >= 2) {
                    blocks.push({ kind: "comparison", groupId, items });
                    i = j;
                    continue;
                  }
                }
                blocks.push({ kind: "single", msg, idx: i });
                i++;
              }

              const formatLatency = (ms?: number) => {
                if (typeof ms !== "number" || ms <= 0) return "--";
                return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
              };

              const formatCost = (cost?: number) => {
                if (typeof cost !== "number") return "--";
                if (cost === 0) return "$0.0000 (Free)";
                if (cost < 0.0001) return `$${cost.toFixed(6)}`;
                return `$${cost.toFixed(5)}`;
              };

              return blocks.map((block) => {
                if (block.kind === "comparison") {
                  const completedWithLatency = block.items.filter(
                    ({ msg }) => !msg.isStreaming && !msg.error && typeof msg.latencyMs === "number" && msg.latencyMs > 0
                  );
                  const fastestLatency =
                    completedWithLatency.length >= 2
                      ? Math.min(...completedWithLatency.map(({ msg }) => msg.latencyMs!))
                      : null;
                  const slowestLatency =
                    completedWithLatency.length >= 2
                      ? Math.max(...completedWithLatency.map(({ msg }) => msg.latencyMs!))
                      : null;

                  const completedWithCost = block.items.filter(
                    ({ msg }) => !msg.isStreaming && !msg.error && typeof msg.cost === "number"
                  );
                  const lowestCost =
                    completedWithCost.length >= 2
                      ? Math.min(...completedWithCost.map(({ msg }) => msg.cost!))
                      : null;
                  const highestCost =
                    completedWithCost.length >= 2
                      ? Math.max(...completedWithCost.map(({ msg }) => msg.cost!))
                      : null;

                  const fastestItem =
                    fastestLatency !== null
                      ? completedWithLatency.find(({ msg }) => msg.latencyMs === fastestLatency)
                      : null;

                  return (
                    <div key={block.groupId} className="space-y-2.5 font-sans animate-fade-in">
                      {/* Side-by-Side Comparison Evaluation Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                        <div className="flex items-center gap-2 text-gray-300 font-semibold">
                          <Columns2 className="w-3.5 h-3.5 text-rose-400" />
                          <span>Side-by-Side Comparison</span>
                          <span className="text-gray-600" aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-gray-400 tabular-nums">
                            {block.items.length} active models
                          </span>
                        </div>

                        {fastestItem && fastestLatency !== null && slowestLatency !== null && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-gray-400">
                            <span className="text-emerald-400">
                              Fastest: {getModelDisplayName(fastestItem.msg.modelId)} ({formatLatency(fastestLatency)})
                            </span>
                            {slowestLatency > fastestLatency && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{formatLatency(slowestLatency - fastestLatency)} faster</span>
                              </>
                            )}
                            {lowestCost !== null && highestCost !== null && highestCost > lowestCost && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-indigo-300">
                                  Cost spread: {formatCost(highestCost - lowestCost)}
                                </span>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {/* 2-Column Side-by-Side Grid */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                        {block.items.map(({ msg, idx }, colIndex) => {
                          const modelMeta = models.find((m) => m.id === msg.modelId);
                          const isFastest =
                            fastestLatency !== null &&
                            !msg.error &&
                            !msg.isStreaming &&
                            msg.latencyMs === fastestLatency &&
                            slowestLatency !== fastestLatency;
                          const isCheapest =
                            lowestCost !== null &&
                            !msg.error &&
                            !msg.isStreaming &&
                            msg.cost === lowestCost &&
                            highestCost !== lowestCost;
                          const isColumnStreaming = Boolean(msg.isStreaming && isSending);
                          const columnLabel = colIndex === 0 ? "Model A" : colIndex === 1 ? "Model B" : `Model ${colIndex + 1}`;

                          return (
                            <div
                              key={msg.id}
                              className={`border rounded-2xl flex flex-col justify-between overflow-hidden transition-colors ${
                                msg.error
                                  ? "border-red-500/30 bg-red-500/5"
                                  : isFastest
                                    ? "border-emerald-500/30 bg-[#141419]"
                                    : "border-[#23232c] bg-[#141419]"
                              }`}
                            >
                              {/* Column Header */}
                              <div className="px-4 py-3 border-b border-[#212126] bg-[#101015] flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="text-[11px] font-mono text-gray-500 uppercase">
                                      {columnLabel}
                                    </span>
                                    <span className="text-gray-600" aria-hidden="true">·</span>
                                    <span className="text-sm font-bold text-gray-100 truncate">
                                      {getModelDisplayName(msg.modelId)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-500 mt-0.5 tabular-nums">
                                    <span>{(modelMeta?.provider || "custom").toUpperCase()}</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{msg.timestamp}</span>
                                    {isColumnStreaming && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="text-rose-400">Streaming...</span>
                                      </>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {msg.modelId && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSelectModel?.(msg.modelId!);
                                        onChangeRoutingMode("manuel");
                                      }}
                                      className="px-2.5 py-1 text-[11px] font-medium bg-[#1a1a24] hover:bg-rose-500/15 border border-[#282834] hover:border-rose-500/40 text-gray-300 hover:text-rose-300 transition cursor-pointer"
                                      title="Switch chat to continue with this model"
                                    >
                                      Use Model
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      copyTextToClipboard(msg.content);
                                      setCopiedMsgId(msg.id);
                                      setTimeout(() => setCopiedMsgId(null), 1800);
                                    }}
                                    className="p-1.5 hover:bg-white/5 text-gray-400 hover:text-gray-200 transition cursor-pointer"
                                    title="Copy response"
                                  >
                                    {copiedMsgId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                              </div>

                              {/* Column Body */}
                              <div className="p-4 flex-1 min-h-[120px] max-h-[540px] overflow-y-auto">
                                {msg.error ? (
                                  <div className="space-y-1.5 text-xs">
                                    <span className="text-red-400 font-bold block">Model Request Failed</span>
                                    <p className="text-gray-300 leading-relaxed">{msg.error}</p>
                                  </div>
                                ) : isColumnStreaming && !msg.content && !msg.reasoning ? (
                                  <div className="py-4 flex items-center gap-2.5 text-xs text-gray-400 font-mono">
                                    <div className="w-3.5 h-3.5 border-2 border-rose-500/30 border-t-rose-400 rounded-full animate-spin" />
                                    <span>Waiting for first token from {getModelDisplayName(msg.modelId)}...</span>
                                  </div>
                                ) : (
                                  <RenderFormattedContent
                                    content={msg.content}
                                    reasoning={msg.reasoning}
                                    toolCalls={msg.toolCalls}
                                    isLatestAssistantMessage={idx === messages.length - 1}
                                    aiMode={aiMode}
                                    isStreaming={isColumnStreaming}
                                  />
                                )}
                              </div>

                              {/* Side-by-Side Performance Metrics Footer */}
                              <div className="px-4 py-2.5 border-t border-[#212126] bg-[#0e0e13] grid grid-cols-3 gap-3 font-mono tabular-nums text-[11px]">
                                <div>
                                  <div className="text-gray-500 flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    <span>Latency</span>
                                  </div>
                                  <div className="text-gray-200 font-semibold mt-0.5 flex items-center gap-1.5">
                                    <span>{isColumnStreaming ? "..." : formatLatency(msg.latencyMs)}</span>
                                    {isFastest && <span className="text-emerald-400 text-[10px]">Faster</span>}
                                  </div>
                                </div>

                                <div>
                                  <div className="text-gray-500 flex items-center gap-1">
                                    <Layers className="w-3 h-3" />
                                    <span>Tokens</span>
                                  </div>
                                  <div className="text-gray-200 font-semibold mt-0.5">
                                    {msg.tokens ? `${msg.tokens.total.toLocaleString()} tok` : isColumnStreaming ? "..." : "--"}
                                  </div>
                                  {msg.tokens && (
                                    <div className="text-[10px] text-gray-500">
                                      In {msg.tokens.input} · Out {msg.tokens.output}
                                    </div>
                                  )}
                                </div>

                                <div>
                                  <div className="text-gray-500 flex items-center gap-1">
                                    <Coins className="w-3 h-3" />
                                    <span>Token Cost</span>
                                  </div>
                                  <div className="text-gray-200 font-semibold mt-0.5 flex items-center gap-1.5">
                                    <span>{isColumnStreaming ? "..." : formatCost(msg.cost)}</span>
                                    {isCheapest && <span className="text-emerald-400 text-[10px]">Lower</span>}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                // Single standard message rendering
                const { msg, idx } = block;
                if (msg.role === "system") {
                  return (
                    <div key={idx} className="flex justify-center my-3 font-sans animate-fade-in">
                      <div className="flex items-center gap-2.5 px-4 py-2.5 bg-zinc-900/80 border border-zinc-800/80 text-xs text-zinc-300 shadow-md">
                        <span className="text-gray-300 text-sm">[+]</span>
                        <span className="font-medium tracking-wide">{msg.content}</span>
                      </div>
                    </div>
                  );
                }

                if (msg.role === "user") {
                  return (
                    <div key={idx} className="flex justify-end font-sans">
                      <div className="max-w-[85%] bg-white/5 border border-white/10 px-5 py-3 rounded-[20px] rounded-tr-[4px] text-gray-100 shadow-xl backdrop-blur-md">
                        <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                      </div>
                    </div>
                  );
                }

                // If assistant message is completely empty and not a streaming comparison column, don't render the box yet
                if (msg.role === "assistant" && !msg.content && !msg.reasoning && !msg.toolCalls && !msg.agentTask && !msg.error) {
                  return null;
                }

                const isHighEffort = effortLevel === "high" || effortLevel === "max";
                const isDeepMode = aiMode === "deep" || aiMode === "agent" || aiMode === "swarm" || aiMode === "research";

                let glowClass = "";
                if (isHighEffort && isDeepMode) glowClass = "bg-mesh-glow-strong";
                else if (isHighEffort || isDeepMode) glowClass = "bg-mesh-glow";

                return (
                  <div
                    key={msg.id}
                    className={`border rounded-[24px] rounded-tl-[4px] p-5 shadow-2xl relative overflow-hidden transition-all duration-500 ${
                      msg.error
                        ? "border-red-500/30 bg-red-500/5 text-red-100 font-sans"
                        : glowClass
                          ? `${glowClass} border-[#312e81]/40`
                          : "border-[#212126] bg-[#141419] font-sans"
                    }`}
                  >
                    {/* Model information banner */}
                    <div className="flex items-center justify-between border-b border-[#212126]/50 pb-1.5 mb-2">
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs opacity-70">{getModelLogo(msg.modelId)}</span>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[10px] text-gray-400 uppercase tracking-tight">
                              {getModelDisplayName(msg.modelId)}
                            </span>
                            <span className="text-[9px] text-gray-600">
                              {msg.timestamp}
                            </span>
                            {typeof msg.latencyMs === "number" && (
                              <span className="text-[10px] font-mono tabular-nums text-gray-500">
                                · {formatLatency(msg.latencyMs)}
                              </span>
                            )}
                            {typeof msg.cost === "number" && (
                              <span className="text-[10px] font-mono tabular-nums text-gray-500">
                                · {formatCost(msg.cost)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            copyTextToClipboard(msg.content);
                          }}
                          className="p-1 hover:bg-white/5 text-gray-500 hover:text-gray-300 transition-colors"
                          title="Copy message"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {msg.warning && (
                      <div className="p-2.5 mb-3 bg-amber-500/5 border border-amber-500/10 text-[10px] text-amber-300 flex items-start gap-1.5 leading-normal">
                        <Info className="w-3.5 h-3.5 flex-shrink-0 text-amber-400 mt-0.5" />
                        <span>{msg.warning}</span>
                      </div>
                    )}

                    {!msg.error && msg.fallbackTriggered && (
                      <div className="flex flex-wrap gap-1.5 mb-3 font-sans">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[10px] font-bold">
                          <GitBranch className="w-3 h-3" />
                          Auto-Failover: {msg.routingReason || "Switched Model"}
                        </span>
                      </div>
                    )}

                    {msg.error ? (
                      <div className="space-y-2 text-xs font-sans">
                        <span className="text-red-400 font-bold block">Routing Interruption</span>
                        <p className="text-gray-300 leading-normal">{msg.error}</p>
                      </div>
                    ) : (
                      <>
                        {msg.agentTask && (
                          <div className="border border-amber-500/20 overflow-hidden bg-[#15151b] mb-4 font-sans text-xs">
                            <div className="flex items-center justify-between px-3.5 py-2.5 bg-amber-500/10 border-b border-amber-500/20">
                              <div className="flex items-center gap-2">
                                <Sparkles className="w-4 h-4 text-amber-400 animate-pulse" />
                                <span className="font-bold text-amber-400">Autonomous Agent Workflow ({msg.agentTask.steps.length} Steps)</span>
                              </div>
                              <span className={`text-[9px] font-bold uppercase px-2 py-0.5 ${
                                msg.agentTask.status === "completed" ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/25" :
                                msg.agentTask.status === "running" ? "bg-amber-500/15 text-amber-400 border border-amber-500/25" :
                                "bg-gray-500/15 text-gray-400 border border-gray-500/25"
                              }`}>
                                {msg.agentTask.status === "completed" ? "Completed" :
                                 msg.agentTask.status === "running" ? "Running" : "Pending"}
                              </span>
                            </div>
                            <div className="p-3.5 space-y-3 bg-[#111116]/80">
                              {msg.agentTask.steps.map((step: any, index: number) => (
                                <div key={step.id} className="flex items-start gap-3 p-2.5 bg-[#16161f] border border-[#23232c]/60">
                                  <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold ${
                                    step.status === "completed" ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30" :
                                    step.status === "running" ? "bg-amber-500/20 text-amber-400 border border-amber-500/30 animate-spin" :
                                    step.status === "failed" ? "bg-red-500/20 text-red-400 border border-red-500/30" :
                                    "bg-gray-500/10 text-gray-500 border border-gray-500/20"
                                  }`}>
                                    {step.status === "completed" ? "✓" : step.status === "running" ? "⚙" : index + 1}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-gray-200 block text-[11px]">{step.description}</span>
                                      <span className="text-[10px] font-mono text-gray-400">
                                        {step.toolId}
                                      </span>
                                    </div>
                                    {step.output && (
                                      <details className="mt-2 text-[10px] font-mono text-gray-400 bg-[#0c0c10] rounded p-2 border border-[#1b1b22]/80">
                                        <summary className="cursor-pointer hover:text-gray-200 select-none text-gray-300 font-bold">
                                          View Tool Output
                                        </summary>
                                        <pre className="mt-2 overflow-x-auto max-h-36 whitespace-pre-wrap leading-relaxed text-gray-300">
                                          {typeof step.output === "object" ? JSON.stringify(step.output, null, 2) : String(step.output)}
                                        </pre>
                                      </details>
                                    )}
                                    {step.error && (
                                      <div className="mt-1.5 text-[10px] font-mono text-red-400 bg-red-500/10 border border-red-500/20 rounded p-1.5">
                                        Error: {step.error}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <RenderFormattedContent
                          content={msg.content}
                          reasoning={msg.reasoning}
                          toolCalls={msg.toolCalls}
                          isLatestAssistantMessage={idx === messages.length - 1 && msg.role === "assistant"}
                          aiMode={aiMode}
                          isStreaming={isSending && idx === messages.length - 1}
                        />

                        {(() => {
                          const filesCreatedInThisMessage = (msg.toolCalls || [])
                            .filter((tc: any) => tc.success && (tc.toolId === "file_write_tool" || tc.toolId === "file_patch_tool" || tc.toolId === "zip_create_tool"))
                            .map((tc: any) => {
                              const fileId = tc.output?.fileId || (tc.input?.path ? tc.input.path.split('/').pop() : null);
                              const cleanName = fileId ? fileId.replace(/^\d+-/, '') : (tc.input?.path ? tc.input.path.split('/').pop() : "file");
                              return {
                                id: fileId,
                                name: cleanName,
                                url: tc.output?.fileUrl || `/api/files/download/${fileId}`
                              };
                            })
                            .filter((f: any) => f.id);

                          const agentFilesCreated = msg.agentTask?.steps
                            ? msg.agentTask.steps
                                .filter((step: any) => step.status === "completed" && (step.toolId === "file_write_tool" || step.toolId === "file_patch_tool" || step.toolId === "zip_create_tool"))
                                .map((step: any) => {
                                  const fileId = step.output?.fileId || (step.input?.path ? step.input.path.split('/').pop() : null);
                                  const cleanName = fileId ? fileId.replace(/^\d+-/, '') : (step.input?.path ? step.input.path.split('/').pop() : "file");
                                  return {
                                    id: fileId,
                                    name: cleanName,
                                    url: step.output?.fileUrl || `/api/files/download/${fileId}`
                                  };
                                })
                                .filter((f: any) => f.id)
                            : [];

                          const matchedFiles = generatedFiles.filter(f => {
                            const isAlreadyDetected = [...filesCreatedInThisMessage, ...agentFilesCreated].some(created => created.id === f.id);
                            if (isAlreadyDetected) return false;
                            const lowercaseContent = msg.content.toLowerCase();
                            const lowercaseName = f.name.toLowerCase();
                            return lowercaseContent.includes(lowercaseName);
                          });

                          const allMessageFiles = [
                            ...filesCreatedInThisMessage,
                            ...agentFilesCreated,
                            ...matchedFiles.map(f => ({ id: f.id, name: f.name, url: f.url }))
                          ];

                          const uniqueMessageFiles = Array.from(new Map(allMessageFiles.map(item => [item.name, item])).values());

                          if (uniqueMessageFiles.length === 0) return null;

                          return (
                            <div className="mt-4 p-3.5 bg-[#14141d] border border-gray-700/50 space-y-2.5 font-sans">
                              <div className="flex items-center gap-2 text-xs font-bold text-gray-300 uppercase tracking-wider">
                                <FileText className="w-4 h-4 text-gray-300" />
                                <span>Generated Files ({uniqueMessageFiles.length})</span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {uniqueMessageFiles.map((file, fIdx) => (
                                  <div key={fIdx} className="flex items-center justify-between p-3 bg-[#0c0c10] border border-[#23232c]/60 hover:border-blue-500/30 transition group">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span className="text-xl shrink-0">📄</span>
                                      <div className="min-w-0">
                                        <span className="font-semibold text-xs text-gray-200 block truncate" title={file.name}>
                                          {file.name}
                                        </span>
                                        <span className="text-[9px] text-gray-500 block">
                                          Click to download
                                        </span>
                                      </div>
                                    </div>
                                    <a
                                      href={file.url}
                                      download={file.name}
                                      className="p-2 bg-gray-800/30 text-gray-300 hover:bg-gray-200 hover:text-gray-900 transition shadow-sm shrink-0 flex items-center justify-center"
                                      title={`Download ${file.name}`}
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </a>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })()}

                        {(idx === messages.length - 1 && msg.error) && (
                          <div className="mt-2 flex flex-wrap gap-1 pt-1.5 border-t border-[#212126]/30">
                            <button
                              onClick={() => {
                                onSendMessage(messages[messages.length - 2]?.content || "", routingMode, systemInstruction, aiMode, false, effortLevel, behaviorMode);
                              }}
                              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800/40 border border-zinc-700/50 text-gray-500 text-[8px] hover:bg-zinc-700 transition"
                            >
                              <Play className="w-2 h-2" />
                              <span>Retry</span>
                            </button>
                            <button
                              onClick={() => {
                                onSendMessage("", routingMode, systemInstruction, aiMode, true, effortLevel, behaviorMode);
                              }}
                              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800/40 border border-zinc-700/50 text-gray-500 text-[8px] hover:bg-zinc-700 transition"
                            >
                              <ChevronRight className="w-2 h-2" />
                              <span>Continue</span>
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              });
            })()}
          </div>
        )}

        {/* Streaming indicators during proxy wait */}
        {isSending && routingMode !== "parallel" && !messages.some(m => m.role === "assistant" && (m.content || m.reasoning || m.toolCalls || m.agentTask)) && (
          effortLevel === "low" ? (
            <SimpleSpinner modelId={activeModelIds[0]} />
          ) : (
            <AloThinkingSteps 
              modelId={activeModelIds[0]} 
              routingReason={routingMode === "best_match" ? "Alo Smart Router: Analyzing prompt to select the optimal model." : undefined} 
            />
          )
        )}

        {/* Scroll to bottom/previous button */}
        <div className="fixed bottom-24 right-8 z-[60] flex flex-col gap-2">
          {previousScrollTop !== null && !showScrollButton && (
            <button
              onClick={scrollToPrevious}
              className="w-10 h-10 rounded-full bg-gray-700 text-gray-100 shadow-2xl flex items-center justify-center hover:bg-gray-600 transition-all scale-in"
              title="Return to previous scroll position"
            >
              <ChevronUp className="w-5 h-5" />
            </button>
          )}
          {showScrollButton && (
            <button
              onClick={scrollToBottom}
              className="w-10 h-10 rounded-full bg-gray-200 text-gray-900 shadow-2xl flex items-center justify-center hover:bg-white transition-all scale-in"
              title="Scroll to bottom"
            >
              <ChevronDown className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>
      
      {/* Unified Input and Options Area */}
      <div className="p-4 border-t border-[#111115] bg-[#09090d] shrink-0" id="input-composer">
        <div className="max-w-4xl mx-auto animate-fade-in">
          {/* Side-by-Side Comparison Pair Bar (Visible when Compare Mode is active) */}
          {routingMode === "parallel" && (
            <div className="mb-2.5 p-2.5 bg-[#111116] border border-[#23232c] rounded-xl flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2 text-gray-300 font-semibold shrink-0">
                <Columns2 className="w-3.5 h-3.5 text-rose-400" />
                <span>Side-by-Side Compare</span>
              </div>

              <div className="flex flex-1 flex-wrap items-center gap-2 min-w-[240px]">
                <select
                  value={compareModelA}
                  onChange={(e) => {
                    const nextA = e.target.value;
                    onSetComparisonModels?.([nextA, compareModelB === nextA ? comparableModelOptions.find(o => o.id !== nextA)?.id || compareModelB : compareModelB]);
                  }}
                  aria-label="Comparison Model A"
                  className="flex-1 min-w-[140px] bg-[#0b0b0f] border border-[#252530] px-2.5 py-1.5 text-xs font-mono text-gray-200 focus:outline-none focus:border-rose-500/50 rounded-lg"
                >
                  {comparableModelOptions.map((opt) => (
                    <option key={`a-${opt.id}`} value={opt.id}>
                      A: {opt.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => onSetComparisonModels?.([compareModelB, compareModelA])}
                  className="p-1.5 bg-[#16161f] hover:bg-[#1e1e29] border border-[#262632] text-gray-400 hover:text-white rounded-lg transition cursor-pointer"
                  title="Swap Model A and Model B"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>

                <select
                  value={compareModelB}
                  onChange={(e) => {
                    const nextB = e.target.value;
                    onSetComparisonModels?.([compareModelA === nextB ? comparableModelOptions.find(o => o.id !== nextB)?.id || compareModelA : compareModelA, nextB]);
                  }}
                  aria-label="Comparison Model B"
                  className="flex-1 min-w-[140px] bg-[#0b0b0f] border border-[#252530] px-2.5 py-1.5 text-xs font-mono text-gray-200 focus:outline-none focus:border-rose-500/50 rounded-lg"
                >
                  {comparableModelOptions.map((opt) => (
                    <option key={`b-${opt.id}`} value={opt.id}>
                      B: {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleToggleSideBySideCompare}
                className="px-2.5 py-1 text-[11px] font-mono text-gray-400 hover:text-white border border-[#262632] hover:border-gray-600 rounded-lg transition cursor-pointer shrink-0"
              >
                Single Mode
              </button>
            </div>
          )}

          <form onSubmit={handleSend} className="relative flex flex-col bg-[#111116] border border-[#1f1f26] rounded-2xl p-2.5 focus-within:border-rose-500/30 focus-within:ring-1 focus-within:ring-rose-500/10 transition-all shadow-xl">
            
            {/* Visual Slash Command suggestion popup */}
            {inputText.startsWith("/") && !inputText.includes(" ") && (
              <div className="absolute bottom-full left-0 right-0 mb-2 bg-[#111115] border border-[#1f1f26] rounded-2xl shadow-2xl p-1.5 z-[100] max-h-48 overflow-y-auto space-y-0.5 animate-fade-in font-sans">
                <div className="text-[10px] text-gray-500 font-semibold px-2.5 py-1 uppercase tracking-wider border-b border-[#1f1f26] mb-1">
                  Slash Command Suggestions
                </div>
                {[
                  { cmd: "/search", desc: "Web Search Engine", placeholder: "/search react 19", icon: <Search className="w-3.5 h-3.5 text-gray-300" /> },
                  { cmd: "/deep", desc: "Deep Reasoning Chain", placeholder: "/deep quantum", icon: <Sparkles className="w-3.5 h-3.5 text-rose-400" /> },
                  { cmd: "/code", desc: "Run Code in Sandbox", placeholder: "/code console.log()", icon: <Terminal className="w-3.5 h-3.5 text-rose-400" /> },
                  { cmd: "/analyze", desc: "Analyze Attached Files", placeholder: "/analyze bug check", icon: <FileText className="w-3.5 h-3.5 text-rose-400" /> },
                  { cmd: "/clear", desc: "Clear Chat History", placeholder: "/clear", icon: <Trash2 className="w-3.5 h-3.5 text-rose-500" /> },
                  { cmd: "/help", desc: "Show Command Guide", placeholder: "/help", icon: <BookOpen className="w-3.5 h-3.5 text-rose-400" /> }
                ].map((item) => (
                  <button
                    key={item.cmd}
                    type="button"
                    onClick={() => setInputText(item.cmd + " ")}
                    className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs hover:bg-white/5 transition-all text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      {item.icon}
                      <span className="font-semibold text-gray-200">{item.cmd}</span>
                      <span className="text-gray-500 text-[10px]">{item.desc}</span>
                    </div>
                    <span className="text-[10px] text-gray-600 font-mono italic">{item.placeholder}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Message input area */}
            <div className="w-full">
              <textarea
                ref={textareaRef}
                rows={1}
                className="w-full bg-transparent border-0 p-1.5 text-gray-100 text-xs placeholder-gray-500 focus:outline-none focus:ring-0 font-sans resize-none scrollbar-none leading-relaxed"
                placeholder="Write a message or type '/' for commands..."
                value={inputText}
                onChange={(e) => {
                  setInputText(e.target.value);
                }}
                onKeyDown={handleKeyDown}
                disabled={isSending}
                style={{ height: "auto" }}
              />
            </div>

            {/* Bottom Actions and Controls Bar */}
            <div className="flex items-center justify-between border-t border-[#1f1f26]/30 pt-2 px-1">
              {/* Plus Actions Menu on the left */}
              <div className="relative flex items-center flex-wrap gap-1">
                <button
                  type="button"
                  title="Integrated Cognitive Tools"
                  onClick={() => setShowToolMenu(!showToolMenu)}
                  className={`p-2 rounded-xl flex items-center justify-center border transition-all shrink-0 ${
                    showToolMenu
                      ? "bg-rose-500/10 border-rose-500/20 text-rose-400"
                      : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:text-gray-100"
                  }`}
                >
                  <Plus className={`w-3.5 h-3.5 transition-transform duration-300 ${showToolMenu ? "rotate-45" : ""}`} />
                </button>

                <button
                  type="button"
                  onClick={handleVoiceInput}
                  className={`p-2 rounded-xl flex items-center justify-center border transition-all shrink-0 ${
                    isListening
                      ? "bg-rose-500/20 border-rose-500/40 text-rose-400 animate-pulse"
                      : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:text-gray-100"
                  }`}
                  title="Voice Input (Speech-to-Text)"
                >
                  {isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                </button>

                {/* Speech-to-Speech Auto-Speak Toggle + Language */}
                <button
                  type="button"
                  onClick={() => setAutoSpeak(!autoSpeak)}
                  className={`px-2 py-1.5 rounded-xl flex items-center gap-1 border text-[10px] font-mono transition-all shrink-0 ${
                    autoSpeak
                      ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                      : "bg-[#16161f] border-[#1f1f26] text-gray-500 hover:text-gray-200"
                  }`}
                  title="Voice-to-Voice Mode (Auto-speak Alo replies)"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">{autoSpeak ? "VOICE ON" : "TTS"}</span>
                </button>
                <select
                  value={voiceLang}
                  onChange={(e) => setVoiceLang(e.target.value as "en-US" | "bn-BD" | "tr-TR")}
                  className="bg-[#16161f] border border-[#1f1f26] text-[10px] font-mono text-gray-400 rounded-lg px-1.5 py-1.5 focus:outline-none hidden sm:block"
                  title="Voice recognition & TTS language"
                >
                  <option value="en-US">EN</option>
                  <option value="bn-BD">BN</option>
                  <option value="tr-TR">TR</option>
                </select>

                {/* Side-by-Side Compare Quick Toggle */}
                <button
                  type="button"
                  onClick={handleToggleSideBySideCompare}
                  className={`px-2.5 py-1.5 rounded-xl flex items-center gap-1.5 border text-[10px] font-mono uppercase tracking-wider transition-all shrink-0 cursor-pointer ${
                    routingMode === "parallel"
                      ? "bg-rose-500/15 border-rose-500/40 text-rose-300 font-semibold"
                      : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:text-gray-200"
                  }`}
                  title="Compare two active models side-by-side"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{routingMode === "parallel" ? "Comparing 2" : "Compare"}</span>
                </button>

                {/* Session System Prompt / Persona Quick Switcher */}
                <div className="relative shrink-0 flex items-center" ref={personaRef}>
                  <button
                    type="button"
                    onClick={() => setIsPersonaOpen((v) => !v)}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] tracking-wider border transition-all shrink-0 rounded-xl max-w-[140px] sm:max-w-[180px] cursor-pointer ${
                      isPersonaOpen
                        ? "bg-indigo-500/15 border-indigo-500/40 text-indigo-300"
                        : "text-zinc-400 bg-zinc-900/30 border-zinc-800/50 hover:bg-zinc-800/40 hover:text-indigo-300"
                    }`}
                    title="Switch or save system persona for this chat session"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span className="truncate font-mono uppercase">
                      {activePersonaTemplate ? activePersonaTemplate.title : "Custom Prompt"}
                    </span>
                  </button>

                  {isPersonaOpen && (
                    <div className="absolute bottom-11 left-0 w-80 max-h-[68vh] overflow-y-auto bg-[#111115]/95 backdrop-blur-md border border-[#1f1f26] rounded-2xl shadow-2xl p-3.5 z-50 space-y-3 font-sans text-gray-200">
                      <div className="flex items-center justify-between border-b border-[#1f1f26] pb-2">
                        <span className="text-[10px] font-bold text-indigo-300 uppercase tracking-widest font-mono">
                          Session System Prompt
                        </span>
                        {onOpenPromptLibrary && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsPersonaOpen(false);
                              onOpenPromptLibrary();
                            }}
                            className="text-[10px] font-mono text-gray-400 hover:text-white underline cursor-pointer"
                          >
                            Open Library
                          </button>
                        )}
                      </div>

                      <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
                        {systemPrompts.map((prompt) => {
                          const isCurrent =
                            activeSystemPromptId === prompt.id ||
                            systemInstruction.trim() === prompt.content.trim();
                          return (
                            <button
                              key={prompt.id}
                              type="button"
                              onClick={() => {
                                onApplySystemPrompt?.(prompt);
                                setIsPersonaOpen(false);
                              }}
                              className={`w-full p-2 rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                                isCurrent
                                  ? "bg-indigo-500/10 border-indigo-500/35 text-indigo-200"
                                  : "bg-[#16161f] border-[#1f1f26] text-gray-300 hover:bg-[#1c1c26]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold truncate">{prompt.title}</div>
                                <div className="text-[10px] font-mono text-gray-500 truncate">
                                  {prompt.category} · {prompt.description}
                                </div>
                              </div>
                              {isCurrent && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>

                      <div className="space-y-1.5 pt-2 border-t border-[#1f1f26]">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-mono text-gray-400 uppercase">Active Instruction</span>
                          {onSaveSystemPrompt && (
                            <button
                              type="button"
                              onClick={() => setShowQuickSaveForm((s) => !s)}
                              className="text-[10px] font-mono text-indigo-400 hover:text-indigo-300 cursor-pointer"
                            >
                              {showQuickSaveForm ? "Cancel Save" : "+ Save to Library"}
                            </button>
                          )}
                        </div>
                        <textarea
                          rows={3}
                          value={systemInstruction}
                          onChange={(e) => onUpdateSystemInstruction(e.target.value)}
                          className="w-full bg-[#0b0b0f] border border-[#24242f] rounded-lg p-2 text-[11px] font-mono text-gray-200 focus:outline-none focus:border-indigo-500/60 resize-y"
                        />

                        {showQuickSaveForm && onSaveSystemPrompt && (
                          <div className="flex gap-1.5 pt-1">
                            <input
                              type="text"
                              value={quickPromptTitle}
                              onChange={(e) => setQuickPromptTitle(e.target.value)}
                              placeholder="Name this persona..."
                              className="flex-1 bg-[#0b0b0f] border border-[#24242f] rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-indigo-500"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                if (!quickPromptTitle.trim() || !systemInstruction.trim()) return;
                                onSaveSystemPrompt({
                                  title: quickPromptTitle.trim(),
                                  description: "Saved from Chat session",
                                  content: systemInstruction.trim(),
                                  category: "Custom"
                                });
                                setQuickPromptTitle("");
                                setShowQuickSaveForm(false);
                              }}
                              className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg transition cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Model select trigger inside chat input toolbar */}
                <div className="h-4 w-[1px] bg-[#1f1f26] mx-1" />
                <div className="relative shrink-0 flex items-center h-full font-mono">
                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen(!isSettingsOpen)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] uppercase tracking-wider text-zinc-400 bg-zinc-900/30 border border-zinc-800/50 hover:bg-zinc-800/40 hover:text-rose-400 focus:outline-none focus:border-rose-500/30 transition-all shrink-0 rounded-xl max-w-[130px] sm:max-w-[180px] md:max-w-[220px]"
                  >
                    <Cpu className="w-3.5 h-3.5 text-rose-500/70 shrink-0" />
                    <span className="truncate flex-1 text-left font-semibold">
                      {selectedModelType === "cascade" || routingMode === "open_cascade"
                        ? "CASCADE (FREE→PAID)"
                        : selectedModelType === "auto"
                          ? "AUTO"
                          : selectedModelType === "hybrid"
                            ? "COMPARE (A vs B)"
                            : `${(models?.find(m => m.id === selectedModelType)?.displayName || selectedModelType).split('/').pop()?.toUpperCase()}`}
                    </span>
                    <span className="text-zinc-600 text-[8px] shrink-0">▼</span>
                  </button>

                  {/* Popover Settings Panel */}
                  {isSettingsOpen && (
                    <div
                      ref={settingsRef}
                      className="absolute bottom-11 left-0 w-80 max-h-[70vh] overflow-y-auto scrollbar-thin scrollbar-thumb-gray-800 scrollbar-track-transparent bg-[#111115]/95 backdrop-blur-md border border-[#1f1f26] rounded-2xl shadow-2xl p-4 z-50 space-y-4 font-sans animate-fade-in text-gray-200"
                    >
                      <div className="flex items-center justify-between border-b border-[#1f1f26] pb-2.5">
                        <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest font-mono">Cognitive Core & Model Config</span>
                        <button
                          type="button"
                          onClick={() => setIsSettingsOpen(false)}
                          className="px-2.5 py-1 rounded bg-zinc-900/60 border border-zinc-800 text-gray-400 hover:text-white hover:bg-rose-500/10 hover:border-rose-500/20 transition-all text-[8px] font-bold uppercase tracking-wider font-mono"
                        >
                          Close
                        </button>
                      </div>

                      <div className="space-y-3 pt-1 font-sans">
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => { 
                              setSelectedModelType("auto"); 
                              setExpandedProvider(null);
                              onChangeRoutingMode("best_match");
                            }}
                            className={`p-2.5 rounded-xl border text-left transition-all ${
                              selectedModelType === "auto"
                                ? "bg-rose-500/5 border-rose-500/25 text-rose-400"
                                : "bg-[#16161f] border-[#1f1f26] text-gray-500 hover:bg-[#1c1c25] hover:text-gray-200"
                            }`}
                          >
                            <div className="text-[11px] font-bold flex items-center gap-1.5">
                              <Zap className="w-3 h-3" />
                              Auto Router
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => { 
                              setSelectedModelType("hybrid"); 
                              setExpandedProvider(null);
                              if (activeModelIds.length < 2) {
                                onSetComparisonModels?.([compareModelA, compareModelB]);
                              }
                              onChangeRoutingMode("parallel");
                            }}
                            className={`p-2.5 rounded-xl border text-left transition-all ${
                              selectedModelType === "hybrid" || routingMode === "parallel"
                                ? "bg-rose-500/10 border-rose-500/35 text-rose-300"
                                : "bg-[#16161f] border-[#1f1f26] text-gray-500 hover:bg-[#1c1c25] hover:text-gray-200"
                            }`}
                          >
                            <div className="text-[11px] font-bold flex items-center gap-1.5">
                              <Columns2 className="w-3 h-3" />
                              Side-by-Side
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedModelType("cascade");
                              setExpandedProvider(null);
                              onChangeRoutingMode("open_cascade");
                            }}
                            className={`col-span-2 p-2.5 rounded-xl border text-left transition-all flex items-center justify-between ${
                              selectedModelType === "cascade" || routingMode === "open_cascade"
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:bg-[#1c1c25] hover:text-gray-200"
                            }`}
                          >
                            <div>
                              <div className="text-[11px] font-bold flex items-center gap-1.5">
                                <GitBranch className="w-3 h-3" />
                                Free → Paid Open Cascade
                              </div>
                              <div className="text-[9px] text-gray-500 mt-0.5">
                                Auto-switches when free model hits limit
                              </div>
                            </div>
                            {onOpenRoutingHub && (
                              <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIsSettingsOpen(false);
                                  onOpenRoutingHub();
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.stopPropagation();
                                    setIsSettingsOpen(false);
                                    onOpenRoutingHub();
                                  }
                                }}
                                className="text-[9px] font-mono px-2 py-1 rounded bg-black/40 border border-white/10 text-gray-300 hover:text-white"
                              >
                                Queue
                              </span>
                            )}
                          </button>
                        </div>

                        {/* Custom / Free GPU Providers inside Model Selector */}
                        {customProviders && customProviders.length > 0 && (
                          <div className="space-y-1.5 pt-1 border-t border-[#1f1f26]">
                            <div className="flex items-center justify-between">
                              <span className="text-[9px] font-mono font-bold text-rose-400 uppercase tracking-wider">
                                Custom GPU Servers
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setIsSettingsOpen(false);
                                  onOpenCustomSettings?.();
                                }}
                                className="text-[9px] text-gray-400 hover:text-white underline"
                              >
                                Configure
                              </button>
                            </div>
                            {customProviders.map((cp) => {
                              const cpModels = Array.from(
                                new Set([
                                  ...(cp.modelIds || []),
                                  ...(cp.fetchedModels || []),
                                  ...(cp.modelId ? [cp.modelId] : [])
                                ])
                              ).filter(Boolean);

                              return cpModels.map((cm) => (
                                <button
                                  key={`${cp.id}-${cm}`}
                                  type="button"
                                  onClick={() => {
                                    onActivateCustomProvider?.(cp.id);
                                    setSelectedModelType(cm);
                                    onSelectModel?.(cm);
                                    onChangeRoutingMode("manuel");
                                    setIsSettingsOpen(false);
                                  }}
                                  className={`w-full p-2 rounded-xl border text-left transition-all flex items-center justify-between ${
                                    cp.isActive && selectedModelType === cm
                                      ? "bg-rose-500/10 border-rose-500/30 text-rose-300 font-bold"
                                      : "bg-[#16161f] border-[#1f1f26] text-gray-300 hover:bg-[#1c1c25]"
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="text-[10px] font-mono truncate">{cm}</div>
                                    <div className="text-[8px] text-gray-500">{cp.name} ({cp.apiFormat || "openai-compatible"})</div>
                                  </div>
                                  <span className="text-[8px] bg-indigo-500/15 text-indigo-300 px-1.5 py-0.5 rounded font-mono shrink-0">
                                    GPU
                                  </span>
                                </button>
                              ));
                            })}
                          </div>
                        )}

                        {onOpenCustomSettings && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsSettingsOpen(false);
                              onOpenCustomSettings();
                            }}
                            className="w-full py-2 px-3 rounded-xl border border-dashed border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10 text-rose-300 text-[10px] font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition"
                          >
                            <Plus className="w-3 h-3" /> Plug Free / Cloud GPU Server
                          </button>
                        )}

                        {providers?.filter(p => p.hasKey).map(p => {
                          const isActiveModel = models?.find(m => m.provider === p.id && m.id === selectedModelType);
                          return (
                            <div key={p.id} className="col-span-2">
                              <button
                                type="button"
                                onClick={() => setExpandedProvider(expandedProvider === p.id ? null : p.id)}
                                className={`w-full p-2.5 rounded-xl border text-left transition-all ${
                                  expandedProvider === p.id || isActiveModel
                                    ? "bg-[#16161f] border-rose-500/20 text-rose-400"
                                    : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:bg-[#1c1c25] hover:text-gray-200"
                                }`}
                              >
                                <div className="text-[11px] font-semibold flex items-center gap-2">
                                  <span>{p.logo}</span>
                                  <span className="flex-1 text-left">{p.name}</span>
                                  {isActiveModel && (
                                    <span className="text-[8px] bg-rose-500/10 text-rose-400 px-1.5 py-0.5 rounded-full border border-rose-500/20 font-bold uppercase tracking-tighter">
                                      {isActiveModel.displayName.split('/').pop()}
                                    </span>
                                  )}
                                </div>
                              </button>
                              
                              {expandedProvider === p.id && (
                                <div className="grid grid-cols-1 gap-1 mt-1.5 pl-2 border-l border-[#1f1f26] ml-2">
                                  {models?.filter(m => m.provider === p.id && (!freeOnly || m.isFree)).map((m, idx) => (
                                    <button
                                      key={`${p.id}-${m.id}-${idx}`}
                                      type="button"
                                      onClick={() => { 
                                        setSelectedModelType(m.id); 
                                        if(onSelectModel) onSelectModel(m.id); 
                                        onChangeRoutingMode("manuel");
                                      }}
                                      className={`p-1.5 px-2 rounded-xl border text-left transition-all ${
                                        selectedModelType === m.id
                                          ? "bg-rose-500/5 border-rose-500/25 text-rose-400 font-bold"
                                          : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:bg-[#1c1c25] hover:text-gray-200"
                                      }`}
                                    >
                                      <div className="text-[10px] font-medium flex items-center justify-between">
                                        <span>{m.displayName}</span>
                                        {m.isFree && (
                                          <span className="text-[8px] bg-emerald-500/10 text-emerald-400 px-1 rounded uppercase font-bold tracking-tighter border border-emerald-500/20 shrink-0 font-sans">Free</span>
                                        )}
                                      </div>
                                    </button>
                                  ))}
                                  {(models?.filter(m => m.provider === p.id).length || 0) === 0 && (
                                    <div className="text-[10px] text-gray-500 p-1 font-sans">No models found. Check your API key.</div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Popover Tool Menu */}
                {showToolMenu && (
                  <div
                    ref={toolMenuRef}
                    className="absolute bottom-11 left-0 w-52 bg-[#111115] border border-[#1f1f26] rounded-xl shadow-2xl p-1.5 z-50 space-y-0.5 font-sans animate-fade-in text-gray-200"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        triggerFileInput();
                        setShowToolMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-white/5 text-gray-300 hover:text-gray-100 transition-all text-left"
                    >
                      <Paperclip className="w-3.5 h-3.5 text-gray-400" />
                      <span>Attach File</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setWebResearchEnabled(!webResearchEnabled);
                        setShowToolMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-white/5 transition-all text-left ${
                        webResearchEnabled ? "text-rose-400 font-semibold" : "text-gray-300 hover:text-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Globe className="w-3.5 h-3.5 text-rose-400" />
                        <span>Web Search Engine</span>
                      </div>
                      <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold ${
                        webResearchEnabled ? "bg-rose-500/10 text-rose-400 border border-rose-500/20" : "bg-gray-800 text-gray-500"
                      }`}>
                        {webResearchEnabled ? "ON" : "OFF"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setInputText("/image ");
                        setShowToolMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-white/5 text-gray-300 hover:text-gray-100 transition-all text-left"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                      <span>Synthesize Image</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDeepThinkEnabled(!deepThinkEnabled);
                        setShowToolMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs hover:bg-white/5 transition-all text-left ${
                        deepThinkEnabled ? "text-rose-400 font-semibold" : "text-gray-300 hover:text-gray-100"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Brain className="w-3.5 h-3.5 text-rose-400" />
                        <span>Deep Reasoning</span>
                      </div>
                      <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold ${
                        deepThinkEnabled ? "bg-rose-500/10 text-rose-400 border border-rose-500/20" : "bg-gray-800 text-gray-500"
                      }`}>
                        {deepThinkEnabled ? "ON" : "OFF"}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Send action button */}
              <div className="flex items-center gap-2">
                <button
                  type={isSending ? "button" : "submit"}
                  onClick={isSending ? onAbort : undefined}
                  disabled={(!isSending && !inputText.trim() && (!files || files.length === 0))}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                    isSending 
                      ? "bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20" 
                      : (!inputText.trim() && (!files || files.length === 0))
                        ? "text-gray-500 cursor-not-allowed bg-transparent"
                        : "bg-rose-500 text-white hover:bg-rose-600 active:scale-95 cursor-pointer shadow-md shadow-rose-500/10"
                  }`}
                >
                  {isSending ? (
                    <>
                      <div className="w-3 h-3 border-2 border-rose-400 border-t-transparent rounded-full animate-spin" />
                      <span>Stop</span>
                    </>
                  ) : (
                    <>
                      <span>Send</span>
                      <Send className="w-3 h-3" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Portaled settings panel inside the portal target */}
            {portalTarget && createPortal(
              <div className="flex items-center gap-3 h-full">
                {/* Outputs Button */}
                <button
                  type="button"
                  onClick={() => {
                    setShowOutputsPanel(!showOutputsPanel);
                    fetchGeneratedFiles();
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition-all text-[11px] font-semibold relative ${
                    showOutputsPanel 
                      ? "bg-rose-500/10 border-rose-500/25 text-rose-400" 
                      : "bg-[#16161f] border-[#1f1f26] text-gray-400 hover:text-gray-200"
                  }`}
                  title="Generated Files Repository"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Files</span>
                  {generatedFiles.length > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 text-[8px] font-bold bg-rose-500 text-white rounded-full leading-none shadow-sm">
                      {generatedFiles.length}
                    </span>
                  )}
                </button>
                
                {/* Diagnostics Toggle */}
                <button
                  type="button"
                  onClick={onToggleDiagnostics}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition-all text-[11px] font-semibold bg-[#16161f] border-[#1f1f26] text-gray-400 hover:text-rose-400 hover:border-rose-500/25"
                  title="Cognitive Diagnostics Panel"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Diagnostics</span>
                </button>

                <SystemNotificationCenter />
              </div>,
              portalTarget
            )}
          </form>

        {/* Display active uploaded files as chips under the message input */}
        {files && files.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3 animate-fade-in">
            {files.map(f => (
              <span key={f.id} className="inline-flex items-center gap-1.5 px-2.5 py-1  bg-[#191922] border border-[#262630] text-[11px] text-gray-300 hover:border-gray-600 transition-all">
                <span className="text-gray-300">[+]</span>
                <span className="font-medium truncate max-w-[120px]">{f.name}</span>
                <button 
                  type="button" 
                  onClick={() => onRemoveFile(f.id)} 
                  className="ml-1 hover:text-red-400 font-bold text-gray-500 transition-colors"
                  title="Remove file"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div> {/* closing of max-w-4xl mx-auto */}
    </div> {/* closing of input composer div */}
  </div> {/* closing of the inner flex-1 flex flex-col for the chat content (Wrapper B) */}

    {/* Sliding Outputs Panel */}
    {showOutputsPanel && (
      <div className="w-80 h-full border-l border-[#1b1b22] bg-[#111115] flex flex-col shrink-0 z-50 animate-in slide-in-from-right duration-300 relative font-sans">
        {/* Outputs Header */}
        <div className="h-14 px-4 border-b border-[#1b1b22] flex items-center justify-between shrink-0 bg-[#0e0e11]">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-gray-300" />
            <span className="font-bold text-xs text-gray-100 uppercase tracking-wider">File Vault ({generatedFiles.length})</span>
          </div>
          <button
            onClick={() => setShowOutputsPanel(false)}
            className="p-1 rounded hover:bg-[#1b1b22] text-gray-500 hover:text-gray-100 transition"
          >
            ✕
          </button>
        </div>
        {/* Outputs list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {generatedFiles.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 text-gray-500">
              <span className="text-3xl mb-3">📁</span>
              <p className="text-xs font-medium text-gray-400">No files generated yet</p>
              <p className="text-[10px] text-gray-600 mt-1 max-w-[180px]">Ask Alo to generate files or export code bundles.</p>
            </div>
          ) : (
            generatedFiles.map((file) => {
              const extension = file.name.split('.').pop()?.toLowerCase();
              let icon = "📄";
              if (["zip", "7z", "tar", "gz"].includes(extension || "")) icon = "📦";
              else if (["xlsx", "xls", "csv"].includes(extension || "")) icon = "📊";
              else if (["docx", "doc"].includes(extension || "")) icon = "📝";
              else if (["pdf"].includes(extension || "")) icon = "📕";
              else if (["js", "ts", "py", "json", "html", "css"].includes(extension || "")) icon = "💻";

              return (
                <div key={file.id} className="p-3  bg-[#15151c] border border-[#23232c] hover:border-gray-700/50 transition flex flex-col gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="text-xl shrink-0 mt-0.5">{icon}</span>
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-xs text-gray-200 block truncate" title={file.name}>
                        {file.name}
                      </span>
                      <span className="text-[9px] text-gray-500 block mt-0.5">
                        {new Date(file.createdAt).toLocaleString("en-US", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })} • {(file.size / 1024).toFixed(1)} KB
                      </span>
                    </div>
                  </div>
                  <div className="flex gap-2 border-t border-[#1e1e26] pt-2">
                    <a
                      href={file.url}
                      download={file.name}
                      className="flex-1 py-1 px-2.5 rounded bg-gray-200/15 hover:bg-gray-200 hover:text-gray-900 text-gray-300 font-bold text-[10px] transition flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download</span>
                    </a>
                    <button
                      onClick={() => deleteGeneratedFile(file.id)}
                      className="p-1 px-2 rounded bg-red-600/10 hover:bg-red-600 text-red-400 hover:text-gray-100 text-[10px] transition"
                      title="Delete file"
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
    )}
  </div>
</div>
  );
}
