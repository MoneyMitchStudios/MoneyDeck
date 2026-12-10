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

export type ReasoningPreset = 'fast' | 'balanced' | 'deep';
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

export interface LocalRuntimeOverview {
  ollamaAvailable: boolean;
  ollamaBaseUrl: string;
  lmStudioAvailable: boolean;
  lmStudioBaseUrl: string;
  installedModels: LocalOllamaModel[];
  runningModels: LocalRunningModel[];
  lmStudioModels: string[];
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



