export type ProviderId =
  | "openai"
  | "anthropic"
  | "deepseek"
  | "nvidia"
  | "groq"
  | "mistral"
  | "cohere"
  | "xai"
  | "openrouter"
  | "together"
  | "ollama"
  | "lmstudio"
  | "huggingface"
  | string; // Add string to allow fallback for any other providers

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  logo: string;
  apiKeyPlaceholder: string;
  apiKeyRegex?: string;
  hasKey: boolean;
  color: string;
}

export type ModelCategory = "text" | "code" | "vision" | "audio" | "embedding" | "image_gen";

export interface ModelCapabilities {
  functionCalling: boolean;
  vision: boolean;
  streaming: boolean;
  jsonMode: boolean;
}

export interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
  currency: string;
}

export interface ModelHealth {
  lastSuccess?: string;
  lastFailure?: string;
  consecutiveFailures: number;
  avgLatencyMs: number;
  successRate: number; // Percentage
}

export interface ModelInfo {
  id: string;
  provider: ProviderId;
  displayName: string;
  category: ModelCategory[];
  contextWindow: number; // in tokens
  maxOutputTokens: number;
  pricing: ModelPricing;
  isFree?: boolean;
  capabilities: ModelCapabilities;
  status: "active" | "inactive" | "deprecated" | "rate_limited";
  health: ModelHealth;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  modelId?: string; // Which model responded
  tokens?: {
    input: number;
    output: number;
    total: number;
  };
  cost?: number; // USD
  latencyMs?: number;
  reasoning?: string; // Thinking process (e.g. DeepSeek-R1 style)
  isStreaming?: boolean;
  error?: string;
  routingReason?: string;
  fallbackTriggered?: boolean;
  warning?: string;
  compactedHistory?: boolean;
  appliedParams?: {
    temperature: number;
    maxTokens: number;
    aiMode: string;
    effortLevel: string;
  };
  agentTask?: any; // To hold real-time AIAgentTask state
  toolCalls?: {
    toolId: string;
    toolName: string;
    input: any;
    output: any;
    success: boolean;
    latencyMs: number;
  }[];
}

export interface FileMetadata {
  id: string;
  name: string;
  size: number; // in bytes
  type: string;
  status: "queued" | "parsing" | "ready" | "error";
  content?: string;
  pageCount?: number;
  lineCount?: number;
  error?: string;
}

export interface CrewAgent {
  id: string;
  name: string;
  role: string;
  goal: string;
  backstory: string;
  tools: string[];
  status: "idle" | "thinking" | "executing" | "done" | "error";
  thoughts?: string;
}

export interface CrewTask {
  id: string;
  description: string;
  agentId: string;
  status: "pending" | "running" | "completed" | "failed";
  output?: string;
  logs: string[];
}

export interface ChatSession {
  id: string;
  name: string;
  messages: ChatMessage[];
  activeModelIds: string[];
  fileIds: string[];
  budgetLimit: number; // USD
  currentSpend: number; // USD
  createdAt: string;
}

// === FIM / Tab Completion Types ===
export interface FIMConfig {
  enabled: boolean;
  debounceMs: number;
  maxSuggestionLength: number;
  provider: string;
  model: string;
  temperature: number;
}

export interface FIMSuggestion {
  prefix: string;
  suffix: string;
  completion: string;
  language: string;
  confidence: number;
}

// === Inline Edit (Cmd+K) Types ===
export interface InlineEditRequest {
  selectedCode: string;
  instruction: string;
  language: string;
  filePath?: string;
  lineStart: number;
  lineEnd: number;
}

export interface InlineEditResult {
  original: string;
  suggested: string;
  explanation: string;
  accepted: boolean;
}

// === Codebase Semantic Indexing Types ===
export interface CodebaseChunk {
  id: string;
  filePath: string;
  content: string;
  startLine: number;
  endLine: number;
  language: string;
  embedding?: number[];
  score?: number;
}

export interface CodebaseIndex {
  projectId: string;
  lastIndexed: string;
  totalFiles: number;
  totalChunks: number;
}

export interface CodebaseSearchResult {
  chunks: CodebaseChunk[];
  query: string;
  totalResults: number;
}

// === Git Integration Types ===
export interface GitFile {
  path: string;
  status: 'M' | 'A' | 'D' | 'R' | '?' | 'U';
  oldPath?: string;
}

export interface GitStatus {
  branch: string;
  staged: GitFile[];
  unstaged: GitFile[];
  untracked: GitFile[];
  ahead: number;
  behind: number;
}

export interface GitCommit {
  hash: string;
  message: string;
  author: string;
  date: string;
  files: string[];
}

export interface GitDiff {
  filePath: string;
  additions: number;
  deletions: number;
  hunks: GitHunk[];
}

export interface GitHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: { type: '+' | '-' | ' '; content: string }[];
}

// === Project Rules Types ===
export type RuleTrigger = 'always' | 'auto' | 'agent_requested' | 'manual';

export interface ProjectRule {
  id: string;
  name: string;
  description: string;
  content: string;
  trigger: RuleTrigger;
  globPattern?: string;
  isActive: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface RulesConfig {
  globalRules: ProjectRule[];
  projectRules: ProjectRule[];
  activeRuleIds: string[];
}

// === Automation System Types ===
export type AutomationTriggerType = 'schedule' | 'file_change' | 'manual' | 'on_save' | 'on_commit';

export interface AutomationTrigger {
  type: AutomationTriggerType;
  cron?: string;
  watchPath?: string;
  branch?: string;
  filePattern?: string;
}

export interface AutomationAction {
  type: 'ai_task' | 'run_command' | 'send_notification';
  prompt?: string;
  model?: string;
  provider?: string;
  command?: string;
  message?: string;
}

export interface Automation {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  trigger: AutomationTrigger;
  actions: AutomationAction[];
  lastRun?: string;
  lastResult?: string;
  lastStatus?: 'success' | 'failed' | 'running';
  runCount: number;
  createdAt: string;
}

// === BugBot / Code Review Types ===
export type IssueCategory = 'bug' | 'security' | 'performance' | 'style' | 'suggestion';
export type IssueSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface CodeIssue {
  id: string;
  filePath: string;
  lineStart: number;
  lineEnd: number;
  category: IssueCategory;
  severity: IssueSeverity;
  title: string;
  description: string;
  suggestion?: string;
  fixedCode?: string;
  isFixed: boolean;
  isIgnored: boolean;
}

export interface ReviewResult {
  filePath: string;
  issues: CodeIssue[];
  score: number;
  summary: string;
  reviewedAt: string;
  model: string;
}

// === Prompt Library Types ===
export interface PromptTemplate {
  id: string;
  title: string;
  description: string;
  content: string;
  category: string;
  tags: string[];
  isBuiltIn: boolean;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

// === Session Export Types ===
export interface SessionExport {
  version: string;
  exportedAt: string;
  sessions: ChatSession[];
  rules?: ProjectRule[];
  automations?: Automation[];
  memory?: any;
}

// === Context Window Visualizer Types ===
export interface ContextWindowState {
  totalTokens: number;
  usedTokens: number;
  modelLimit: number;
  warningThreshold: number;
  breakdown: {
    systemPrompt: number;
    memory: number;
    rules: number;
    history: number;
    files: number;
    currentMessage: number;
  };
}

// === Local Folder Sync Types ===
export interface LocalFolderSync {
  isConnected: boolean;
  rootPath: string;
  lastSynced?: string;
  watchedFiles: string[];
}

export type CustomApiFormat = "openai-compatible" | "ollama-native" | "anthropic-compatible";

export interface CustomProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  modelIds?: string[]; // One per line custom model IDs; leave empty for auto-discovery
  apiFormat?: CustomApiFormat;
  contextWindow?: number; // Recommended >= 32768 for coding agents on T4 GPUs
  enableToolCalling?: boolean;
  enableWebServerTools?: boolean; // Mirrors ENABLE_WEB_SERVER_TOOLS=true proxy behavior
  fallbackModels?: string[]; // Cloud fallback model IDs if GPU session times out
  isActive: boolean;
  fetchedModels?: string[];
}

export type RoutingMode = "manuel" | "parallel" | "best_match" | "open_cascade";

export interface OpenRoutingConfig {
  freeModelsQueue: string[]; // Ordered free models tried first
  paidModelsQueue: string[]; // Ordered paid fallback models tried after free tier exhausts
  autoCascadeOnLimit: boolean; // Automatically move to next model on 429/402/error
  allowPaidFallback: boolean; // Allow cascading into paid models when all free models fail/exhaust
  preferFreeFirst: boolean; // Prioritize $0 models in smart routing
  useOpenRouterNativeFallback: boolean; // Forward models[] array to OpenRouter for server-side failover
}

