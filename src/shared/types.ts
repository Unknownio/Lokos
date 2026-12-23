/**
 * Types shared between the main process and the renderer.
 * Nothing in this file may reference Node or DOM APIs.
 */

export type ProviderKind =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'openrouter'
  | 'ollama'
  | 'lmstudio'
  | 'openai-compatible'

/** Where requests for a provider configuration actually go, derived from the resolved address. */
export type NetworkLocality = 'loopback' | 'lan' | 'public' | 'unknown'

/** Declared deployment class shown in the UI. */
export type ProviderLocality = 'local' | 'cloud'

export type ConnectionState = 'unknown' | 'ok' | 'error'

export interface ProviderConfigDTO {
  id: string
  kind: ProviderKind
  name: string
  baseUrl: string
  enabled: boolean
  timeoutMs: number
  defaultModel: string | null
  params: Record<string, unknown>
  /** True when an encrypted credential is stored. The key itself never leaves the main process. */
  hasApiKey: boolean
  locality: ProviderLocality
  status: ConnectionState
  statusMessage: string | null
  lastCheckedAt: number | null
  networkLocality: NetworkLocality
  createdAt: number
  updatedAt: number
}

export interface ProviderConfigInput {
  kind: ProviderKind
  name: string
  baseUrl: string
  enabled: boolean
  timeoutMs: number
  defaultModel: string | null
  params: Record<string, unknown>
  /**
   * undefined = leave stored key unchanged, null = remove key, string = replace key.
   * Travels renderer -> main once and is encrypted immediately.
   */
  apiKey?: string | null
}

export type Modality = 'text' | 'image' | 'audio' | 'video' | 'file' | 'embedding'

/** Capability flags. `null` means "not reported by the provider" - never guessed. */
export interface ModelCapabilities {
  streaming: boolean | null
  tools: boolean | null
  vision: boolean | null
  embedding: boolean | null
  reasoning: boolean | null
}

export interface ModelPricing {
  /** USD per 1M input tokens. */
  inputPerMTok: number | null
  /** USD per 1M output tokens. */
  outputPerMTok: number | null
  source: 'provider-api' | 'catalog-estimate'
}

export interface ModelInfo {
  configId: string
  providerKind: ProviderKind
  modelId: string
  displayName: string
  description: string | null
  type: 'chat' | 'embedding' | 'image' | 'audio' | 'other' | 'unknown'
  contextWindow: number | null
  maxOutputTokens: number | null
  capabilities: ModelCapabilities
  inputModalities: Modality[]
  outputModalities: Modality[]
  pricing: ModelPricing | null
  locality: ProviderLocality
  /** Provider-specific extra information (size, quantization, loaded state...). */
  details: Record<string, string | number | boolean | null>
  fetchedAt: number
}

export type ModelAvailability = 'available' | 'untested' | 'unreachable' | 'disabled'

export interface ModelPreferencePatch {
  favorite?: boolean
  /** true = hide model, false = keep visible, null = follow provider default */
  hidden?: boolean | null
  systemPromptId?: string | null
  capabilityOverrides?: Partial<ModelCapabilities>
  contextWindowOverride?: number | null
}

export interface RegistryModelDTO extends ModelInfo {
  providerName: string
  providerEnabled: boolean
  availability: ModelAvailability
  favorite: boolean
  /** Effective visibility after applying user override or provider default (such as OpenRouter freeModelsOnly). */
  hidden: boolean
  /** Explicit user visibility override (null when inheriting provider default). */
  hiddenOverride: boolean | null
  /** True for local models and $0 / :free cloud models. */
  isFree: boolean
  systemPromptId: string | null
  /** Raw provider-reported capabilities before user overrides. */
  reportedCapabilities: ModelCapabilities
  capabilityOverrides: Partial<ModelCapabilities>
  contextWindowOverride: number | null
}

export interface ConnectionTestResult {
  ok: boolean
  latencyMs: number | null
  message: string
  /** Optional server info (e.g. Ollama version). */
  serverInfo: string | null
  modelCount: number | null
  networkLocality: NetworkLocality
}

/* ---------- Standardized internal message format ---------- */

export type ChatRole = 'system' | 'user' | 'assistant'

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; dataBase64: string }

export interface ChatMessage {
  role: ChatRole
  content: ChatContentPart[]
}

export interface GenerationParams {
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  /** Internal hint telling adapters to disable reasoning/thinking on continuation after thinking timeout. */
  suppressThinking?: boolean
}

export interface TokenUsage {
  inputTokens: number | null
  outputTokens: number | null
}

export type StreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'done'; finishReason: string | null }
  | { type: 'error'; message: string }

export interface ChatTestResult {
  text: string
  usage: TokenUsage
  latencyMs: number
  firstTokenMs: number | null
  finishReason: string | null
}

export interface OllamaPullProgress {
  status: string
  completed: number | null
  total: number | null
}

/* ---------- Phase 2: Prompts, Memory & Multi-Model Conversations ---------- */

export type PromptCategory = 'programming' | 'research' | 'writing' | 'analysis' | 'custom'

export interface PromptTemplateDTO {
  id: string
  title: string
  description: string
  category: PromptCategory
  content: string
  /** Variables extracted from `{{variable_name}}` placeholders. */
  variables: string[]
  isBuiltin: boolean
  createdAt: number
  updatedAt: number
}

export interface PromptTemplateInput {
  title: string
  description: string
  category: PromptCategory
  content: string
}

export interface PromptCollectionExport {
  format: 'lokos-prompts-v1'
  exportedAt: number
  prompts: PromptTemplateInput[]
}

export type MemoryCategory = 'general' | 'preference' | 'project' | 'fact' | 'instruction'
export type MemorySource = 'manual' | 'chat' | 'agent'

export interface MemoryItemDTO {
  id: string
  key: string
  content: string
  category: MemoryCategory
  tags: string[]
  /** When true, always injected into every model turn; when false, pulled dynamically when relevant to the prompt or recalled via tool. */
  pinned: boolean
  source: MemorySource
  enabled: boolean
  createdAt: number
  updatedAt: number
}

export interface MemoryItemInput {
  key: string
  content: string
  enabled: boolean
  category?: MemoryCategory
  tags?: string[]
  pinned?: boolean
  source?: MemorySource
}

export interface ConversationFolderDTO {
  id: string
  name: string
  createdAt: number
}

export type AttachmentKind = 'image' | 'text'

export interface MessageAttachmentInput {
  name: string
  mimeType: string
  kind: AttachmentKind
  sizeBytes: number
  /** Base64 image bytes when kind === 'image', UTF-8 text when kind === 'text'. */
  data: string
}

export interface MessageAttachmentDTO extends MessageAttachmentInput {
  id: string
}

export type MessageStatus = 'streaming' | 'complete' | 'cancelled' | 'error'

/* ---------- Phase 3: Intelligent Model Router & Multi-Model Comparison ---------- */

export type TaskCategory =
  | 'simple'
  | 'coding'
  | 'reasoning'
  | 'document'
  | 'vision'
  | 'private'

export type RouterLocalityPreference =
  | 'balanced'
  | 'prefer-local'
  | 'local-only'
  | 'free-only'
  | 'prefer-cloud'

export interface RoutingRuleDTO {
  id: string
  name: string
  enabled: boolean
  priority: number
  /** Match criteria (null = match any) */
  taskCategory: TaskCategory | null
  keywordPattern: string | null
  minContextTokens: number | null
  requireVision: boolean
  /** Action */
  targetLocality: ProviderLocality | null
  targetConfigId: string | null
  targetModelId: string | null
  createdAt: number
  updatedAt: number
}

export interface RoutingRuleInput {
  name: string
  enabled: boolean
  priority: number
  taskCategory: TaskCategory | null
  keywordPattern: string | null
  minContextTokens: number | null
  requireVision: boolean
  targetLocality: ProviderLocality | null
  targetConfigId: string | null
  targetModelId: string | null
}

export interface RoutedCandidateDTO {
  configId: string
  providerName: string
  providerKind: ProviderKind
  locality: ProviderLocality
  modelId: string
  score: number
  estimatedCostUsd: number | null
  historicalLatencyMs: number | null
  reasons: string[]
}

export interface RejectedCandidateDTO {
  configId: string
  providerName: string
  modelId: string
  locality: ProviderLocality
  reason: string
}

export interface RoutingAttemptRecord {
  configId: string
  providerName: string
  modelId: string
  locality: ProviderLocality
  attemptNumber: number
  ok: boolean
  errorMessage: string | null
}

export interface RoutingDecisionDTO {
  taskCategory: TaskCategory
  complexity: 'low' | 'medium' | 'high'
  estimatedInputTokens: number
  requiresVision: boolean
  enforcedLocalOnly: boolean
  matchedRuleName: string | null
  summary: string
  selected: RoutedCandidateDTO
  fallbacks: RoutedCandidateDTO[]
  rejected: RejectedCandidateDTO[]
  /** Populated after execution if retries or provider fallbacks occurred. */
  attempts?: RoutingAttemptRecord[]
}

export interface ComparisonTargetInput {
  configId: string
  modelId: string
}

export interface ComparisonResultDTO {
  id: string
  runId: string
  configId: string
  providerKind: ProviderKind
  providerName: string
  locality: ProviderLocality
  modelId: string
  content: string
  status: MessageStatus
  errorMessage: string | null
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
  latencyMs: number | null
  firstTokenMs: number | null
  finishReason: string | null
  createdAt: number
}

export interface ComparisonRunDTO {
  id: string
  prompt: string
  systemPrompt: string
  attachments: MessageAttachmentInput[]
  params: GenerationParams
  preferredResultId: string | null
  results: ComparisonResultDTO[]
  createdAt: number
}

export interface MessageDTO {
  id: string
  conversationId: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  attachments: MessageAttachmentDTO[]
  /** Provider & model attribution (always populated on assistant responses). */
  configId: string | null
  providerKind: ProviderKind | null
  providerName: string | null
  locality: ProviderLocality | null
  modelId: string | null
  status: MessageStatus
  errorMessage: string | null
  inputTokens: number | null
  outputTokens: number | null
  /** Strictly computed from provider-reported pricing; null when pricing is unreported or local. */
  estimatedCostUsd: number | null
  latencyMs: number | null
  firstTokenMs: number | null
  finishReason: string | null
  params: GenerationParams
  /** Populated when the turn was dispatched via Automatic Intelligent Routing. */
  routingDecision: RoutingDecisionDTO | null
  createdAt: number
}

export interface ConversationSummaryDTO {
  id: string
  title: string
  folderId: string | null
  pinned: boolean
  archived: boolean
  configId: string | null
  modelId: string | null
  systemPrompt: string
  params: GenerationParams
  workspaceFolders?: string[]
  messageCount: number
  lastMessagePreview: string | null
  compactedSummary: string | null
  compactedUpToSeq: number | null
  compactedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface ConversationDetailDTO extends ConversationSummaryDTO {
  messages: MessageDTO[]
}

export interface ConversationUpdatePatch {
  title?: string
  folderId?: string | null
  pinned?: boolean
  archived?: boolean
  configId?: string | null
  modelId?: string | null
  systemPrompt?: string
  params?: GenerationParams
  workspaceFolders?: string[]
}

/* ---------- Settings ---------- */

export type ThemePreference = 'dark' | 'light' | 'system'
export type UiFontSize = 'small' | 'normal' | 'large'

export interface AppSettings {
  theme: ThemePreference
  /** UI & chat typography scale ('small' | 'normal' | 'large'). */
  fontSize: UiFontSize
  /** When true the network policy rejects every request to a public address. */
  localOnlyMode: boolean
  /** Allow providers to target hosts on the local network (RFC1918, ULA). */
  allowLanEndpoints: boolean
  /** Global preferred provider configuration ID. */
  defaultConfigId: string | null
  /** Global preferred model ID on defaultConfigId. */
  defaultModelId: string | null
  /** Optional dedicated model for turning web search results into a research brief. */
  webResearchConfigId: string | null
  webResearchModelId: string | null
  /** Optional global system instructions prepended across conversations when enabled. */
  globalSystemPrompt: string
  globalSystemPromptEnabled: boolean
  /** Whether enabled Application Memory facts are injected into chat system instructions. */
  memoryEnabled: boolean
  /** Default generation parameters for new conversations. */
  defaultTemperature: number | null
  defaultTopP: number | null
  defaultMaxOutputTokens: number | null
  /** Phase 3: Intelligent AI Model Router configuration */
  routerLocalityPreference: RouterLocalityPreference
  routerEnableFallback: boolean
  routerMaxRetries: number
  routerRetryDelayMs: number
  routerMaxCostUsd: number | null
  routerMaxLatencyMs: number | null
  /** Automatically check Unknownio/Lokos GitHub releases on startup (skipped in Local-only mode). */
  checkUpdatesOnStartup: boolean
  /** Auto-compact conversation or agent context when uncompacted history exceeds this token threshold (null = manual only). */
  autoCompactThresholdTokens: number | null
  /** Selected Text-to-Speech voice ID (e.g. 'neural:en-US-AvaMultilingualNeural', 'openai:<configId>:nova', 'system:<voiceURI>', or 'system:default'). */
  ttsVoiceId: string
  /** Preferred Text-to-Speech playback speed multiplier (0.75 - 1.5). */
  ttsRate: number
  /** Preferred Speech-to-Text (microphone voice input) engine: 'auto', 'webspeech', or a specific provider configId UUID. */
  sttProviderId: string
  /** Automatically read AI Chat replies out loud live sentence-by-sentence as text is being generated. */
  chatAutoSpeak: boolean
  /** Maximum seconds Lokos waits while an AI model is thinking before instructing it to conclude thinking and answer immediately (null = No Limit). */
  thinkingTimeoutSec: number | null
}

export type UpdateCheckState =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'downloading'
  | 'installing'
  | 'ready-to-restart'
  | 'no-releases'
  | 'error'

export type UpdateInstallKind = 'git' | 'packaged'
export type UpdateChannelSource = 'release' | 'git-branch' | null

export interface UpdateCommitItemDTO {
  sha: string
  shortSha: string
  title: string
  author: string | null
  date: string | null
  url: string
}

export interface UpdateAssetDTO {
  name: string
  downloadUrl: string
  sizeBytes: number
}

export interface UpdateStatusDTO {
  state: UpdateCheckState
  installKind: UpdateInstallKind
  source: UpdateChannelSource
  currentVersion: string
  latestVersion: string | null
  currentCommit: string | null
  latestCommit: string | null
  commitsBehind: number
  commits: UpdateCommitItemDTO[]
  releaseName: string | null
  releaseNotes: string | null
  releaseUrl: string
  repoUrl: string
  publishedAt: string | null
  checkedAt: number | null
  message: string | null
  canAutoInstall: boolean
  installerAsset: UpdateAssetDTO | null
  downloadedInstallerPath: string | null
  progressPercent: number | null
  downloadedBytes: number | null
  totalBytes: number | null
  stageLabel: string | null
}

export interface SecurityStatus {
  encryptionAvailable: boolean
  backend: string
  platform: string
}

export interface AppInfo {
  version: string
  platform: string
  dataDir: string
  dbPath: string
  schemaVersion: number
}

/* ---------- Phase 4: Agents, Workspace Folders, Voice, Screen Watch & Computer Control ---------- */

export type AgentToolId =
  | 'list_workspace_files'
  | 'search_workspace_code'
  | 'read_workspace_file'
  | 'write_workspace_file'
  | 'run_workspace_command'
  | 'capture_screen'
  | 'open_application_or_url'
  | 'list_open_windows'
  | 'focus_window'
  | 'computer_mouse_action'
  | 'computer_keyboard_action'
  | 'clipboard_action'
  | 'calculator'
  | 'analyze_structured_data'
  | 'http_fetch'
  | 'web_search'
  | 'memory_recall'
  | 'memory_save'
  | 'list_documents'
  | 'read_document'
  | 'save_document'

export type AgentToolCategory = 'workspace' | 'screen-computer' | 'utility'

export interface AgentToolDescriptor {
  id: AgentToolId
  label: string
  category: AgentToolCategory
  sensitive: boolean
  description: string
}

export type AgentApprovalMode = 'confirm-all' | 'confirm-sensitive' | 'autonomous'

export interface AgentDTO {
  id: string
  name: string
  description: string
  rolePrompt: string
  configId: string | null
  modelId: string | null
  workspaceFolders: string[]
  enabledTools: AgentToolId[]
  approvalMode: AgentApprovalMode
  maxSteps: number
  voiceAutoSpeak: boolean
  screenWatchEnabled: boolean
  screenSourceId: string | null
  useFreeFileMap: boolean
  promptCloudEscalation: boolean
  continueUntilDone: boolean
  createdAt: number
  updatedAt: number
}

export interface AgentInput {
  name: string
  description: string
  rolePrompt: string
  configId: string | null
  modelId: string | null
  workspaceFolders: string[]
  enabledTools: AgentToolId[]
  approvalMode: AgentApprovalMode
  maxSteps: number
  voiceAutoSpeak: boolean
  screenWatchEnabled: boolean
  screenSourceId: string | null
  useFreeFileMap?: boolean
  promptCloudEscalation?: boolean
  continueUntilDone?: boolean
}

export interface AgentToolTraceDTO {
  id: string
  step: number
  toolId: AgentToolId | string
  args: Record<string, unknown>
  status: 'running' | 'awaiting-approval' | 'approved' | 'denied' | 'ok' | 'error'
  output: string
  durationMs: number | null
  capturedScreenshotBase64?: string | null
}

export interface AgentTurnDTO {
  id: string
  runId: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  screenshotData: string | null
  toolTraces: AgentToolTraceDTO[]
  providerName: string | null
  modelId: string | null
  locality: ProviderLocality | null
  status: MessageStatus
  errorMessage: string | null
  inputTokens?: number | null
  outputTokens?: number | null
  estimatedCostUsd?: number | null
  latencyMs: number | null
  createdAt: number
}

export type FileMapScopeType = 'conversation' | 'agent_run'

export interface AgentRunSummaryDTO {
  id: string
  agentId: string
  title: string
  workspaceFolders: string[]
  screenWatchEnabled: boolean
  screenSourceId: string | null
  compactedSummary: string | null
  compactedUpToSeq: number | null
  compactedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface AgentRunUpdatePatch {
  title?: string
  workspaceFolders?: string[]
  screenWatchEnabled?: boolean
  screenSourceId?: string | null
}

export interface AgentRunDetailDTO extends AgentRunSummaryDTO {
  turns: AgentTurnDTO[]
}

export interface WorkspaceFileMapEntryDTO {
  folderPath: string
  relPath: string
  purpose: string
  indexedByModel: string
  updatedAt: number
}

export interface WorkspaceFileIndexStatusDTO {
  folderPath: string
  folderName: string
  indexedCount: number
  totalEligibleCount: number
  entries: WorkspaceFileMapEntryDTO[]
}

export interface CloudEscalationCandidateDTO {
  configId: string
  modelId: string
  providerName: string
  providerKind: ProviderKind
  isFree: boolean
}

export interface CloudEscalationPromptDTO {
  runId: string
  agentId: string
  originalPrompt: string
  reason: string
  failureDetails: string
  attemptedModelLabel: string
  cloudCandidates: CloudEscalationCandidateDTO[]
}

export interface ScreenCaptureSourceDTO {
  id: string
  name: string
  kind: 'screen' | 'window'
  thumbnailBase64: string
  width: number
  height: number
}

export interface ScreenFrameDTO {
  sourceId: string
  sourceName: string
  mimeType: 'image/jpeg'
  dataBase64: string
  width: number
  height: number
  capturedAt: number
}

export interface PendingAgentApprovalDTO {
  approvalId: string
  runRequestId: string
  runId: string
  agentId: string
  step: number
  toolId: AgentToolId | string
  toolLabel: string
  args: Record<string, unknown>
  summary: string
}

export type AgentStreamPayload = {
  runRequestId: string
  runId: string
  turnId: string
  kind:
    | 'delta'
    | 'step-reset-delta'
    | 'tool-trace'
    | 'approval-required'
    | 'approval-resolved'
    | 'screen-frame'
    | 'escalation-suggested'
    | 'done'
    | 'error'
  text?: string
  trace?: AgentToolTraceDTO
  approval?: PendingAgentApprovalDTO
  approvalDecision?: 'approve-once' | 'approve-session' | 'deny'
  screenFrame?: ScreenFrameDTO
  escalation?: CloudEscalationPromptDTO
  errorMessage?: string
}

export interface WorkspaceFolderSnapshotDTO {
  folderPath: string
  folderName: string
  fileCount: number
  summaryMarkdown: string
}

/* ---------- Human Neural & Provider Text-to-Speech Voices ---------- */

export type TtsVoiceEngine = 'kokoro' | 'neural' | 'openai' | 'system'

export interface TtsVoiceDTO {
  /** Globally unique selector ID, e.g. 'neural:en-US-AvaMultilingualNeural' or 'openai:<configId>:nova' */
  id: string
  engine: TtsVoiceEngine
  voiceName: string
  label: string
  gender: 'Female' | 'Male' | 'Neutral'
  accent: string
  style: string
  locale: string
  isFree: boolean
  locality: ProviderLocality
  providerName: string
}

export interface TtsSynthesizeResultDTO {
  audioBase64: string
  mimeType: string
  voiceId: string
  engine: 'kokoro' | 'neural' | 'openai'
}

/* ---------- Analytics & Verified Provider Billing ---------- */

export interface ProviderBillingSnapshotDTO {
  configId: string
  providerName: string
  providerKind: ProviderKind
  usageUsd: number
  usageDailyUsd: number | null
  usageMonthlyUsd: number | null
  limitUsd: number | null
  limitRemainingUsd: number | null
  isFreeTier: boolean
}

export interface AnalyticsModelRowDTO {
  modelId: string
  providerName: string
  locality: ProviderLocality
  count: number
  inputTokens: number
  outputTokens: number
  estimatedCostUsd: number
  avgLatencyMs: number | null
}

export interface AnalyticsSourceBreakdownDTO {
  chatCostUsd: number
  chatCalls: number
  agentsCostUsd: number
  agentsCalls: number
  arenaCostUsd: number
  arenaCalls: number
  backgroundCostUsd: number
  backgroundCalls: number
}

export interface AnalyticsSummaryDTO {
  totalRequests: number
  failedRequests: number
  localRequests: number
  cloudRequests: number
  totalInputTokens: number
  totalOutputTokens: number
  avgLatencyMs: number | null
  /** Sum of all locally tracked turns & ledger calls across Chat, Agents, Arena & background tasks. */
  localTrackedCostUsd: number
  /** Verified provider-reported account spend (e.g. OpenRouter /key usage) where available. */
  providerBilledUsd: number | null
  /** Best total API spend figure combining verified OpenRouter billing + tracked non-OpenRouter cloud turns. */
  effectiveTotalCostUsd: number
  providerBilling: ProviderBillingSnapshotDTO[]
  bySource: AnalyticsSourceBreakdownDTO
  modelRows: AnalyticsModelRowDTO[]
}


/* ---------- Phase 5: Uploaded & Agent-Modified Documents Hub ---------- */

export type DocumentOriginCategory = 'uploaded' | 'modified'
export type DocumentSourceKind = 'library' | 'chat' | 'arena' | 'agent'

export interface WorkspaceDocumentItemDTO {
  /** Stable composite ID (e.g. 'lib:<uuid>', 'chat:<attId>', 'arena:<runId>:<idx>', 'agent:<hash>') */
  id: string
  category: DocumentOriginCategory
  sourceKind: DocumentSourceKind
  name: string
  mimeType: string
  kind: 'text' | 'image' | 'binary'
  sizeBytes: number
  /** Full disk path for agent-created/modified workspace files; null for DB-stored uploads */
  filePath: string | null
  /** Workspace root folder path when associated with an agent modification */
  workspaceFolder: string | null
  /** True when filePath exists on disk (or always true for DB-stored uploads) */
  existsOnDisk: boolean
  /** 'uploaded' for uploads; 'written' or 'patched' for agent-modified workspace files */
  lastAction: 'uploaded' | 'written' | 'patched'
  /** Number of recorded agent edits to this file path */
  editCount: number
  /** Linked conversationId, comparisonRunId, or agentRunId for 1-click jump */
  linkedContainerId: string | null
  /** Linked agentId when sourceKind === 'agent' */
  linkedAgentId: string | null
  /** Human-readable origin title (conversation title, agent session title, or 'Documents Library') */
  originTitle: string
  /** AI model or agent attribution when modified by an agent */
  modifiedByLabel: string | null
  createdAt: number
  updatedAt: number
}

export interface WorkspaceDocumentDetailDTO extends WorkspaceDocumentItemDTO {
  /** UTF-8 text content or base64 image data (loaded on demand) */
  data: string | null
  truncated: boolean
  notes: string
}

/* ---------- Phase 6: Model Context Protocol (MCP) Servers ---------- */

export type McpTransportKind = 'stdio' | 'http'
export type McpConnectionState = 'connected' | 'connecting' | 'disabled' | 'error'

export interface McpToolInfoDTO {
  name: string
  qualifiedName: string
  description: string
  inputSchema: Record<string, unknown>
  readOnlyHint: boolean
}

export interface McpResourceInfoDTO {
  uri: string
  name: string
  description: string | null
  mimeType: string | null
}

export interface McpServerDTO {
  id: string
  name: string
  transport: McpTransportKind
  command: string
  args: string[]
  envKeys: string[]
  url: string
  headerKeys: string[]
  enabled: boolean
  status: McpConnectionState
  statusMessage: string | null
  serverVersion: string | null
  tools: McpToolInfoDTO[]
  resources: McpResourceInfoDTO[]
  recentLogs: string[]
  createdAt: number
  updatedAt: number
}

export interface McpServerInput {
  name: string
  transport: McpTransportKind
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  enabled: boolean
}
