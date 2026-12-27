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
  comparisonGroupId?: string;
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
  systemInstruction?: string;
  systemPromptId?: string;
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
  /**
   * TRANSIENT ONLY — never persisted. The key is pushed straight into the
   * server-side vault on save (POST /api/credentials) and stripped by
   * `serializeCustomProviders()` before any storage write. Chat requests
   * reference the provider by `id`; the server resolves the secret.
   */
  apiKey?: string;
  /** True when the server-side vault holds a key for this provider. */
  hasKey?: boolean;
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

// === ALO Unified API Gateway + Multi-Account + Smart Combos + Quota Ledger ===

export type ServiceKind =
  | "chat"
  | "image"
  | "video"
  | "vision"
  | "tts"
  | "stt"
  | "embeddings"
  | "web_search"
  | "web_fetch";

export type AloKeyScope =
  | "chat"
  | "combos"
  | "image"
  | "video"
  | "audio"
  | "embeddings"
  | "tools"
  | "admin";

export type AloStableAlias =
  | "alo-auto"
  | "alo-free"
  | "alo-coding"
  | "alo-reasoning"
  | "alo-fast"
  | "alo-image"
  | "alo-video"
  | "alo-audio"
  | "alo-local";

export interface AloApiKey {
  id: string;
  name: string;
  appLabel: string;
  projectScope?: string;
  keyPreview: string; // e.g. alo-live-...a9f2
  scopes: AloKeyScope[];
  allowedModels?: string[]; // Optional model/alias allowlist
  rpmLimit: number;
  dailyTokenQuota: number;
  usedTokensToday: number;
  /** UTC day ("YYYY-MM-DD") the usedTokensToday counter belongs to; stale values reset. */
  usageDayKey?: string;
  budgetLimitUsd?: number;
  spentUsd?: number;
  requestsCount: number;
  isActive: boolean;
  revokedAt?: string;
  createdAt: string;
  lastUsedAt?: string;
}

export type AccountAuthType = "api_key" | "oauth_proxy" | "keyless" | "custom_gpu";

export type AccountRotationStrategy =
  | "round_robin"
  | "least_used"
  | "priority_failover"
  | "weighted";

export type AccountHealthStatus =
  | "healthy"
  | "degraded"
  | "unhealthy"
  | "needs_reauth"
  | "unverified";

export interface ConfirmedProviderQuota {
  exposure: "provider_reported" | "rate_limit_headers" | "unexposed";
  remainingCreditsUsd?: number;
  limitUsd?: number;
  usedUsd?: number;
  isFreeTier?: boolean;
  rpmLimit?: number;
  rpmRemaining?: number;
  tpmLimit?: number;
  tpmRemaining?: number;
  resetAt?: string;
  rawNote?: string;
}

/** Token-budget window for a provider account in the rotation loop. */
export type QuotaWindowKind = "day" | "week" | "month";

export interface ProviderAccount {
  id: string;
  provider: ProviderId;
  label: string;
  authType: AccountAuthType;
  keyPreview: string;
  baseUrl?: string;
  priority: number; // Lower number = higher priority
  weight: number; // Used in weighted strategy
  proxyPoolId?: string;
  rpmLimit: number;
  dailyTokenQuota: number;
  usedTokensToday: number;
  /** UTC day ("YYYY-MM-DD") the usedTokensToday counter belongs to; stale values reset. */
  usageDayKey?: string;
  /**
   * Optional longer-window token budget (weekly/monthly free-tier caps).
   * When set, candidate selection skips the account once the window budget
   * is exhausted and the rotation loop moves on to the next account or
   * provider; the counter rolls lazily at the window boundary. Independent
   * of — and enforced in addition to — the daily quota above.
   */
  quotaWindow?: QuotaWindowKind;
  /** Token budget for the quota window (effective when quotaWindow is set). */
  windowTokenQuota?: number;
  /** Tokens consumed inside the current window. */
  usedTokensInWindow?: number;
  /** Window identity: day "YYYY-MM-DD", ISO week "YYYY-Www", month "YYYY-MM". */
  usageWindowKey?: string;
  /** ISO timestamp when the current window ends (informational; derived). */
  windowResetsAt?: string;
  requestsToday: number;
  successCount: number;
  errorCount: number;
  consecutiveErrors: number;
  cooldownUntil?: number;
  lastError?: string;
  lastUsedAt?: string;
  healthStatus?: AccountHealthStatus;
  lastVerifiedAt?: string;
  expiresAt?: string;
  needsReauth?: boolean;
  disabledReason?: string;
  discoveredModels?: string[];
  providerQuota?: ConfirmedProviderQuota;
  isActive: boolean;
  createdAt: string;
  /** Last credential/config rotation or edit. Additive field; absent on legacy records. */
  updatedAt?: string;
}

export type ProviderCapability =
  | "chat"
  | "reasoning"
  | "coding"
  | "vision"
  | "embeddings"
  | "image"
  | "video"
  | "tts"
  | "stt"
  | "translation"
  | "web_search"
  | "web_fetch"
  | "local";

export type ProviderCategory =
  | "commercial"
  | "free_tier"
  | "coding_router"
  | "local_gpu"
  | "media_voice"
  | "search_translation"
  | "custom_plugin";

export interface ProviderRegistryEntry {
  id: string;
  name: string;
  category: ProviderCategory;
  adapterType:
    | "google_native"
    | "anthropic_messages"
    | "openai_compatible"
    | "ollama"
    | "custom_plugin";
  defaultBaseUrl: string;
  modelsEndpoint?: string;
  authMethods: AccountAuthType[];
  capabilities: ProviderCapability[];
  supportsOAuth: boolean;
  docsUrl?: string;
  officialRestrictions: string;
  freeTierSummary: string;
  quotaExposure: "provider_reported" | "rate_limit_headers" | "unexposed";
  isBuiltIn?: boolean;
  isEnabled: boolean;
  sampleModels: string[];
}

export type CompressionMode =
  | "off"
  | "rtk"
  | "caveman_lite"
  | "caveman_full"
  | "stacked";

export interface ComboTarget {
  provider: ProviderId;
  model: string;
  tier: "free" | "paid";
  accountId?: string; // Optional pin to specific account
  timeoutMs?: number;
}

export interface SmartCombo {
  id: string; // e.g. "alo-auto" or "alo/coding-free-cascade"
  name: string;
  description: string;
  serviceKind: ServiceKind;
  strategy: AccountRotationStrategy;
  compression: CompressionMode;
  loopGuard: boolean;
  allowPaidFallback: boolean;
  targets: ComboTarget[];
  isBuiltIn?: boolean;
  isStableAlias?: boolean;
  isActive: boolean;
  requestsCount: number;
  createdAt: string;
}

export interface AttemptTrace {
  provider: string;
  model: string;
  accountId?: string;
  accountLabel: string;
  status: "ok" | "error";
  statusCode?: number;
  detail?: string;
  latencyMs: number;
}

export interface QuotaLedgerEntry {
  id: string;
  timestamp: string;
  aloKeyId: string;
  aloKeyName: string;
  projectScope?: string;
  comboId?: string;
  provider: string;
  accountId?: string;
  accountLabel?: string;
  model: string;
  protocol: "openai" | "anthropic" | "gemini" | "playground";
  serviceKind: ServiceKind;
  status: "success" | "failover" | "error";
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  tokenSource: "provider_reported" | "estimated";
  tokensSaved: number;
  estimatedCostUsd: number;
  savedCostUsd: number;
  compressionMode: CompressionMode;
  failoverAttempts: number;
  attempts?: AttemptTrace[];
  errorMessage?: string;
}

export interface QuotaSummary {
  totalRequests: number;
  successfulRequests: number;
  failoverRequests: number;
  failedRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  providerReportedTokens: number;
  estimatedTokens: number;
  totalTokensSaved: number;
  totalEstimatedCostUsd: number;
  totalSavedCostUsd: number;
  avgLatencyMs: number;
}

export interface VideoJobRecord {
  id: string;
  status: "queued" | "processing" | "succeeded" | "failed";
  model: string;
  provider: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  videoUrl?: string;
  mimeType?: string;
  error?: string;
  operationName?: string;
}

export interface AdminAuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  actor: string;
  targetType: "provider" | "account" | "key" | "route" | "security" | "gateway" | "sandbox";
  targetId: string;
  summary: string;
  status: "ok" | "error";
  prevHash?: string;
  entryHash?: string;
}

export interface GatewayBackupInfo {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  accountsCount: number;
  keysCount: number;
}

export interface GatewaySecurityStatus {
  dataDir: string;
  storePath: string;
  storageDurable: boolean;
  masterKeySource: "env" | "file";
  masterKeyFingerprint: string;
  adminTokenEnabled: boolean;
  auditChainValid: boolean;
  auditTotalEntries: number;
  backups: GatewayBackupInfo[];
}

export interface ProxyPoolNode {
  id: string;
  name: string;
  url: string; // e.g. http://127.0.0.1:20128/v1 or socks5://...
  protocol: "http" | "https" | "socks5" | "gateway_sidecar";
  region: string;
  latencyMs?: number;
  healthy: boolean;
  lastCheckedAt?: string;
  isActive: boolean;
  /** Explicit operator opt-in allowing this proxy node to live on private/loopback space. Persisted so health probes apply the same policy as registration. */
  allowPrivate?: boolean;
}

export interface TunnelBridgeConfig {
  publicBaseUrl: string;
  tunnelProvider: "cloudflare" | "ngrok" | "nginx_ssl" | "local";
  mitmBridgeEnabled: boolean;
  mitmInterceptDomains: string[];
  cloudSyncEnabled: boolean;
  lastSyncedAt?: string;
  defaultRotationStrategy: AccountRotationStrategy;
  defaultCompression: CompressionMode;
  loopGuardEnabled: boolean;
}

export interface GatewayStateSnapshot {
  canonicalBaseUrl: string;
  providers: ProviderRegistryEntry[];
  keys: AloApiKey[];
  accounts: ProviderAccount[];
  combos: SmartCombo[];
  proxies: ProxyPoolNode[];
  tunnel: TunnelBridgeConfig;
  ledger: QuotaLedgerEntry[];
  auditLogs: AdminAuditLogEntry[];
  videoJobs: VideoJobRecord[];
  summary: QuotaSummary;
  securityStatus?: GatewaySecurityStatus;
  serviceKinds: Array<{
    kind: ServiceKind;
    endpoint: string;
    label: string;
    status: "online" | "translator";
  }>;
}




