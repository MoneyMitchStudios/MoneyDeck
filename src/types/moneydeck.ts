export type ExecutionMode = 'safe-allowlist' | 'approval-required' | 'full-access';

export type AppAccessLevel = 'blocked' | 'read-only' | 'scoped' | 'full-access';

export type RiskTier = 'read-only' | 'standard' | 'elevated' | 'destructive';

export type PolicyDecision = 'allow' | 'require-approval' | 'block';

export type GeminiModelId = string;

export type ApiProviderType = 'gemini' | 'ollama' | 'openai-compatible' | 'anthropic';

export interface ApiConnectionConfig {
  id: string;
  name: string;
  provider: ApiProviderType;
  baseUrl: string;
  envVarName: string;
  models: string[];
  defaultModel: string;
  enabled: boolean;
  isBuiltIn?: boolean;
  description: string;
  createdAt: string;
  secretConfigured?: boolean;
}

export interface ApiConnectionTestResult {
  ok: boolean;
  connectionId: string;
  connectionName: string;
  provider: ApiProviderType;
  model: string;
  latencyMs: number;
  statusCode: number;
  message: string;
  replyPreview?: string;
  checkedAt: string;
}

export interface AppPermission {
  id: string;
  name: string;
  category: 'Development' | 'System' | 'Runtime' | 'Containers' | 'Utilities';
  executable: string;
  aliases: string[];
  accessLevel: AppAccessLevel;
  allowedPaths: string;
  description: string;
  isCustom?: boolean;
}

export interface AgentConfig {
  id: string;
  name: string;
  role: string;
  connectorType: 'gemini-native' | 'local-mcp' | 'cli-bridge';
  endpoint?: string;
  preferredConnectionId?: string;
  preferredModel?: string;
  systemPrompt: string;
  autonomy: 'suggest-only' | 'ask-before-run' | 'auto-run-safe';
  assignedAppIds: string[];
  allowedSubdir?: string;
  tokenBudgetPerSession?: number;
  toolPolicy?: 'propose-only' | 'allow-readonly-auto';
  active: boolean;
  isBuiltIn?: boolean;
  createdAt: string;
}

export interface SavedScript {
  id: string;
  name: string;
  category: 'Diagnostics' | 'Git & Dev' | 'IIS & Services' | 'Storage' | 'Custom';
  command: string;
  description: string;
  pinned: boolean;
  tags?: string[];
  parameters?: string[];
  chainedCommands?: string[];
  isBuiltIn?: boolean;
  createdAt: string;
  lastRunAt?: string | null;
}

export interface WorkspaceEntry {
  name: string;
  relativePath: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}

export interface WorkspaceFileContent {
  relativePath: string;
  name: string;
  content: string;
  size: number;
  modifiedAt: string;
  truncated: boolean;
}

export interface SystemMetrics {
  hostname: string;
  platform: string;
  arch: string;
  cpuCount: number;
  cpuModel: string;
  loadAvg1m: number;
  totalMemoryGb: number;
  freeMemoryGb: number;
  usedMemoryPct: number;
  uptimeSeconds: number;
  processUptimeSeconds: number;
  processRssMb: number;
  workspaceExists: boolean;
  workspaceRoot: string;
  timestamp: string;
}

export interface CoreUsage {
  core: number;
  usagePct: number;
  speedMhz: number;
}

export interface GpuTelemetry {
  available: boolean;
  source: 'nvidia-smi' | 'windows-counter' | 'none';
  name: string;
  utilizationPct: number;
  memoryUsedMb: number;
  memoryTotalMb: number;
  memoryUsedPct: number;
  temperatureC: number | null;
  powerWatts: number | null;
  note?: string;
}

export interface DiskVolumeTelemetry {
  mount: string;
  label: string;
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usedPct: number;
  isWorkspaceDrive: boolean;
}

export interface NetworkInterfaceSummary {
  name: string;
  address: string;
  family: string;
  internal: boolean;
}

export interface NetworkTelemetry {
  rxBytesPerSec: number;
  txBytesPerSec: number;
  totalRxMb: number;
  totalTxMb: number;
  interfaces: NetworkInterfaceSummary[];
}

export interface ProcessSnapshot {
  pid: number;
  name: string;
  cpuPct: number;
  memoryMb: number;
}

export interface ResourceSnapshot {
  timestamp: string;
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpu: {
    model: string;
    totalPct: number;
    loadAvg1m: number;
    loadAvg5m: number;
    loadAvg15m: number;
    cores: CoreUsage[];
  };
  memory: {
    totalGb: number;
    usedGb: number;
    freeGb: number;
    usedPct: number;
    processRssMb: number;
    processHeapUsedMb: number;
  };
  gpu: GpuTelemetry;
  disks: DiskVolumeTelemetry[];
  network: NetworkTelemetry;
  topProcesses: ProcessSnapshot[];
}

export interface GeminiDiagnosticResult {
  ok: boolean;
  model: string;
  latencyMs: number;
  statusCode: number;
  message: string;
  replyPreview?: string;
  checkedAt: string;
}

export interface PolicyEvaluation {
  command: string;
  normalizedHead: string;
  riskTier: RiskTier;
  decision: PolicyDecision;
  matchedAppId: string | null;
  matchedAppName: string | null;
  reasons: string[];
  hasShellChaining: boolean;
  isDestructive: boolean;
}

export interface ShellExecutionResult {
  id: string;
  command: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  timestamp: string;
  executionEngine: 'windows-powershell' | 'host-allowlist' | 'windows-compat-bridge';
  evaluation: PolicyEvaluation;
  actor: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  command: string;
  riskTier: RiskTier;
  decision: 'executed' | 'approved-and-executed' | 'blocked' | 'agent-query';
  exitCode: number | null;
  durationMs: number;
  matchedAppName: string | null;
  summary: string;
  prevHash?: string;
  entryHash?: string;
}

export interface SystemInfo {
  platform: string;
  arch: string;
  nodeVersion: string;
  hostname: string;
  workspaceRoot: string;
  localPowerShellEnabled: boolean;
  isWindowsHost: boolean;
  geminiConfigured: boolean;
  modelName: string;
  availableModels: GeminiModelId[];
}

export interface AuthStatus {
  authenticated: boolean;
  needsSetup: boolean;
  envPasscodeActive: boolean;
  totpRequired?: boolean;
  lockedOutSeconds?: number;
  allowCookieSession?: boolean;
  cookieSessionActive?: boolean;
}

export interface GeminiMessage {
  id: string;
  role: 'user' | 'assistant';
  agentId: string;
  agentName: string;
  connectionName?: string;
  modelUsed?: string;
  content: string;
  proposedCommand?: string | null;
  commandRationale?: string | null;
  riskHint?: RiskTier | null;
  timestamp: string;
  error?: boolean;
}

export interface AttachedFileContext {
  relativePath: string;
  content: string;
}

export type ReasoningPreset = 'fast' | 'balanced' | 'deep' | 'max';
export type AutoLockMinutes = 0 | 5 | 15 | 60;

export interface ResourceAlertThresholds {
  cpuPct: number;
  ramPct: number;
  gpuTempC: number;
  diskPct: number;
}

export interface WorkspaceBookmark {
  id: string;
  name: string;
  relativePath: string;
}

export interface DeckSettings {
  autoLockMinutes: AutoLockMinutes;
  commandTimeoutSec: number;
  customDenylist: string[];
  customAllowlist: string[];
  alerts: ResourceAlertThresholds;
  ai: {
    reasoningPreset: ReasoningPreset;
    failoverConnectionIds: string[];
    globalSystemInstructions: string;
  };
  terminal: {
    fontSizePx: 11 | 12 | 13 | 14;
    lineWrap: boolean;
  };
  bookmarks: WorkspaceBookmark[];
}

export interface JobRunRecord {
  timestamp: string;
  exitCode: number | null;
  durationMs: number;
  summary: string;
  aiStatus?: 'healthy' | 'anomalous' | 'skipped';
}

export interface ScheduledJob {
  id: string;
  name: string;
  macroId?: string | null;
  command: string;
  intervalMinutes: number;
  cronExpression?: string | null;
  alertWebhookUrl?: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastExitCode: number | null;
  lastSummary: string | null;
  aiWatchdogAgentId?: string | null;
  lastAiSummary?: string | null;
  runCount: number;
  runHistory?: JobRunRecord[];
  createdAt: string;
}

export interface ServiceEntry {
  name: string;
  displayName: string;
  status: 'Running' | 'Stopped' | 'Paused' | 'Unknown';
  startType: string;
}

export interface ListeningPortEntry {
  protocol: string;
  localAddress: string;
  port: number;
  pid: number | null;
  processName: string;
  state: string;
}

export interface GitFileChange {
  path: string;
  indexStatus: string;
  workTreeStatus: string;
  staged: boolean;
  untracked: boolean;
}

export interface GitStatusSummary {
  isGitRepo: boolean;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFileChange[];
  recentCommits: Array<{ hash: string; subject: string; author: string; date: string }>;
  branches: string[];
  note?: string;
}

export interface DockerContainerInfo {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
}

export interface DockerImageInfo {
  repository: string;
  tag: string;
  id: string;
  size: string;
}

export interface DockerOverview {
  available: boolean;
  version?: string;
  containers: DockerContainerInfo[];
  images: DockerImageInfo[];
  diskUsageSummary?: string;
  note?: string;
}

export interface AiTaskStep {
  id: string;
  title: string;
  command: string;
  rationale: string;
  riskHint: RiskTier;
}

export interface AiTaskPlan {
  goal: string;
  summary: string;
  connectionName: string;
  modelUsed: string;
  latencyMs: number;
  estTokens: number;
  steps: AiTaskStep[];
}

export interface AiUsageTelemetry {
  totalRequests: number;
  totalLatencyMs: number;
  totalEstTokens: number;
  estimatedCostUsd?: number;
  localOnlyRequests?: number;
  lastProviderName?: string;
  lastModelUsed?: string;
}

export interface LocalOllamaModel {
  name: string;
  sizeBytes: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  modifiedAt?: string;
}

export interface LocalRunningModel {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt?: string;
  processorSummary: string;
}

export interface LocalAiModelCatalogItem {
  id: string;
  title: string;
  ollamaTag: string;
  lmStudioKey: string;
  parameterSize: string;
  quantization: string;
  approxDiskGb: number;
  approxVramGb: number;
  category: 'Coding & PowerShell' | 'Reasoning & SysOps' | 'Fast Lightweight' | 'Vision & Multimodal';
  description: string;
}

export interface LocalAiSoftwareActionResult {
  ok: boolean;
  executedOnHost: boolean;
  target: 'ollama' | 'lmstudio';
  action: 'install' | 'start-server' | 'download-model';
  script: string;
  message: string;
}

export interface LocalRuntimeOverview {
  ollamaAvailable: boolean;
  ollamaInstalled?: boolean;
  ollamaBinaryPath?: string;
  ollamaBaseUrl: string;
  lmStudioAvailable: boolean;
  lmStudioInstalled?: boolean;
  lmStudioBinaryPath?: string;
  lmStudioBaseUrl: string;
  installedModels: LocalOllamaModel[];
  runningModels: LocalRunningModel[];
  lmStudioModels: string[];
  catalogModels?: LocalAiModelCatalogItem[];
  note?: string;
}

export interface ArenaModelResult {
  connectionId: string;
  connectionName: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  estTokens: number;
  tokensPerSec: number;
  answer: string;
  proposedCommand: string | null;
  riskHint: RiskTier | null;
  error?: string;
}

export interface AgentPipelineStep {
  id: string;
  agentId: string;
  instruction: string;
}

export interface AgentPipeline {
  id: string;
  name: string;
  description: string;
  steps: AgentPipelineStep[];
  isBuiltIn?: boolean;
  createdAt: string;
}

export interface AgentPipelineRunStage {
  stepId: string;
  agentId: string;
  agentName: string;
  modelUsed: string;
  connectionName: string;
  latencyMs: number;
  answer: string;
  proposedCommand: string | null;
  riskHint: RiskTier | null;
}

export interface RagChunkSummary {
  id: string;
  relativePath: string;
  excerpt: string;
  score: number;
  startLine?: number;
  endLine?: number;
  language?: string;
}

export interface RagIndexStatus {
  indexedFolders: string[];
  fileCount: number;
  chunkCount: number;
  lastIndexedAt: string | null;
  autoGroundWorkbench: boolean;
}

export interface AgentMemoryFact {
  id: string;
  agentId: string;
  key: string;
  value: string;
  createdAt: string;
}

export interface McpDiscoveredTool {
  name: string;
  description?: string;
}

export interface McpToolServer {
  id: string;
  name: string;
  transport: 'stdio' | 'http-sse';
  commandOrUrl: string;
  args: string[];
  description: string;
  enabled: boolean;
  allowedAgentIds: string[];
  isBuiltIn?: boolean;
  lastProbeAt?: string | null;
  lastProbeOk?: boolean;
  lastProbeMessage?: string;
  discoveredTools?: McpDiscoveredTool[];
  createdAt: string;
}

export interface PromptTemplate {
  id: string;
  name: string;
  category: 'PowerShell' | 'Code Review' | 'SysOps' | 'Security' | 'Docker & VM';
  body: string;
  variables: string[];
  recommendedAgentId?: string;
  isBuiltIn?: boolean;
  createdAt: string;
}

export interface AgentTraceEntry {
  id: string;
  timestamp: string;
  kind: 'chat' | 'pipeline' | 'arena' | 'watchdog';
  agentName: string;
  connectionName: string;
  modelUsed: string;
  promptPreview: string;
  ragHits: number;
  failoverTriggered: boolean;
  latencyMs: number;
  estTokens: number;
  proposedCommand: string | null;
  status: 'ok' | 'error';
  errorMessage?: string;
}

export interface WslDistroInfo {
  name: string;
  state: 'Running' | 'Stopped' | 'Unknown';
  version: string;
  isDefault: boolean;
}

export interface WslOverview {
  available: boolean;
  platform: string;
  distros: WslDistroInfo[];
  note?: string;
}

export interface VmSnapshotInfo {
  id: string;
  name: string;
  createdAt: string;
}

export interface LocalVmInfo {
  id: string;
  name: string;
  hypervisor: 'hyper-v' | 'virtualbox' | 'vmware';
  state: 'Running' | 'Off' | 'Paused' | 'Saved' | 'Unknown';
  cpuCount: number;
  memoryMb: number;
  ipAddresses: string[];
  snapshots: VmSnapshotInfo[];
}

export interface HyperVHostStatus {
  platform: string;
  windowsEdition: string;
  cpuVirtualizationEnabled: boolean;
  featureState: 'Enabled' | 'Disabled' | 'NotSupported' | 'Unknown';
  vmmsServiceState: 'Running' | 'Stopped' | 'NotInstalled';
  vmcomputeServiceState: 'Running' | 'Stopped' | 'NotInstalled';
  hyperVAdminMember: boolean;
  enhancedSessionMode: boolean;
  virtualSwitches: Array<{ name: string; switchType: string }>;
  defaultVhdPath: string;
  defaultVmPath: string;
  rebootPending: boolean;
  checkedAt: string;
}

export interface HyperVSetupPayload {
  enableHyperVFeature: boolean;
  includeWindowsHomeDism: boolean;
  ensureVmmsServiceRunning: boolean;
  addCurrentUserToHyperVAdmins: boolean;
  configureWorkspaceStoragePaths: boolean;
  enableEnhancedSessionMode: boolean;
  createNatSwitch: boolean;
  natSwitchName: string;
  natSubnetCidr: string;
}

export interface HyperVSetupResult {
  ok: boolean;
  executedOnHost: boolean;
  rebootRequired: boolean;
  message: string;
  powerShellScript: string;
  status?: HyperVHostStatus;
}

export interface VmOverview {
  platform: string;
  detectedHypervisors: Array<'hyper-v' | 'virtualbox' | 'vmware'>;
  canControl: boolean;
  vms: LocalVmInfo[];
  hyperVStatus?: HyperVHostStatus;
  note?: string;
}

export interface SandboxExecutionResult {
  engine: 'windows-sandbox-wsb' | 'docker-ephemeral' | 'preview-dry-run';
  ok: boolean;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  wsbXml?: string;
  note?: string;
}

export type VmOsPreset = 'ubuntu-24.04' | 'debian-12' | 'windows-11' | 'kali-linux';

export interface VmProvisionPayload {
  hypervisor: 'hyper-v' | 'virtualbox';
  name: string;
  osPreset: VmOsPreset;
  cpuCount: number;
  memoryMb: number;
  diskGb: number;
  switchName?: string;
  isoPath?: string;
  autoStart?: boolean;
}

export interface VmProvisionResult {
  ok: boolean;
  executedOnHost: boolean;
  message: string;
  powerShellScript: string;
}

export interface WslInstallResult {
  ok: boolean;
  executedOnHost: boolean;
  distro: string;
  command: string;
  message: string;
}

export interface SecurityConfig {
  totpEnabled: boolean;
  maxFailedLoginAttempts: number;
  lockoutMinutes: number;
  enforceIpAllowlist: boolean;
  ipAllowlist: string[];
  outboundDlpRedaction: boolean;
  airGappedAiOnly: boolean;
  exfiltrationScannerEnabled: boolean;
  jitElevationUntil: string | null;
  allowCookieSession?: boolean;
  fimScheduleMinutes?: number;
  lastFimCheckedAt?: string | null;
  lastFimAlert?: string | null;
}

export interface AuditChainVerification {
  valid: boolean;
  checkedCount: number;
  brokenEntryId: string | null;
  message: string;
}

export interface FimFileRecord {
  relativePath: string;
  sha256: string;
  sizeBytes: number;
  mtimeIso: string;
}

export interface FimAnomaly {
  relativePath: string;
  status: 'modified' | 'added' | 'deleted';
  expectedHash?: string;
  actualHash?: string;
}

export interface FimVerificationResult {
  hasBaseline: boolean;
  baselineCapturedAt: string | null;
  trackedFilesCount: number;
  clean: boolean;
  anomalies: FimAnomaly[];
}

export interface ExfiltrationScanResult {
  status: 'clean' | 'suspicious' | 'critical';
  score: number;
  findings: string[];
}

export interface DlpScrubResult {
  scrubbedText: string;
  redactionCount: number;
  categories: string[];
}

export interface WindowsSecurityPosture {
  platform: string;
  securityScore: number;
  defenderEnabled: boolean;
  defenderRealtimeProtection: boolean;
  firewallDomainEnabled: boolean;
  firewallPrivateEnabled: boolean;
  firewallPublicEnabled: boolean;
  bitLockerWorkspaceStatus: string;
  powerShellExecutionPolicy: string;
  wildcardListeningPorts: number[];
  recommendations: string[];
  checkedAt: string;
}

export interface AdbDeviceInfo {
  serial: string;
  state: 'device' | 'unauthorized' | 'offline' | 'emulator';
  model: string;
  product: string;
  androidVersion: string;
  sdkLevel: number;
  batteryPct: number;
  ipAddress: string;
  transport: 'usb' | 'wifi' | 'emulator';
}

export interface AdbOverview {
  adbInstalled: boolean;
  adbVersion: string;
  platform: string;
  devices: AdbDeviceInfo[];
  note?: string;
}

export interface AdbCommandResult {
  ok: boolean;
  executedOnHost: boolean;
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  riskTier: RiskTier;
}

export interface AdbLogcatEntry {
  id: string;
  timestamp: string;
  level: 'V' | 'D' | 'I' | 'W' | 'E' | 'F';
  tag: string;
  pid: number;
  message: string;
}

export interface AdbPackageInfo {
  packageName: string;
  versionName: string;
  isSystem: boolean;
  installer: string;
}

export interface WorkspaceProfile {
  id: string;
  name: string;
  rootPath: string;
  resolvedPath?: string;
  description: string;
  isBuiltIn?: boolean;
  existsOnDisk?: boolean;
  createdAt: string;
}

export interface WifiNetworkInfo {
  ssid: string;
  bssid: string;
  signalPct: number;
  rssiDbm: number;
  channel: number;
  band: '2.4 GHz' | '5 GHz' | '6 GHz';
  authentication: string;
  encryption: string;
  isConnected: boolean;
  securityWarning?: string;
}

export interface LanDeviceInfo {
  ipAddress: string;
  macAddress: string;
  hostname: string;
  vendor: string;
  deviceType: 'router' | 'workstation' | 'android' | 'server-nas' | 'iot' | 'unknown';
  state: 'Reachable' | 'Stale' | 'Permanent';
  latencyMs: number;
  openPorts: number[];
}

export interface ActiveSocketConnection {
  id: string;
  protocol: 'TCP' | 'UDP';
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  remotePort: number;
  state: string;
  processName: string;
  pid: number;
  isLoopback: boolean;
}

export interface NetworkRadarOverview {
  platform: string;
  localIp: string;
  subnetPrefix: string;
  wifiInterface: string;
  wifiNetworks: WifiNetworkInfo[];
  lanDevices: LanDeviceInfo[];
  activeConnections: ActiveSocketConnection[];
  knownDevices?: KnownLanDevice[];
  scannedAt: string;
  note?: string;
}

export interface KnownLanDevice {
  macAddress: string;
  nickname: string;
  trusted: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ArenaBenchmarkRecord {
  id: string;
  timestamp: string;
  promptPreview: string;
  results: Array<{
    connectionName: string;
    model: string;
    ok: boolean;
    latencyMs: number;
    tokensPerSec: number;
    estTokens: number;
  }>;
}

export interface AuditArchiveSummary {
  month: string;
  filename: string;
  entryCount: number;
  sizeBytes: number;
}

export interface StackReadinessCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface WorkspaceSearchMatch {
  relativePath: string;
  lineNumber: number;
  lineText: string;
}

export interface DockerContainerStat {
  name: string;
  cpuPct: string;
  memUsage: string;
  memPct: string;
  netIo: string;
}

export interface WslConfigSettings {
  memory: string;
  processors: number;
  swap: string;
  localhostForwarding: boolean;
  rawContent: string;
  configPath: string;
}

export interface AdbDeviceFileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory' | 'symlink';
  size?: string;
}

export interface ServicesOverviewSnapshot {
  platform: string;
  canControl: boolean;
  services: ServiceEntry[];
  note?: string;
}

export interface ListeningPortsSnapshot {
  ports: ListeningPortEntry[];
  note?: string;
}

export interface TelemetryBootstrapPayload {
  serverStartedAt: string;
  sampledAt: string;
  ringBufferSize: number;
  resourceHistory: ResourceSnapshot[];
  apSignalHistory: Record<string, number[]>;
  latestResource: ResourceSnapshot | null;
  networkRadar: NetworkRadarOverview | null;
  adbOverview: AdbOverview | null;
  servicesOverview: ServicesOverviewSnapshot | null;
  listeningPorts: ListeningPortsSnapshot | null;
  dockerOverview: DockerOverview | null;
  dockerStats: DockerContainerStat[];
  wslOverview: WslOverview | null;
  vmOverview: VmOverview | null;
  localAiRuntime: LocalRuntimeOverview | null;
}

export interface TelemetryStreamFastTickEvent {
  timestamp: string;
  resource: ResourceSnapshot;
}

export interface TelemetryStreamSubsystemEvent {
  timestamp: string;
  subsystem: 'network-radar' | 'adb' | 'ops' | 'virt' | 'local-ai';
  networkRadar?: NetworkRadarOverview;
  apSignalHistory?: Record<string, number[]>;
  adbOverview?: AdbOverview;
  servicesOverview?: ServicesOverviewSnapshot;
  listeningPorts?: ListeningPortsSnapshot;
  dockerOverview?: DockerOverview;
  dockerStats?: DockerContainerStat[];
  wslOverview?: WslOverview;
  vmOverview?: VmOverview;
  localAiRuntime?: LocalRuntimeOverview;
}

export interface HuggingFaceGgufFile {
  filename: string;
  quantization: string;
  sizeBytes: number;
  sizeGb: number;
  estimatedVramGb: number;
  downloadUrl: string;
  vramFit: 'fits-vram' | 'partial-offload' | 'cpu-only';
}

export interface HuggingFaceGgufRepo {
  repoId: string;
  title: string;
  author: string;
  downloads: number;
  likes: number;
  category: 'Coding & PowerShell' | 'Reasoning & SysOps' | 'Fast Lightweight' | 'Vision & Multimodal';
  parameterSize: string;
  description: string;
  updatedAt: string;
  files: HuggingFaceGgufFile[];
}

export interface LocalGgufFileEntry {
  filename: string;
  fullPath: string;
  relativePath: string;
  sizeBytes: number;
  sizeGb: number;
  estimatedVramGb: number;
  modifiedAt: string;
  suggestedOllamaTag: string;
}

export interface RagCitedQaResponse {
  answer: string;
  citations: Array<{
    chunkId: string;
    relativePath: string;
    startLine: number;
    endLine: number;
    score: number;
    excerpt: string;
  }>;
  modelUsed: string;
  connectionName: string;
  latencyMs: number;
  proposedCommand: string | null;
}

export type AutonomousToolKind =
  | 'run_readonly_powershell'
  | 'read_workspace_file'
  | 'search_workspace_rag'
  | 'propose_mutating_command'
  | 'final_synthesis';

export interface AutonomousAgentStep {
  stepNumber: number;
  totalSteps: number;
  timestamp: string;
  thought: string;
  tool: AutonomousToolKind;
  toolInput: string;
  riskTier: RiskTier;
  requiresApproval: boolean;
  executedAutomatically: boolean;
  observation: string;
  durationMs: number;
  status: 'running' | 'completed' | 'paused-for-approval' | 'error';
}

export interface AutonomousAgentRunResult {
  goal: string;
  agentId: string;
  agentName: string;
  modelUsed: string;
  connectionName: string;
  planningEngine?: 'gemini-function-calling' | 'deterministic-fallback';
  steps: AutonomousAgentStep[];
  finalReport: string;
  proposedMutatingCommand: string | null;
  pausedForApproval: boolean;
  totalDurationMs: number;
}

export type TransferTaskCategory =
  | 'hf-gguf'
  | 'gguf-download'
  | 'ollama-pull'
  | 'model-pull'
  | 'software-install'
  | 'rag-index'
  | 'zip-export'
  | 'agent-loop'
  | 'agent-workflow'
  | 'benchmark-scan'
  | 'network-scan'
  | 'driver-scan'
  | 'software-update'
  | 'reg-backup'
  | 'reg-clean';

export interface TransferTaskItem {
  id: string;
  title: string;
  category: TransferTaskCategory;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  progressPct: number;
  transferredBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  etaSeconds?: number | null;
  stageText: string;
  startedAt: number;
  updatedAt: number;
  canCancel?: boolean;
}

export interface HostGpuAdapter {
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  driverVersion: string;
  vramMb?: number;
  isDiscrete: boolean;
}

export interface WinSuiteEnvProbe {
  platform: NodeJS.Platform;
  osVersion: string;
  osBuild: string;
  osEdition: string;
  isElevated: boolean;
  powershellAvailable: boolean;
  wingetInstalled: boolean;
  wingetVersion: string | null;
  chocoInstalled?: boolean;
  chocoVersion?: string | null;
  scoopInstalled?: boolean;
  scoopVersion?: string | null;
  gpuVendor: 'nvidia' | 'amd' | 'intel' | 'unknown';
  gpuName: string;
  gpuDriverVersion: string;
  gpus?: HostGpuAdapter[];
  checkedAt: string;
}

export type SoftwareUpdateSource = 'winget' | 'winget.run' | 'choco' | 'scoop' | 'registry';
export type DriverUpdateSource =
  | 'wua-com'
  | 'ms-catalog'
  | 'nvidia-api'
  | 'intel-dsa'
  | 'amd-api'
  | 'intel-portal'
  | 'pnp-wmi';

export interface SoftwarePackageUpdate {
  id: string;
  name: string;
  installedVersion: string;
  availableVersion: string | null;
  source: SoftwareUpdateSource;
  publisher: string;
  hasUpdate: boolean;
  installCommand?: string;
  description?: string;
  releaseNotesUrl?: string;
  homepageUrl?: string;
}

export interface HostHardwareDevice {
  pnpDeviceId: string;
  hardwareId: string;
  hardwareIds: string[];
  deviceName: string;
  deviceClass: string;
  manufacturer: string;
  driverVersion: string;
  resolvedVendor?: string;
  resolvedDevice?: string;
}

export interface HardwareDriverItem {
  id: string;
  deviceName: string;
  deviceClass: string;
  manufacturer: string;
  driverVersion: string;
  driverDate: string;
  infName: string;
  status: 'up-to-date' | 'update-available' | 'unknown';
  latestVersion?: string | null;
  updateTitle?: string;
  source: DriverUpdateSource;
  hardwareId?: string;
  matchedHardwareId?: string;
  matchedDeviceName?: string;
  downloadUrl?: string;
  releaseNotesUrl?: string;
  fileSize?: string;
  sha1Hash?: string;
  targetOs?: string;
}

export interface UpdateSourceStatus {
  id: string;
  label: string;
  kind: 'software' | 'driver' | 'hwid';
  ok: boolean;
  count: number;
  detail: string;
}

export interface DriversUpdatesScanResult {
  env: WinSuiteEnvProbe;
  software: SoftwarePackageUpdate[];
  drivers: HardwareDriverItem[];
  detectedHardwareDevices?: HostHardwareDevice[];
  queriedHardwareMatch?: {
    rawInput: string;
    bus: 'PCI' | 'USB' | 'HDAUDIO' | 'OTHER';
    vendorId: string;
    deviceId: string;
    vendorName?: string;
    deviceName?: string;
  } | null;
  wingetRunCatalogMatches: SoftwarePackageUpdate[];
  softwareCatalogMatches?: SoftwarePackageUpdate[];
  sourceStatuses?: UpdateSourceStatus[];
  scannedAt: string;
  sourcesUsed: string[];
  note?: string;
}

export type WinTweakCategory =
  | 'privacy'
  | 'bloatware'
  | 'ui-explorer'
  | 'network-services'
  | 'power-storage';

export interface WinTweakItem {
  id: string;
  category: WinTweakCategory;
  title: string;
  description: string;
  sourceInspiration: string;
  safetyTier: 'safe' | 'moderate' | 'advanced';
  requiresRestart: boolean;
  registryTarget: string;
  originalValue: string;
  desiredValue: string;
  applyScript: string;
  undoScript: string;
  applied: boolean | 'unknown';
}

export interface RegistryBackupSnapshot {
  id: string;
  createdAt: string;
  label: string;
  trigger: 'manual' | 'auto-tweak' | 'auto-clean' | 'auto-gaming' | 'auto-hardening';
  hives: string[];
  fileName: string;
  filePath: string;
  sizeBytes: number;
  restorePointCreated: boolean;
  executedOnHost: boolean;
  scriptPreview: string;
}

export type RegistryAuditCategory =
  | 'orphaned-uninstall'
  | 'dead-startup'
  | 'orphaned-firewall'
  | 'stale-mui-ext'
  | 'system-cache';

export interface RegistryAuditFinding {
  id: string;
  category: RegistryAuditCategory;
  title: string;
  targetPath: string;
  detail: string;
  reclaimBytes: number;
  safeToClean: boolean;
  cleaned: boolean;
  cleanScript: string;
}

export type GamingProfileMode = 'fps' | 'visuals' | 'default';

export interface GamingSettingItem {
  id: string;
  group: 'windows-subsystem' | 'nvidia' | 'amd';
  title: string;
  description: string;
  registryOrTool: string;
  fpsValue: string;
  visualsValue: string;
  defaultValue: string;
  currentValue: string;
  requiresRestart: boolean;
  applyFpsScript: string;
  applyVisualsScript: string;
  revertDefaultScript: string;
}

export interface NvidiaTelemetrySnapshot {
  available: boolean;
  name: string;
  driverVersion: string;
  tempC: number | null;
  utilizationPct: number | null;
  vramUsedMb: number | null;
  vramTotalMb: number | null;
  powerDrawW: number | null;
  telemetryServiceDisabled: boolean;
}

export interface AmdTelemetrySnapshot {
  available: boolean;
  adapterName: string;
  driverVersion: string;
  ulpsDisabled: boolean;
  shaderCacheMode: string;
}

export interface GamingOptimizerOverview {
  env: WinSuiteEnvProbe;
  activePreset: GamingProfileMode | 'custom';
  activePowerPlan: string;
  nvidia: NvidiaTelemetrySnapshot;
  amd: AmdTelemetrySnapshot;
  settings: GamingSettingItem[];
  nipXmlFpsPreview: string;
  nipXmlVisualsPreview: string;
  checkedAt: string;
}

export interface RdpActiveSession {
  sessionName: string;
  username: string;
  id: number;
  state: string;
  clientName?: string;
}

export interface DefenderAsrRuleStatus {
  id: string;
  name: string;
  description: string;
  action: 'block' | 'audit' | 'disabled' | 'unknown';
}

export interface PcHardeningPosture {
  platform: NodeJS.Platform;
  isElevated: boolean;
  rdpEnabled: boolean;
  rdpNlaRequired: boolean;
  rdpPort: number;
  rdpFirewallEnabled: boolean;
  rdpActiveSessions: RdpActiveSession[];
  smbv1Enabled: boolean;
  llmnrDisabled: boolean;
  netbiosHardened: boolean;
  uacLevel: 'always-notify' | 'default-dim' | 'no-dim' | 'disabled' | 'unknown';
  defenderRealtime: boolean;
  defenderCloudBlock: 'high' | 'default' | 'off' | 'unknown';
  bitLockerStatus: string;
  asrRules: DefenderAsrRuleStatus[];
  hardeningScore: number;
  checkedAt: string;
}

export type ManagedServerOs = 'windows' | 'linux' | 'macos' | 'unknown';

export interface ManagedServerTelemetry {
  hostname: string;
  platform: string;
  arch: string;
  osVersion: string;
  cpuModel: string;
  cpuPct: number;
  ramPct: number;
  totalMemGb: number;
  freeMemGb: number;
  uptimeSeconds: number;
  gpuName?: string;
  disks?: Array<{ mount: string; freeGb: number; totalGb: number; usedPct: number }>;
  ipAddresses?: string[];
  agentVersion: string;
  reportedAt: string;
}

export interface ServerAgentTask {
  id: string;
  command: string;
  label: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: string;
  completedAt?: string | null;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
}

export interface ManagedServerRecord {
  id: string;
  name: string;
  host: string;
  os: ManagedServerOs;
  role: string;
  tags: string[];
  agentToken: string;
  enrolled: boolean;
  lastSeenAt: string | null;
  telemetry: ManagedServerTelemetry | null;
  tasks: ServerAgentTask[];
  createdAt: string;
}

export interface ManagedServerSummary {
  id: string;
  name: string;
  host: string;
  os: ManagedServerOs;
  role: string;
  tags: string[];
  tokenPreview: string;
  enrolled: boolean;
  online: boolean;
  lastSeenAt: string | null;
  telemetry: ManagedServerTelemetry | null;
  tasks: ServerAgentTask[];
  createdAt: string;
}

export interface ServerInstallerBundleInfo {
  serverId: string;
  serverName: string;
  controllerUrl: string;
  agentToken: string;
  windowsOneLiner: string;
  linuxOneLiner: string;
  windowsScript: string;
  linuxScript: string;
  agentSource: string;
  configJson: string;
}

export type PanelAiAuditLens = 'security' | 'performance' | 'remediation' | 'compliance';

export interface PanelAiAuditFinding {
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  title: string;
  detail: string;
  recommendation: string;
  command?: string;
}

export interface PanelAiAuditCommand {
  label: string;
  command: string;
  riskHint: RiskTier;
}

export interface PanelAiAuditResult {
  sectionId: string;
  sectionLabel: string;
  lens: PanelAiAuditLens;
  reasoningPreset: ReasoningPreset;
  score: number;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  executiveSummary: string;
  findings: PanelAiAuditFinding[];
  recommendedCommands: PanelAiAuditCommand[];
  contextSources: string[];
  connectionName: string;
  modelUsed: string;
  failoverTriggered: boolean;
  dlpRedactionCount?: number;
  latencyMs: number;
  estTokens: number;
  generatedAt: string;
}


