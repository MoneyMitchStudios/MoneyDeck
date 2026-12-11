import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { evaluateCommandPolicy } from './src/lib/policyEngine.ts';
import {
  discoverConnectionModels,
  estimateAiCostUsd,
  generateAiTaskPlan,
  generatePanelAiAudit,
  invokeAiWithFailover,
  isEnvVarConfigured,
  planAutonomousToolsWithGemini,
  sanitizeModelList,
  testApiConnection,
  validateConnectionUrl,
  validateEnvVarName,
} from './src/server/aiRouter.ts';
import {
  applyAgentCheckin,
  applyAgentTaskResult,
  buildServerInstallerBundleInfo,
  buildServerInstallerZip,
  generateAgentToken,
  isValidServerId,
  normalizeControllerUrl,
  queueTaskOnServer,
  sanitizeServerInput,
  toManagedServerSummary,
  verifyAgentBearerToken,
} from './src/server/fleetManager.ts';
import {
  DEFAULT_AGENTS,
  DEFAULT_APPS,
  DEFAULT_CONNECTIONS,
  DEFAULT_JOBS,
  DEFAULT_MCP_SERVERS,
  DEFAULT_MEMORY_FACTS,
  DEFAULT_PIPELINES,
  DEFAULT_PROMPT_TEMPLATES,
  DEFAULT_SCRIPTS,
  DEFAULT_SETTINGS,
} from './src/server/defaults.ts';
import {
  appendAgentTrace,
  buildAutonomousToolSequence,
  buildGroundedRagFallbackAnswer,
  buildWorkspaceRagIndex,
  extractTemplateVariables,
  invokeMcpTool,
  probeMcpServer,
  searchRagChunks,
  searchRagSemanticWithOllama,
  validateMcpServerPayload,
  type RagChunkRecord,
} from './src/server/agentOps.ts';
import {
  appendJobRunHistory,
  buildSafeSettingsBackup,
  computeNextRunIso,
  isJobDue,
  sanitizeDeckSettings,
  validateBackupRestorePayload,
  validateCronExpression,
} from './src/server/jobScheduler.ts';
import {
  buildWindowsLmStudioInstallerScript,
  buildWindowsOllamaInstallerScript,
  controlLmStudioModel,
  createOllamaCustomModel,
  downloadModelViaCli,
  inspectLocalAiRuntime,
  listLocalGgufFiles,
  manageOllamaModel,
  registerLocalGgufInOllama,
  searchHuggingFaceGgufRepos,
  startLocalAiDaemon,
  streamHuggingFaceGgufDownload,
  streamOllamaPull,
} from './src/server/localAiManager.ts';
import {
  controlSystemService,
  getDockerLogs,
  getDockerOverview,
  getDockerStats,
  getGitDiff,
  getGitStatus,
  killHostProcessByPid,
  listListeningPorts,
  listSystemServices,
  runDockerAction,
  runDockerComposeAction,
  runGitAction,
  spawnDockerLogsStream,
} from './src/server/opsInspector.ts';
import { collectResourceSnapshot } from './src/server/resourceCollector.ts';
import {
  executePowerShellCommand,
  resolveConfinedCwd,
  startStreamingPowerShellCommand,
  type ActiveStreamJob,
} from './src/server/shellRunner.ts';
import {
  controlLocalVm,
  controlWslDistro,
  inspectHyperVHostStatus,
  installAndConfigureHyperV,
  installWslDistro,
  listLocalVms,
  listWslDistros,
  manageVmSnapshot,
  provisionLocalVm,
  readWslConfig,
  runIsolatedSandbox,
  writeWslConfig,
} from './src/server/vmManager.ts';
import {
  appendAuditToMonthlyArchive,
  backfillAuditLedgerChain,
  buildOtpAuthUri,
  captureFimBaseline,
  DEFAULT_SECURITY_CONFIG,
  evaluateLoginRateLimit,
  generateTotpSecret,
  inspectHostSecurityPosture,
  isClientIpAllowed,
  listMonthlyAuditArchives,
  type LoginAttemptTracker,
  normalizeClientIp,
  readMonthlyAuditArchive,
  recordFailedLoginAttempt,
  redactLogTextForSupport,
  sanitizeSecurityConfig,
  scanCommandForExfiltration,
  scrubOutboundTextForDlp,
  signAuditEntry,
  verifyAuditLedgerChain,
  verifyFimBaseline,
  verifyTotpCode,
} from './src/server/securityEngine.ts';
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  listWorkspaceDirectory,
  readWorkspaceFile,
  renameWorkspaceEntry,
  searchWorkspaceFiles,
  serializeAuditLogToCsv,
  validateAndResolveWorkspaceProfilePath,
  WorkspaceFsError,
  writeWorkspaceFile,
} from './src/server/workspaceFs.ts';
import {
  buildWindowsAdbInstallerScript,
  captureAdbScreenshot,
  connectWirelessAdbDevice,
  disconnectWirelessAdbDevice,
  discoverAdbMdnsEndpoints,
  getAdbOverview,
  getDeviceLogcatSnapshot,
  installAdbApkFromWorkspace,
  launchAdbScrcpy,
  listAdbDeviceFiles,
  listDevicePackages,
  rebootAdbDevice,
  runAdbCommand,
  runAdbPackageAction,
  spawnAdbLogcatStream,
  tokenizeAdbCommand,
  transferAdbFile,
} from './src/server/adbManager.ts';
import {
  getNetworkRadarOverview,
  normalizeMacAddress,
  pingLanHost,
  probeLanDevicePorts,
  sendWakeOnLanPacket,
} from './src/server/networkScanner.ts';
import {
  applyGamingPresetOrSetting,
  applyPcHardeningChanges,
  applyWindowsTweak,
  backupInstalledWindowsDrivers,
  buildNvidiaProfileInspectorXml,
  cleanRegistryAuditItem,
  createRegistryBackupSnapshot,
  disconnectRdpSession,
  getCuratedWindowsTweaksCatalog,
  getGamingOptimizerOverview,
  inspectPcHardeningPosture,
  listRegistryBackups,
  probeWindowsSuiteEnvironment,
  readRegistryBackupRollbackScript,
  restoreRegistryBackupSnapshot,
  runWingetUpgradePackage,
  scanDriversAndSoftwareUpdates,
  scanRegistryAndCacheHygiene,
} from './src/server/windowsSuite.ts';
import { buildCleanInstallZip } from './src/server/zipBuilder.ts';
import {
  getCachedOrFreshAdbOverview,
  getCachedOrFreshDockerOverview,
  getCachedOrFreshDockerStats,
  getCachedOrFreshListeningPorts,
  getCachedOrFreshLocalAiRuntime,
  getCachedOrFreshNetworkRadar,
  getCachedOrFreshResourceSnapshot,
  getCachedOrFreshServicesOverview,
  getCachedOrFreshVmOverview,
  getCachedOrFreshWslOverview,
  getTelemetryBootstrapPayload,
  refreshTelemetryTierNow,
  startTelemetryDaemon,
  subscribeTelemetryStream,
} from './src/server/telemetryDaemon.ts';
import type {
  AgentConfig,
  AgentMemoryFact,
  AgentPipeline,
  AgentPipelineRunStage,
  AgentTraceEntry,
  AiUsageTelemetry,
  ApiConnectionConfig,
  ApiProviderType,
  AppAccessLevel,
  AppPermission,
  ArenaBenchmarkRecord,
  ArenaModelResult,
  AuditEntry,
  AutonomousAgentStep,
  DeckSettings,
  ExecutionMode,
  FimFileRecord,
  GeminiModelId,
  KnownLanDevice,
  ManagedServerRecord,
  McpToolServer,
  PanelAiAuditLens,
  PromptTemplate,
  RagCitedQaResponse,
  ReasoningPreset,
  RiskTier,
  SavedScript,
  ScheduledJob,
  SecurityConfig,
  StackReadinessCheck,
  VmProvisionPayload,
  WorkspaceProfile,
} from './src/types/moneydeck.ts';
import { ACTIVE_GEMINI_MODEL_IDS } from './src/lib/geminiModels.ts';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const DEFAULT_WORKSPACE_ROOT = path.resolve(process.env.WORKSPACE_ROOT || process.cwd());
let WORKSPACE_ROOT = DEFAULT_WORKSPACE_ROOT;
const ALLOW_LOCAL_POWERSHELL = process.env.ALLOW_LOCAL_POWERSHELL === 'true';
const AVAILABLE_MODELS: GeminiModelId[] = [...ACTIVE_GEMINI_MODEL_IDS];
const ENV_GEMINI_MODEL = (process.env.GEMINI_MODEL ?? '').trim();
const GEMINI_MODEL: GeminiModelId = AVAILABLE_MODELS.includes(ENV_GEMINI_MODEL as GeminiModelId)
  ? (ENV_GEMINI_MODEL as GeminiModelId)
  : 'gemini-4-hydrogen';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

interface StoredCredential {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface PersistedState {
  credential: StoredCredential | null;
  totpSecret: string | null;
  security: SecurityConfig;
  workspaces: WorkspaceProfile[];
  activeWorkspaceId: string;
  fimBaseline: FimFileRecord[];
  fimCapturedAt: string | null;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  agents: AgentConfig[];
  scripts: SavedScript[];
  jobs: ScheduledJob[];
  connections: ApiConnectionConfig[];
  pipelines: AgentPipeline[];
  mcpServers: McpToolServer[];
  promptTemplates: PromptTemplate[];
  memoryFacts: AgentMemoryFact[];
  traces: AgentTraceEntry[];
  ragFolders: string[];
  ragAutoGround: boolean;
  knownLanDevices: KnownLanDevice[];
  managedServers: ManagedServerRecord[];
  arenaBenchmarks: ArenaBenchmarkRecord[];
  settings: DeckSettings;
  auditLog: AuditEntry[];
}

const STATE_FILE = path.join(process.cwd(), '.moneydeck-state.json');
const LEGACY_STATE_FILE = path.join(process.cwd(), '.commanddeck-state.json');
const LOGS_DIR = path.join(process.cwd(), 'logs');

function buildDefaultWorkspaces(): WorkspaceProfile[] {
  return [
    {
      id: 'ws-primary',
      name: 'Primary Workspace',
      rootPath: DEFAULT_WORKSPACE_ROOT,
      resolvedPath: DEFAULT_WORKSPACE_ROOT,
      description: 'Default MoneyDeck root directory (X:\\MD-Workspace on Windows PC).',
      isBuiltIn: true,
      existsOnDisk: fs.existsSync(DEFAULT_WORKSPACE_ROOT),
      createdAt: '2026-12-09T09:00:00.000Z',
    },
    {
      id: 'ws-android-lab',
      name: 'Android & ADB Lab',
      rootPath: 'workspaces/android-adb-lab',
      description: 'Dedicated workspace for Android APK scripts, Logcat dumps, and ADB automation.',
      isBuiltIn: true,
      createdAt: '2026-12-09T09:00:00.000Z',
    },
    {
      id: 'ws-ai-rag',
      name: 'AI Agents & RAG Vault',
      rootPath: 'workspaces/ai-rag-vault',
      description: 'Isolated workspace for local RAG documents, Modelfiles, and prompt templates.',
      isBuiltIn: true,
      createdAt: '2026-12-09T09:00:00.000Z',
    },
  ];
}

function hydrateWorkspaceProfile(profile: WorkspaceProfile): WorkspaceProfile {
  if (profile.id === 'ws-primary' || profile.rootPath === DEFAULT_WORKSPACE_ROOT) {
    return {
      ...profile,
      resolvedPath: DEFAULT_WORKSPACE_ROOT,
      existsOnDisk: fs.existsSync(DEFAULT_WORKSPACE_ROOT),
    };
  }
  try {
    const { resolvedPath } = validateAndResolveWorkspaceProfilePath(
      DEFAULT_WORKSPACE_ROOT,
      profile.rootPath,
      { createIfMissing: false }
    );
    return {
      ...profile,
      resolvedPath,
      existsOnDisk: fs.existsSync(resolvedPath),
    };
  } catch {
    return {
      ...profile,
      resolvedPath: DEFAULT_WORKSPACE_ROOT,
      existsOnDisk: false,
    };
  }
}

function syncActiveWorkspaceRoot(st: PersistedState): string {
  const active =
    st.workspaces.find((w) => w.id === st.activeWorkspaceId) ??
    st.workspaces[0] ??
    buildDefaultWorkspaces()[0];
  if (active.id === 'ws-primary' || active.rootPath === DEFAULT_WORKSPACE_ROOT) {
    WORKSPACE_ROOT = DEFAULT_WORKSPACE_ROOT;
    return WORKSPACE_ROOT;
  }
  try {
    const { resolvedPath } = validateAndResolveWorkspaceProfilePath(
      DEFAULT_WORKSPACE_ROOT,
      active.rootPath,
      { createIfMissing: true }
    );
    WORKSPACE_ROOT = resolvedPath;
    return WORKSPACE_ROOT;
  } catch {
    WORKSPACE_ROOT = DEFAULT_WORKSPACE_ROOT;
    return WORKSPACE_ROOT;
  }
}

function mergeBuiltIns<T extends { id: string }>(existing: T[], defaults: T[]): T[] {
  const existingIds = new Set(existing.map((item) => item.id));
  const merged = [...existing];
  for (const def of defaults) {
    if (!existingIds.has(def.id)) {
      merged.push({ ...def });
    }
  }
  return merged;
}

function loadState(): PersistedState {
  const defaultWorkspaces = buildDefaultWorkspaces();
  try {
    const statePathToRead = fs.existsSync(STATE_FILE)
      ? STATE_FILE
      : fs.existsSync(LEGACY_STATE_FILE)
        ? LEGACY_STATE_FILE
        : null;
    if (statePathToRead) {
      const raw = fs.readFileSync(statePathToRead, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const existingAgents =
        Array.isArray(parsed.agents) && parsed.agents.length > 0 ? parsed.agents : [];
      const existingConnections =
        Array.isArray(parsed.connections) && parsed.connections.length > 0
          ? parsed.connections
          : [];
      const existingWorkspaces =
        Array.isArray(parsed.workspaces) && parsed.workspaces.length > 0
          ? mergeBuiltIns(parsed.workspaces, defaultWorkspaces)
          : defaultWorkspaces;
      const rawAudit = Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, 200) : [];
      const loaded: PersistedState = {
        credential: parsed.credential ?? null,
        totpSecret: typeof parsed.totpSecret === 'string' ? parsed.totpSecret : null,
        security: sanitizeSecurityConfig(parsed.security, DEFAULT_SECURITY_CONFIG),
        workspaces: existingWorkspaces,
        activeWorkspaceId:
          typeof parsed.activeWorkspaceId === 'string' &&
          existingWorkspaces.some((w) => w.id === parsed.activeWorkspaceId)
            ? parsed.activeWorkspaceId
            : 'ws-primary',
        fimBaseline: Array.isArray(parsed.fimBaseline) ? parsed.fimBaseline : [],
        fimCapturedAt: typeof parsed.fimCapturedAt === 'string' ? parsed.fimCapturedAt : null,
        executionMode: parsed.executionMode ?? 'approval-required',
        apps: Array.isArray(parsed.apps) && parsed.apps.length > 0 ? parsed.apps : [...DEFAULT_APPS],
        agents:
          existingAgents.length > 0
            ? mergeBuiltIns(existingAgents, DEFAULT_AGENTS)
            : [...DEFAULT_AGENTS],
        scripts:
          Array.isArray(parsed.scripts) && parsed.scripts.length > 0
            ? parsed.scripts
            : [...DEFAULT_SCRIPTS],
        jobs:
          Array.isArray(parsed.jobs) && parsed.jobs.length > 0
            ? parsed.jobs
            : [...DEFAULT_JOBS],
        connections: (
          existingConnections.length > 0
            ? mergeBuiltIns(existingConnections, DEFAULT_CONNECTIONS)
            : [...DEFAULT_CONNECTIONS]
        ).map((conn) => {
          if (conn.id !== 'conn-gemini' || conn.provider !== 'gemini') return conn;
          const hasLegacy = conn.models.some((m) => m.startsWith('gemini-2.5-') || m.startsWith('gemini-2.0-') || m.startsWith('gemini-1.5-'));
          const missingActive = !conn.models.includes('gemini-4-carbon') || !conn.models.includes('gemini-4-neon');
          if (!hasLegacy && !missingActive) return conn;
          const customExtra = conn.models.filter(
            (m) =>
              !m.startsWith('gemini-2.5-') &&
              !m.startsWith('gemini-2.0-') &&
              !m.startsWith('gemini-1.5-') &&
              !ACTIVE_GEMINI_MODEL_IDS.includes(m)
          );
          const nextModels = [...ACTIVE_GEMINI_MODEL_IDS, ...customExtra];
          const nextDefault = nextModels.includes(conn.defaultModel)
            ? conn.defaultModel
            : 'gemini-4-hydrogen';
          return {
            ...conn,
            models: nextModels,
            defaultModel: nextDefault,
          };
        }),
        pipelines:
          Array.isArray(parsed.pipelines) && parsed.pipelines.length > 0
            ? mergeBuiltIns(parsed.pipelines, DEFAULT_PIPELINES)
            : [...DEFAULT_PIPELINES],
        mcpServers:
          Array.isArray(parsed.mcpServers) && parsed.mcpServers.length > 0
            ? mergeBuiltIns(parsed.mcpServers, DEFAULT_MCP_SERVERS)
            : [...DEFAULT_MCP_SERVERS],
        promptTemplates:
          Array.isArray(parsed.promptTemplates) && parsed.promptTemplates.length > 0
            ? mergeBuiltIns(parsed.promptTemplates, DEFAULT_PROMPT_TEMPLATES)
            : [...DEFAULT_PROMPT_TEMPLATES],
        memoryFacts:
          Array.isArray(parsed.memoryFacts) && parsed.memoryFacts.length > 0
            ? parsed.memoryFacts
            : [...DEFAULT_MEMORY_FACTS],
        traces: Array.isArray(parsed.traces) ? parsed.traces.slice(0, 80) : [],
        ragFolders:
          Array.isArray(parsed.ragFolders) && parsed.ragFolders.length > 0
            ? parsed.ragFolders
            : [''],
        ragAutoGround: typeof parsed.ragAutoGround === 'boolean' ? parsed.ragAutoGround : false,
        knownLanDevices: Array.isArray(parsed.knownLanDevices) ? parsed.knownLanDevices.slice(0, 200) : [],
        managedServers: Array.isArray(parsed.managedServers) ? parsed.managedServers.slice(0, 100) : [],
        arenaBenchmarks: Array.isArray(parsed.arenaBenchmarks) ? parsed.arenaBenchmarks.slice(0, 30) : [],
        settings: sanitizeDeckSettings(parsed.settings, DEFAULT_SETTINGS),
        auditLog: backfillAuditLedgerChain(rawAudit),
      };
      syncActiveWorkspaceRoot(loaded);
      return loaded;
    }
  } catch {
    // Fall back to fresh default state if corrupted
  }
  const initialFim = captureFimBaseline(DEFAULT_WORKSPACE_ROOT);
  return {
    credential: null,
    totpSecret: null,
    security: sanitizeSecurityConfig(DEFAULT_SECURITY_CONFIG, DEFAULT_SECURITY_CONFIG),
    workspaces: defaultWorkspaces,
    activeWorkspaceId: 'ws-primary',
    fimBaseline: initialFim,
    fimCapturedAt: new Date().toISOString(),
    executionMode: 'approval-required',
    apps: [...DEFAULT_APPS],
    agents: [...DEFAULT_AGENTS],
    scripts: [...DEFAULT_SCRIPTS],
    jobs: [...DEFAULT_JOBS],
    connections: [...DEFAULT_CONNECTIONS],
    pipelines: [...DEFAULT_PIPELINES],
    mcpServers: [...DEFAULT_MCP_SERVERS],
    promptTemplates: [...DEFAULT_PROMPT_TEMPLATES],
    memoryFacts: [...DEFAULT_MEMORY_FACTS],
    traces: [],
    ragFolders: [''],
    ragAutoGround: false,
    knownLanDevices: [],
    managedServers: [],
    arenaBenchmarks: [],
    settings: sanitizeDeckSettings(DEFAULT_SETTINGS, DEFAULT_SETTINGS),
    auditLog: [],
  };
}

function saveState(state: PersistedState): void {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch {
    // Ignore disk write errors in read-only environments
  }
}

const state: PersistedState = loadState();
const sessions = new Map<string, { createdAt: number; lastActivityAt: number; expiresAt: number }>();
const loginAttemptTrackers = new Map<string, LoginAttemptTracker>();
let pendingTotpEnrollmentSecret: string | null = null;
const activeStreamJobs = new Map<string, ActiveStreamJob>();
let ragChunksCache: RagChunkRecord[] = [];
let ragFileCount = 0;
let ragLastIndexedAt: string | null = null;
const aiUsage: AiUsageTelemetry = {
  totalRequests: 0,
  totalLatencyMs: 0,
  totalEstTokens: 0,
  estimatedCostUsd: 0,
  localOnlyRequests: 0,
};

function recordAiTelemetry(params: {
  latencyMs: number;
  estTokens: number;
  connectionName: string;
  modelUsed: string;
  provider?: ApiProviderType;
}): void {
  aiUsage.totalRequests += 1;
  aiUsage.totalLatencyMs += params.latencyMs;
  aiUsage.totalEstTokens += params.estTokens;
  aiUsage.lastProviderName = params.connectionName;
  aiUsage.lastModelUsed = params.modelUsed;
  const prov: ApiProviderType =
    params.provider ?? (/ollama|lm studio|local/i.test(params.connectionName) ? 'ollama' : 'gemini');
  if (prov === 'ollama') {
    aiUsage.localOnlyRequests = (aiUsage.localOnlyRequests ?? 0) + 1;
  }
  const incCost = estimateAiCostUsd(params.modelUsed, params.estTokens, prov);
  aiUsage.estimatedCostUsd = Number(((aiUsage.estimatedCostUsd ?? 0) + incCost).toFixed(6));
}

function hashPassphrase(passphrase: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passphrase, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassphrase(candidate: string): boolean {
  const envPasscode = (process.env.LOCAL_ACCESS_PASSCODE ?? '').trim();
  if (envPasscode.length > 0) {
    const a = Buffer.from(candidate);
    const b = Buffer.from(envPasscode);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  if (!state.credential) return false;
  const { hash } = hashPassphrase(candidate, state.credential.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(state.credential.hash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createSession(): string {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  sessions.set(token, { createdAt: now, lastActivityAt: now, expiresAt: now + SESSION_TTL_MS });
  return token;
}

const SESSION_COOKIE_NAME = 'moneydeck_sid';

function extractCookieToken(req: express.Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(eq + 1).trim()) || null;
    }
  }
  return null;
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

function extractSessionAuth(req: express.Request): { token: string | null; viaCookie: boolean } {
  const bearer = extractBearerToken(req);
  if (bearer) return { token: bearer, viaCookie: false };
  if (state.security.allowCookieSession) {
    const cookieTok = extractCookieToken(req);
    if (cookieTok) return { token: cookieTok, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function setSessionCookieIfEnabled(req: express.Request, res: express.Response, token: string): void {
  if (!state.security.allowCookieSession) return;
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = isHttps
    ? `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    : `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
  res.setHeader('Set-Cookie', attrs);
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const attrs = isHttps
    ? `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0`
    : `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  res.setHeader('Set-Cookie', attrs);
}

function isTokenValid(token: string | null): boolean {
  if (!token) return false;
  const session = sessions.get(token);
  if (!session) return false;
  const now = Date.now();
  if (now > session.expiresAt) {
    sessions.delete(token);
    return false;
  }
  const idleLimitMinutes = state.settings.autoLockMinutes;
  if (idleLimitMinutes > 0 && now - session.lastActivityAt > idleLimitMinutes * 60_000) {
    sessions.delete(token);
    return false;
  }
  session.lastActivityAt = now;
  return true;
}

function appendAudit(entry: AuditEntry): void {
  const signed = signAuditEntry(entry, state.auditLog[0]);
  state.auditLog.unshift(signed);
  if (state.auditLog.length > 200) {
    state.auditLog.length = 200;
  }
  appendAuditToMonthlyArchive(LOGS_DIR, signed);
  saveState(state);
}

function checkAndExpireJitElevation(): void {
  if (!state.security.jitElevationUntil) return;
  const untilMs = Date.parse(state.security.jitElevationUntil);
  if (!Number.isFinite(untilMs) || Date.now() >= untilMs) {
    state.security.jitElevationUntil = null;
    if (state.executionMode === 'full-access') {
      state.executionMode = 'approval-required';
      appendAudit({
        id: `jit-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Zero-Trust Guard',
        command: '[JIT Elevation] Expired -> Reverted to Approval Gate',
        riskTier: 'elevated',
        decision: 'executed',
        exitCode: 0,
        durationMs: 0,
        matchedAppName: 'Zero-Trust Guard',
        summary: 'Temporary Full Access window expired; automatically downgraded to Approval Gate.',
      });
    } else {
      saveState(state);
    }
  }
}

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (!isClientIpAllowed(req.ip, state.security.ipAllowlist, state.security.enforceIpAllowlist)) {
    res.status(403).json({
      error: `Client IP (${normalizeClientIp(req.ip)}) is not in the active Zero-Trust IP Allowlist.`,
    });
    return;
  }
  checkAndExpireJitElevation();
  const { token, viaCookie } = extractSessionAuth(req);
  if (!isTokenValid(token)) {
    res.status(401).json({ error: 'Authentication required. Unlock the local vault first.' });
    return;
  }
  // CSRF guard on cookie-authenticated mutations
  if (viaCookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
    const xrw = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = req.headers.host;
    let originMatches = true;
    if (origin && host) {
      try {
        originMatches = new URL(origin).host === host;
      } catch {
        originMatches = false;
      }
    }
    if (xrw !== 'MoneyDeck-SPA' || !originMatches) {
      res.status(403).json({ error: 'Cross-site mutation rejected by cookie session CSRF guard.' });
      return;
    }
  }
  next();
}

function isLoopbackAiConnection(conn: ApiConnectionConfig): boolean {
  if (conn.provider === 'ollama') return true;
  try {
    const parsed = new URL(conn.baseUrl);
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function hydrateConnection(conn: ApiConnectionConfig): ApiConnectionConfig {
  const secretConfigured = isEnvVarConfigured(conn.envVarName);
  const hideGeminiModels =
    conn.provider === 'gemini' && Boolean(conn.envVarName.trim()) && !secretConfigured;
  return {
    ...conn,
    models: hideGeminiModels ? [] : conn.models,
    secretConfigured,
  };
}

function validateAgentEndpoint(endpoint?: string): string | null {
  if (!endpoint || !endpoint.trim()) return null;
  try {
    const parsed = new URL(endpoint.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'Endpoint must use http:// or https:// protocol.';
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host.startsWith('169.254.') ||
      host === 'metadata.google.internal'
    ) {
      return 'Link-local metadata addresses are not allowed.';
    }
    return null;
  } catch {
    return 'Endpoint must be a valid URL.';
  }
}

const VALID_MODES = new Set<ExecutionMode>(['safe-allowlist', 'approval-required', 'full-access']);
const VALID_ACCESS_LEVELS = new Set<AppAccessLevel>(['blocked', 'read-only', 'scoped', 'full-access']);

async function startServer() {
  startTelemetryDaemon({
    getWorkspaceRoot: () => WORKSPACE_ROOT,
    getConnections: () => state.connections,
    getKnownLanDevices: () => state.knownLanDevices,
  });

  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json({ limit: '512kb' }));

  // Health check for local IIS / NSSM monitoring
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'MoneyDeck',
      mode: 'local-iis-node',
    });
  });

  // Auth routes
  app.get('/api/auth/status', (req, res) => {
    const envPasscodeActive = (process.env.LOCAL_ACCESS_PASSCODE ?? '').trim().length > 0;
    const needsSetup = !envPasscodeActive && state.credential === null;
    const { token, viaCookie } = extractSessionAuth(req);
    const authenticated = isTokenValid(token);
    const rateStatus = evaluateLoginRateLimit(loginAttemptTrackers, req.ip);
    res.json({
      authenticated,
      needsSetup,
      envPasscodeActive,
      totpRequired: Boolean(state.security.totpEnabled && state.totpSecret),
      lockedOutSeconds: rateStatus.locked ? rateStatus.remainingSeconds : 0,
      allowCookieSession: Boolean(state.security.allowCookieSession),
      cookieSessionActive: authenticated && viaCookie,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const envPasscodeActive = (process.env.LOCAL_ACCESS_PASSCODE ?? '').trim().length > 0;
    if (envPasscodeActive || state.credential !== null) {
      res.status(403).json({ error: 'Vault passphrase is already configured.' });
      return;
    }
    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase.trim() : '';
    if (passphrase.length < 8) {
      res.status(400).json({ error: 'Passphrase must be at least 8 characters long.' });
      return;
    }
    const { salt, hash } = hashPassphrase(passphrase);
    state.credential = { salt, hash, claimedAt: new Date().toISOString() };
    saveState(state);
    const token = createSession();
    setSessionCookieIfEnabled(req, res, token);
    res.status(201).json({ token });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!isClientIpAllowed(req.ip, state.security.ipAllowlist, state.security.enforceIpAllowlist)) {
      res.status(403).json({
        error: `Client IP (${normalizeClientIp(req.ip)}) is blocked by Zero-Trust IP Allowlist.`,
      });
      return;
    }

    const rateCheck = evaluateLoginRateLimit(loginAttemptTrackers, req.ip);
    if (rateCheck.locked) {
      res.status(429).json({
        error: `Too many failed login attempts. Vault locked for ${rateCheck.remainingSeconds}s.`,
        lockedOutSeconds: rateCheck.remainingSeconds,
      });
      return;
    }

    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase.trim() : '';
    const totpCode = typeof req.body?.totpCode === 'string' ? req.body.totpCode.trim() : '';
    if (!passphrase) {
      res.status(400).json({ error: 'Passphrase is required.' });
      return;
    }
    if (!verifyPassphrase(passphrase)) {
      const failStatus = recordFailedLoginAttempt(
        loginAttemptTrackers,
        req.ip,
        state.security.maxFailedLoginAttempts,
        state.security.lockoutMinutes
      );
      appendAudit({
        id: `auth-fail-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: `IP ${normalizeClientIp(req.ip)}`,
        command: `[Vault Login] Failed attempt (${failStatus.failures}/${state.security.maxFailedLoginAttempts})`,
        riskTier: failStatus.locked ? 'destructive' : 'elevated',
        decision: 'blocked',
        exitCode: 401,
        durationMs: 1,
        matchedAppName: 'Vault Security',
        summary: failStatus.locked
          ? `Brute-force lockout triggered for ${state.security.lockoutMinutes} minutes.`
          : 'Incorrect vault passphrase.',
      });
      res.status(401).json({
        error: failStatus.locked
          ? `Maximum attempts reached. Vault locked for ${failStatus.remainingSeconds}s.`
          : 'Incorrect passphrase. Please try again.',
      });
      return;
    }

    if (state.security.totpEnabled && state.totpSecret) {
      if (!totpCode) {
        res.status(401).json({
          error: '6-digit TOTP 2FA authenticator code is required.',
          totpRequired: true,
        });
        return;
      }
      if (!verifyTotpCode(state.totpSecret, totpCode)) {
        const failStatus = recordFailedLoginAttempt(
          loginAttemptTrackers,
          req.ip,
          state.security.maxFailedLoginAttempts,
          state.security.lockoutMinutes
        );
        appendAudit({
          id: `2fa-fail-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          actor: `IP ${normalizeClientIp(req.ip)}`,
          command: `[Vault 2FA] Invalid TOTP code (${failStatus.failures}/${state.security.maxFailedLoginAttempts})`,
          riskTier: 'elevated',
          decision: 'blocked',
          exitCode: 401,
          durationMs: 1,
          matchedAppName: 'Vault Security',
          summary: 'Invalid 6-digit TOTP 2FA code submitted.',
        });
        res.status(401).json({ error: 'Invalid 6-digit TOTP 2FA code.' });
        return;
      }
    }

    loginAttemptTrackers.delete(normalizeClientIp(req.ip));
    const token = createSession();
    setSessionCookieIfEnabled(req, res, token);
    res.json({ token });
  });

  app.post('/api/auth/logout', (req, res) => {
    const { token } = extractSessionAuth(req);
    if (token) {
      sessions.delete(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-passphrase', requireAuth, (req, res) => {
    const envPasscodeActive = (process.env.LOCAL_ACCESS_PASSCODE ?? '').trim().length > 0;
    if (envPasscodeActive) {
      res.status(400).json({
        error: 'Passphrase is managed by LOCAL_ACCESS_PASSCODE in your server .env file.',
      });
      return;
    }
    const currentPassphrase =
      typeof req.body?.currentPassphrase === 'string' ? req.body.currentPassphrase.trim() : '';
    const newPassphrase =
      typeof req.body?.newPassphrase === 'string' ? req.body.newPassphrase.trim() : '';
    if (!currentPassphrase || !verifyPassphrase(currentPassphrase)) {
      res.status(401).json({ error: 'Current passphrase is incorrect.' });
      return;
    }
    if (newPassphrase.length < 8) {
      res.status(400).json({ error: 'New passphrase must be at least 8 characters long.' });
      return;
    }
    const { salt, hash } = hashPassphrase(newPassphrase);
    state.credential = { salt, hash, claimedAt: new Date().toISOString() };
    saveState(state);
    appendAudit({
      id: `auth-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: '[Vault] Passphrase Rotated',
      riskTier: 'elevated',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Vault Security',
      summary: 'Local vault passphrase updated via scrypt hash.',
    });
    res.json({ ok: true });
  });

  // Advanced Settings & Backup/Restore
  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({ settings: state.settings, aiUsage });
  });

  app.put('/api/settings', requireAuth, (req, res) => {
    state.settings = sanitizeDeckSettings(req.body?.settings ?? req.body, state.settings);
    saveState(state);
    res.json({ settings: state.settings });
  });

  app.get('/api/settings/backup', requireAuth, (_req, res) => {
    const bundle = buildSafeSettingsBackup(state);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="moneydeck-backup.json"');
    res.send(JSON.stringify(bundle, null, 2));
  });

  app.post('/api/settings/restore', requireAuth, (req, res) => {
    const validated = validateBackupRestorePayload(req.body?.backup ?? req.body, state.settings);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const d = validated.data;
    if (d.executionMode) state.executionMode = d.executionMode;
    if (d.settings) state.settings = d.settings;
    if (d.scripts && d.scripts.length > 0) state.scripts = d.scripts;
    if (d.jobs) state.jobs = d.jobs;
    if (d.agents && d.agents.length > 0) state.agents = mergeBuiltIns(d.agents, DEFAULT_AGENTS);
    if (d.apps && d.apps.length > 0) state.apps = mergeBuiltIns(d.apps, DEFAULT_APPS);
    if (d.connections && d.connections.length > 0) {
      const safeConnections = d.connections.filter((c) => {
        const urlErr = validateConnectionUrl(c.baseUrl, c.provider);
        const envErr = c.envVarName ? validateEnvVarName(c.envVarName) : null;
        return !urlErr && !envErr;
      });
      if (safeConnections.length > 0) {
        state.connections = mergeBuiltIns(safeConnections, DEFAULT_CONNECTIONS);
      }
    }
    saveState(state);
    appendAudit({
      id: `cfg-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: '[Settings] Restored JSON Backup',
      riskTier: 'elevated',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Configuration',
      summary: 'Restored MoneyDeck preferences, macros, jobs, and agents from JSON backup.',
    });
    res.json({
      ok: true,
      settings: state.settings,
      executionMode: state.executionMode,
      scripts: state.scripts,
      jobs: state.jobs,
      agents: state.agents,
      apps: state.apps,
      connections: state.connections.map(hydrateConnection),
    });
  });

  // Protected API routes
  app.get('/api/system/info', requireAuth, (_req, res) => {
    const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
    const geminiConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
    res.json({
      platform: os.platform(),
      arch: os.arch(),
      nodeVersion: process.version,
      hostname: os.hostname(),
      workspaceRoot: WORKSPACE_ROOT,
      localPowerShellEnabled: ALLOW_LOCAL_POWERSHELL,
      isWindowsHost: process.platform === 'win32',
      geminiConfigured,
      modelName: geminiConfigured ? GEMINI_MODEL : 'Local / Setup Required',
      availableModels: geminiConfigured ? AVAILABLE_MODELS : [],
    });
  });

  app.get('/api/system/metrics', requireAuth, (_req, res) => {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0;
    const cpus = os.cpus();
    const loadAvg = os.loadavg();
    res.json({
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      cpuCount: cpus.length,
      cpuModel: cpus[0]?.model ?? 'Local CPU',
      loadAvg1m: Number((loadAvg[0] ?? 0).toFixed(2)),
      totalMemoryGb: Number((totalMem / 1024 ** 3).toFixed(2)),
      freeMemoryGb: Number((freeMem / 1024 ** 3).toFixed(2)),
      usedMemoryPct: usedPct,
      uptimeSeconds: Math.round(os.uptime()),
      processUptimeSeconds: Math.round(process.uptime()),
      processRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      workspaceExists: fs.existsSync(WORKSPACE_ROOT),
      workspaceRoot: WORKSPACE_ROOT,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/system/resources', requireAuth, async (req, res) => {
    try {
      const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
      const snapshot = await getCachedOrFreshResourceSnapshot(forceFresh);
      res.json(snapshot);
    } catch {
      res.status(500).json({ error: 'Unable to sample live host resources.' });
    }
  });

  // Zero-Latency Pre-Warmed Telemetry Bootstrap (45-Sample Ring Buffer + All Subsystem Caches)
  app.get('/api/telemetry/bootstrap', requireAuth, async (_req, res) => {
    try {
      const payload = await getTelemetryBootstrapPayload();
      res.json(payload);
    } catch {
      res.status(500).json({ error: 'Unable to build telemetry bootstrap payload.' });
    }
  });

  // Live Multiplexed Server-Sent Events (SSE) Telemetry Push Stream
  app.get('/api/telemetry/stream', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const unsubscribe = subscribeTelemetryStream((eventName, payload) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    });

    const keepAliveTimer = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        // Ignore write error on closed socket
      }
    }, 15_000);
    keepAliveTimer.unref?.();

    req.on('close', () => {
      clearInterval(keepAliveTimer);
      unsubscribe();
    });
  });

  app.post('/api/diagnostics/gemini', requireAuth, async (req, res) => {
    const requestedConnectionId =
      typeof req.body?.connectionId === 'string' ? req.body.connectionId.trim() : '';
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    const targetConn =
      state.connections.find((c) => c.id === requestedConnectionId) ??
      state.connections.find((c) => c.id === 'conn-gemini') ??
      state.connections[0];

    const result = await testApiConnection(targetConn, requestedModel || targetConn.defaultModel);
    res.json(result);
  });

  // Multi-provider API Connections & Model Registry CRUD
  const VALID_PROVIDERS = new Set<ApiProviderType>([
    'gemini',
    'ollama',
    'openai-compatible',
    'anthropic',
  ]);

  app.get('/api/connections', requireAuth, (_req, res) => {
    res.json({ connections: state.connections.map(hydrateConnection) });
  });

  app.post('/api/connections', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const provider = req.body?.provider as ApiProviderType;
    const baseUrl = typeof req.body?.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
    const envVarName = typeof req.body?.envVarName === 'string' ? req.body.envVarName.trim() : '';
    const description =
      typeof req.body?.description === 'string' && req.body.description.trim()
        ? req.body.description.trim().slice(0, 220)
        : 'Custom API provider connection.';
    const models = sanitizeModelList(req.body?.models);

    if (!name || name.length > 80) {
      res.status(400).json({ error: 'Connection name is required (max 80 characters).' });
      return;
    }
    if (!VALID_PROVIDERS.has(provider)) {
      res.status(400).json({ error: 'Unsupported provider type.' });
      return;
    }
    const urlError = validateConnectionUrl(baseUrl, provider);
    if (urlError) {
      res.status(400).json({ error: urlError });
      return;
    }
    const envError = validateEnvVarName(envVarName);
    if (envError) {
      res.status(400).json({ error: envError });
      return;
    }
    if (models.length === 0) {
      res.status(400).json({ error: 'Provide at least one model ID for this connection.' });
      return;
    }

    const newConn: ApiConnectionConfig = {
      id: `conn-${crypto.randomUUID().slice(0, 8)}`,
      name,
      provider,
      baseUrl: baseUrl || 'https://generativelanguage.googleapis.com',
      envVarName,
      models,
      defaultModel: models[0],
      enabled: true,
      isBuiltIn: false,
      description,
      createdAt: new Date().toISOString(),
    };
    state.connections.push(newConn);
    saveState(state);
    res.status(201).json({ connection: hydrateConnection(newConn) });
  });

  app.patch('/api/connections/:id', requireAuth, (req, res) => {
    const target = state.connections.find((c) => c.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'API connection not found.' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      target.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.baseUrl === 'string') {
      const nextUrl = req.body.baseUrl.trim();
      const urlErr = validateConnectionUrl(nextUrl, target.provider);
      if (urlErr) {
        res.status(400).json({ error: urlErr });
        return;
      }
      target.baseUrl = nextUrl || target.baseUrl;
    }
    if (typeof req.body?.envVarName === 'string') {
      const nextEnv = req.body.envVarName.trim();
      const envErr = validateEnvVarName(nextEnv);
      if (envErr) {
        res.status(400).json({ error: envErr });
        return;
      }
      target.envVarName = nextEnv;
    }
    if (req.body?.models !== undefined) {
      const sanitized = sanitizeModelList(req.body.models);
      if (sanitized.length === 0) {
        res.status(400).json({ error: 'At least one model ID is required.' });
        return;
      }
      target.models = sanitized;
      if (!target.models.includes(target.defaultModel)) {
        target.defaultModel = target.models[0];
      }
    }
    if (typeof req.body?.defaultModel === 'string' && req.body.defaultModel.trim()) {
      const candidate = req.body.defaultModel.trim();
      if (target.models.includes(candidate)) {
        target.defaultModel = candidate;
      }
    }
    if (typeof req.body?.enabled === 'boolean') {
      target.enabled = req.body.enabled;
    }

    saveState(state);
    res.json({ connection: hydrateConnection(target) });
  });

  app.delete('/api/connections/:id', requireAuth, (req, res) => {
    const idx = state.connections.findIndex((c) => c.id === req.params.id && !c.isBuiltIn);
    if (idx === -1) {
      res.status(404).json({ error: 'Custom API connection not found or built-in cannot be deleted.' });
      return;
    }
    state.connections.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  app.post('/api/connections/:id/test', requireAuth, async (req, res) => {
    const target = state.connections.find((c) => c.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'API connection not found.' });
      return;
    }
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    const result = await testApiConnection(target, requestedModel || target.defaultModel);
    res.json(result);
  });

  app.post('/api/connections/:id/discover', requireAuth, async (req, res) => {
    const target = state.connections.find((c) => c.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'API connection not found.' });
      return;
    }
    try {
      const discovered = await discoverConnectionModels(target);
      if (discovered.length > 0) {
        target.models = sanitizeModelList([...discovered, ...target.models]);
        if (!target.models.includes(target.defaultModel)) {
          target.defaultModel = target.models[0];
        }
        saveState(state);
      }
      res.json({
        discoveredCount: discovered.length,
        connection: hydrateConnection(target),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to discover models from endpoint.',
      });
    }
  });

  // Multi-Workspace Manager (Create, Switch & Delete Isolated Workspaces)
  app.get('/api/workspaces', requireAuth, (_req, res) => {
    syncActiveWorkspaceRoot(state);
    res.json({
      activeWorkspaceId: state.activeWorkspaceId,
      activeWorkspaceRoot: WORKSPACE_ROOT,
      workspaces: state.workspaces.map(hydrateWorkspaceProfile),
    });
  });

  app.post('/api/workspaces', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 64) : '';
    const rootPath = typeof req.body?.rootPath === 'string' ? req.body.rootPath.trim() : '';
    const description =
      typeof req.body?.description === 'string'
        ? req.body.description.trim().slice(0, 160)
        : 'Custom confined workspace directory.';
    const activate = req.body?.activate !== false;

    if (!name || !rootPath) {
      res.status(400).json({ error: 'Workspace name and folder path are required.' });
      return;
    }

    try {
      const { displayPath, resolvedPath } = validateAndResolveWorkspaceProfilePath(
        DEFAULT_WORKSPACE_ROOT,
        rootPath,
        { createIfMissing: true }
      );

      // Seed a quick README.md if the newly created workspace folder is empty
      if (fs.existsSync(resolvedPath) && fs.readdirSync(resolvedPath).length === 0) {
        fs.writeFileSync(
          path.join(resolvedPath, 'README.md'),
          `# ${name}\n\nMoneyDeck confined workspace initialized at \`${displayPath}\`.\n`,
          'utf8'
        );
      }

      const newProfile: WorkspaceProfile = {
        id: `ws-${crypto.randomUUID().slice(0, 8)}`,
        name,
        rootPath: displayPath,
        resolvedPath,
        description,
        isBuiltIn: false,
        existsOnDisk: fs.existsSync(resolvedPath),
        createdAt: new Date().toISOString(),
      };

      state.workspaces.push(newProfile);
      if (activate) {
        state.activeWorkspaceId = newProfile.id;
        syncActiveWorkspaceRoot(state);
      }
      saveState(state);

      appendAudit({
        id: `ws-add-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Local Operator',
        command: `[Create Workspace] ${name} (${displayPath})`,
        riskTier: 'standard',
        decision: 'executed',
        exitCode: 0,
        durationMs: 3,
        matchedAppName: 'Workspace Manager',
        summary: `Initialized workspace "${name}" at ${resolvedPath}`,
      });

      res.status(201).json({
        activeWorkspaceId: state.activeWorkspaceId,
        activeWorkspaceRoot: WORKSPACE_ROOT,
        workspace: hydrateWorkspaceProfile(newProfile),
        workspaces: state.workspaces.map(hydrateWorkspaceProfile),
      });
    } catch (err: unknown) {
      if (err instanceof WorkspaceFsError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create workspace.',
      });
    }
  });

  app.post('/api/workspaces/switch', requireAuth, (req, res) => {
    const workspaceId = typeof req.body?.workspaceId === 'string' ? req.body.workspaceId.trim() : '';
    const target = state.workspaces.find((w) => w.id === workspaceId);
    if (!target) {
      res.status(404).json({ error: 'Workspace profile not found.' });
      return;
    }

    state.activeWorkspaceId = target.id;
    const activeRoot = syncActiveWorkspaceRoot(state);
    if (fs.existsSync(activeRoot) && fs.readdirSync(activeRoot).length === 0) {
      fs.writeFileSync(
        path.join(activeRoot, 'README.md'),
        `# ${target.name}\n\nMoneyDeck workspace: ${target.description}\n`,
        'utf8'
      );
    }
    saveState(state);

    appendAudit({
      id: `ws-sw-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[Switch Workspace] ${target.name} (${target.rootPath})`,
      riskTier: 'read-only',
      decision: 'executed',
      exitCode: 0,
      durationMs: 2,
      matchedAppName: 'Workspace Manager',
      summary: `Switched active workspace root to ${activeRoot}`,
    });

    res.json({
      activeWorkspaceId: state.activeWorkspaceId,
      activeWorkspaceRoot: WORKSPACE_ROOT,
      workspaces: state.workspaces.map(hydrateWorkspaceProfile),
    });
  });

  app.delete('/api/workspaces/:id', requireAuth, (req, res) => {
    const idx = state.workspaces.findIndex((w) => w.id === req.params.id && !w.isBuiltIn);
    if (idx === -1) {
      res.status(404).json({ error: 'Custom workspace not found or built-in workspace cannot be removed.' });
      return;
    }
    const [removed] = state.workspaces.splice(idx, 1);
    if (state.activeWorkspaceId === removed.id) {
      state.activeWorkspaceId = 'ws-primary';
      syncActiveWorkspaceRoot(state);
    }
    saveState(state);
    res.json({
      activeWorkspaceId: state.activeWorkspaceId,
      activeWorkspaceRoot: WORKSPACE_ROOT,
      workspaces: state.workspaces.map(hydrateWorkspaceProfile),
    });
  });

  // Confined Workspace File Explorer (WORKSPACE_ROOT only)
  app.get('/api/workspace/tree', requireAuth, (req, res) => {
    const dir = typeof req.query.dir === 'string' ? req.query.dir : '';
    try {
      syncActiveWorkspaceRoot(state);
      const listing = listWorkspaceDirectory(WORKSPACE_ROOT, dir);
      res.json({
        workspaceRoot: WORKSPACE_ROOT,
        ...listing,
      });
    } catch (err: unknown) {
      if (err instanceof WorkspaceFsError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to list workspace directory.' });
    }
  });

  app.get('/api/workspace/file', requireAuth, (req, res) => {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    try {
      const file = readWorkspaceFile(WORKSPACE_ROOT, filePath);
      res.json({ file });
    } catch (err: unknown) {
      if (err instanceof WorkspaceFsError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to read workspace file.' });
    }
  });

  app.put('/api/workspace/file', requireAuth, (req, res) => {
    const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    try {
      const file = writeWorkspaceFile(WORKSPACE_ROOT, filePath, content);
      appendAudit({
        id: `fs-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Local Operator',
        command: `[Save File] ${file.relativePath}`,
        riskTier: 'standard',
        decision: 'executed',
        exitCode: 0,
        durationMs: 1,
        matchedAppName: 'Workspace Explorer',
        summary: `Saved ${file.size} bytes inside workspace root`,
      });
      res.json({ file });
    } catch (err: unknown) {
      if (err instanceof WorkspaceFsError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to save workspace file.' });
    }
  });

  app.post('/api/workspace/mkdir', requireAuth, (req, res) => {
    const dirPath = typeof req.body?.path === 'string' ? req.body.path : '';
    try {
      const created = createWorkspaceDirectory(WORKSPACE_ROOT, dirPath);
      res.status(201).json(created);
    } catch (err: unknown) {
      if (err instanceof WorkspaceFsError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to create workspace folder.' });
    }
  });

  // Saved PowerShell Scripts & Macros CRUD
  const VALID_SCRIPT_CATEGORIES = new Set<SavedScript['category']>([
    'Diagnostics',
    'Git & Dev',
    'IIS & Services',
    'Storage',
    'Custom',
  ]);

  app.get('/api/scripts', requireAuth, (_req, res) => {
    res.json({ scripts: state.scripts });
  });

  app.post('/api/scripts', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const description =
      typeof req.body?.description === 'string' && req.body.description.trim()
        ? req.body.description.trim()
        : 'Custom saved PowerShell macro.';
    const category = req.body?.category as SavedScript['category'];
    const pinned = req.body?.pinned === true;

    if (!name || !command) {
      res.status(400).json({ error: 'Macro name and PowerShell command are required.' });
      return;
    }
    if (command.length > 2000) {
      res.status(400).json({ error: 'Macro command must be 2000 characters or fewer.' });
      return;
    }

    const tags = Array.isArray(req.body?.tags)
      ? (req.body.tags as unknown[]).filter((t): t is string => typeof t === 'string').map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 8)
      : [];
    const parameters = extractTemplateVariables(command);
    const chainedCommands = Array.isArray(req.body?.chainedCommands)
      ? (req.body.chainedCommands as unknown[]).filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim().slice(0, 1000)).slice(0, 6)
      : [];

    const newScript: SavedScript = {
      id: `script-${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      category: VALID_SCRIPT_CATEGORIES.has(category) ? category : 'Custom',
      command,
      description: description.slice(0, 240),
      pinned,
      tags,
      parameters,
      chainedCommands,
      isBuiltIn: false,
      createdAt: new Date().toISOString(),
      lastRunAt: null,
    };
    state.scripts.unshift(newScript);
    saveState(state);
    res.status(201).json({ script: newScript });
  });

  app.patch('/api/scripts/:id', requireAuth, (req, res) => {
    const target = state.scripts.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Saved macro not found.' });
      return;
    }
    if (typeof req.body?.pinned === 'boolean') {
      target.pinned = req.body.pinned;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      target.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.command === 'string' && req.body.command.trim()) {
      target.command = req.body.command.trim().slice(0, 2000);
      target.parameters = extractTemplateVariables(target.command);
    }
    if (typeof req.body?.description === 'string') {
      target.description = req.body.description.trim().slice(0, 240);
    }
    if (Array.isArray(req.body?.tags)) {
      target.tags = (req.body.tags as unknown[]).filter((t): t is string => typeof t === 'string').map((t) => t.trim().slice(0, 24)).filter(Boolean).slice(0, 8);
    }
    if (Array.isArray(req.body?.chainedCommands)) {
      target.chainedCommands = (req.body.chainedCommands as unknown[]).filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim().slice(0, 1000)).slice(0, 6);
    }
    if (VALID_SCRIPT_CATEGORIES.has(req.body?.category)) {
      target.category = req.body.category as SavedScript['category'];
    }
    if (req.body?.markRun === true) {
      target.lastRunAt = new Date().toISOString();
    }
    saveState(state);
    res.json({ script: target });
  });

  app.delete('/api/scripts/:id', requireAuth, (req, res) => {
    const idx = state.scripts.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Saved macro not found.' });
      return;
    }
    state.scripts.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  app.get('/api/policies', requireAuth, (_req, res) => {
    res.json({
      executionMode: state.executionMode,
      apps: state.apps,
    });
  });

  app.put('/api/policies/mode', requireAuth, (req, res) => {
    const mode = req.body?.executionMode as ExecutionMode;
    if (!VALID_MODES.has(mode)) {
      res.status(400).json({ error: 'Invalid execution mode.' });
      return;
    }
    state.executionMode = mode;
    saveState(state);
    res.json({ executionMode: state.executionMode });
  });

  app.patch('/api/policies/apps/:id', requireAuth, (req, res) => {
    const appId = req.params.id;
    const accessLevel = req.body?.accessLevel as AppAccessLevel;
    const allowedPaths = typeof req.body?.allowedPaths === 'string' ? req.body.allowedPaths.trim() : undefined;

    if (!VALID_ACCESS_LEVELS.has(accessLevel)) {
      res.status(400).json({ error: 'Invalid access level.' });
      return;
    }
    const target = state.apps.find((a) => a.id === appId);
    if (!target) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    target.accessLevel = accessLevel;
    if (allowedPaths) {
      target.allowedPaths = allowedPaths;
    }
    saveState(state);
    res.json({ app: target });
  });

  app.post('/api/policies/apps/bulk', requireAuth, (req, res) => {
    const accessLevel = req.body?.accessLevel as AppAccessLevel;
    const resetDefaults = req.body?.resetDefaults === true;

    if (resetDefaults) {
      const customApps = state.apps.filter((a) => a.isCustom);
      state.apps = [...DEFAULT_APPS.map((a) => ({ ...a })), ...customApps];
      state.executionMode = 'approval-required';
      saveState(state);
      res.json({ executionMode: state.executionMode, apps: state.apps });
      return;
    }

    if (!VALID_ACCESS_LEVELS.has(accessLevel)) {
      res.status(400).json({ error: 'Invalid access level.' });
      return;
    }
    state.apps = state.apps.map((a) => ({ ...a, accessLevel }));
    saveState(state);
    res.json({ executionMode: state.executionMode, apps: state.apps });
  });

  app.post('/api/policies/apps', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const executable = typeof req.body?.executable === 'string' ? req.body.executable.trim().toLowerCase() : '';
    const category = req.body?.category as AppPermission['category'];
    const accessLevel = (req.body?.accessLevel as AppAccessLevel) ?? 'scoped';
    const allowedPaths =
      typeof req.body?.allowedPaths === 'string' && req.body.allowedPaths.trim()
        ? req.body.allowedPaths.trim()
        : 'Workspace Root';
    const description =
      typeof req.body?.description === 'string' && req.body.description.trim()
        ? req.body.description.trim()
        : 'Custom registered local application.';

    if (!name || !executable || !/^[a-z0-9._-]+$/i.test(executable)) {
      res.status(400).json({
        error: 'Provide a valid application name and executable command (letters, numbers, ., _, -).',
      });
      return;
    }
    if (!VALID_ACCESS_LEVELS.has(accessLevel)) {
      res.status(400).json({ error: 'Invalid access level.' });
      return;
    }

    const newApp: AppPermission = {
      id: `app-${crypto.randomUUID().slice(0, 8)}`,
      name,
      category: ['Development', 'System', 'Runtime', 'Containers', 'Utilities'].includes(category)
        ? category
        : 'Utilities',
      executable,
      aliases: [executable],
      accessLevel,
      allowedPaths,
      description,
      isCustom: true,
    };
    state.apps.push(newApp);
    saveState(state);
    res.status(201).json({ app: newApp });
  });

  app.delete('/api/policies/apps/:id', requireAuth, (req, res) => {
    const idx = state.apps.findIndex((a) => a.id === req.params.id && a.isCustom);
    if (idx === -1) {
      res.status(404).json({ error: 'Custom application not found.' });
      return;
    }
    state.apps.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  // Shell evaluation & execution (honors customDenylist, customAllowlist, commandTimeoutSec, and Exfiltration Scanner)
  function evaluateCommandWithExfiltrationGuard(command: string) {
    const baseEval = evaluateCommandPolicy(command, state.executionMode, state.apps, {
      customDenylist: state.settings.customDenylist,
      customAllowlist: state.settings.customAllowlist,
    });
    if (!state.security.exfiltrationScannerEnabled) {
      return baseEval;
    }
    const exfil = scanCommandForExfiltration(command);
    if (exfil.status === 'clean') {
      return baseEval;
    }
    const mergedReasons = [
      ...exfil.findings.map((f) => `[Exfiltration Guard] ${f}`),
      ...baseEval.reasons,
    ];
    if (exfil.status === 'critical') {
      return {
        ...baseEval,
        riskTier: 'destructive' as const,
        isDestructive: true,
        decision:
          state.executionMode === 'safe-allowlist'
            ? ('block' as const)
            : ('require-approval' as const),
        reasons: mergedReasons,
      };
    }
    return {
      ...baseEval,
      riskTier: baseEval.riskTier === 'read-only' ? ('elevated' as const) : baseEval.riskTier,
      decision:
        baseEval.decision === 'allow' && state.executionMode !== 'full-access'
          ? ('require-approval' as const)
          : baseEval.decision,
      reasons: mergedReasons,
    };
  }

  app.post('/api/shell/evaluate', requireAuth, (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command : '';
    const evaluation = evaluateCommandWithExfiltrationGuard(command);
    res.json({ evaluation });
  });

  app.post('/api/shell/execute', requireAuth, async (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const requestedCwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
    const approved = req.body?.approved === true;
    const actor = typeof req.body?.actor === 'string' && req.body.actor.trim() ? req.body.actor.trim() : 'Local Operator';

    if (!command || command.length > 16000) {
      res.status(400).json({ error: 'Command must be between 1 and 16000 characters.' });
      return;
    }

    const evaluation = evaluateCommandWithExfiltrationGuard(command);
    const id = `cmd-${crypto.randomUUID().slice(0, 8)}`;

    if (evaluation.decision === 'block') {
      appendAudit({
        id,
        timestamp: new Date().toISOString(),
        actor,
        command,
        riskTier: evaluation.riskTier,
        decision: 'blocked',
        exitCode: null,
        durationMs: 0,
        matchedAppName: evaluation.matchedAppName,
        summary: evaluation.reasons[0] ?? 'Blocked by policy.',
      });
      res.status(403).json({
        error: evaluation.reasons[0] ?? 'Command blocked by active security policy.',
        evaluation,
      });
      return;
    }

    if (evaluation.decision === 'require-approval' && !approved) {
      res.status(202).json({
        requiresApproval: true,
        evaluation,
      });
      return;
    }

    const cwd = resolveConfinedCwd(WORKSPACE_ROOT, requestedCwd);
    const result = await executePowerShellCommand({
      id,
      command,
      cwd,
      workspaceRoot: WORKSPACE_ROOT,
      evaluation,
      actor,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
      timeoutMs: state.settings.commandTimeoutSec * 1000,
    });

    appendAudit({
      id: result.id,
      timestamp: result.timestamp,
      actor,
      command: result.command,
      riskTier: evaluation.riskTier,
      decision: evaluation.decision === 'require-approval' ? 'approved-and-executed' : 'executed',
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      matchedAppName: evaluation.matchedAppName,
      summary:
        result.exitCode === 0
          ? `Completed via ${result.executionEngine}`
          : `Exited with code ${result.exitCode}`,
    });

    res.json({ result });
  });

  // Live Streaming PowerShell Execution (SSE) + Process Kill
  app.post('/api/shell/stream', requireAuth, (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const requestedCwd = typeof req.body?.cwd === 'string' ? req.body.cwd : undefined;
    const approved = req.body?.approved === true;
    const actor =
      typeof req.body?.actor === 'string' && req.body.actor.trim()
        ? req.body.actor.trim()
        : 'Local Operator';

    if (!command || command.length > 16000) {
      res.status(400).json({ error: 'Command must be between 1 and 16000 characters.' });
      return;
    }

    const evaluation = evaluateCommandWithExfiltrationGuard(command);
    const jobId = `job-${crypto.randomUUID().slice(0, 8)}`;

    if (evaluation.decision === 'block') {
      appendAudit({
        id: jobId,
        timestamp: new Date().toISOString(),
        actor,
        command,
        riskTier: evaluation.riskTier,
        decision: 'blocked',
        exitCode: null,
        durationMs: 0,
        matchedAppName: evaluation.matchedAppName,
        summary: evaluation.reasons[0] ?? 'Blocked by policy.',
      });
      res.status(403).json({
        error: evaluation.reasons[0] ?? 'Command blocked by active security policy.',
        evaluation,
      });
      return;
    }

    if (evaluation.decision === 'require-approval' && !approved) {
      res.status(202).json({
        requiresApproval: true,
        evaluation,
      });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    writeEvent('start', { jobId, command, evaluation });

    const shellType = req.body?.shellType === 'wsl' ? 'wsl' : 'powershell';
    const wslDistro = typeof req.body?.wslDistro === 'string' ? req.body.wslDistro.trim() : undefined;

    const cwd = resolveConfinedCwd(WORKSPACE_ROOT, requestedCwd);
    const activeJob = startStreamingPowerShellCommand({
      id: jobId,
      command,
      cwd,
      workspaceRoot: WORKSPACE_ROOT,
      evaluation,
      actor,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
      timeoutMs: state.settings.commandTimeoutSec * 1000,
      shellType,
      wslDistro,
      onChunk: (stream, text) => {
        writeEvent('chunk', { jobId, stream, text });
      },
      onComplete: (result) => {
        activeStreamJobs.delete(jobId);
        appendAudit({
          id: result.id,
          timestamp: result.timestamp,
          actor,
          command: result.command,
          riskTier: evaluation.riskTier,
          decision:
            evaluation.decision === 'require-approval' ? 'approved-and-executed' : 'executed',
          exitCode: result.exitCode,
          durationMs: result.durationMs,
          matchedAppName: evaluation.matchedAppName,
          summary:
            result.exitCode === 0
              ? `Streamed via ${result.executionEngine}`
              : `Stream exited with code ${result.exitCode}`,
        });
        writeEvent('done', { jobId, result });
        if (!res.writableEnded) res.end();
      },
    });

    activeStreamJobs.set(jobId, activeJob);
    res.on('close', () => {
      if (res.writableEnded) return;
      const running = activeStreamJobs.get(jobId);
      if (running) {
        running.kill();
        activeStreamJobs.delete(jobId);
      }
    });
  });

  app.post('/api/shell/kill/:jobId', requireAuth, (req, res) => {
    const job = activeStreamJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Running process not found or already completed.' });
      return;
    }
    const killed = job.kill();
    activeStreamJobs.delete(req.params.jobId);
    res.json({ ok: killed });
  });

  function resolveAuthorizedAiCall(
    requestedConn: ApiConnectionConfig | undefined,
    rawText: string
  ):
    | {
        ok: true;
        primaryConnection: ApiConnectionConfig;
        allowedPool: ApiConnectionConfig[];
        scrubbedText: string;
        redactionCount: number;
      }
    | { ok: false; status: number; error: string } {
    if (!requestedConn) {
      return { ok: false, status: 503, error: 'No enabled AI connection available.' };
    }
    let effectiveConnection = requestedConn;
    if (state.security.airGappedAiOnly && !isLoopbackAiConnection(requestedConn)) {
      const localAlt = state.connections.find((c) => c.enabled && isLoopbackAiConnection(c));
      if (!localAlt) {
        return {
          ok: false,
          status: 403,
          error:
            'Strict Local-Only AI (Air-Gapped Mode) is active. Cloud AI providers are blocked; enable a local Ollama or LM Studio loopback connection.',
        };
      }
      effectiveConnection = localAlt;
    }
    const allowedPool = state.security.airGappedAiOnly
      ? state.connections.filter(isLoopbackAiConnection)
      : state.connections;
    const dlpResult =
      state.security.outboundDlpRedaction && !isLoopbackAiConnection(effectiveConnection)
        ? scrubOutboundTextForDlp(rawText)
        : { scrubbedText: rawText, redactionCount: 0, categories: [] };
    return {
      ok: true,
      primaryConnection: effectiveConnection,
      allowedPool,
      scrubbedText: dlpResult.scrubbedText,
      redactionCount: dlpResult.redactionCount,
    };
  }

  // Scheduled Jobs CRUD & Manual Run
  async function executeScheduledJob(job: ScheduledJob, triggeredBy: string): Promise<ScheduledJob> {
    const evaluation = evaluateCommandPolicy(job.command, state.executionMode, state.apps, {
      customDenylist: state.settings.customDenylist,
      customAllowlist: state.settings.customAllowlist,
    });
    const nowIso = new Date().toISOString();
    job.lastRunAt = nowIso;
    job.nextRunAt = job.enabled ? computeNextRunIso(job.intervalMinutes) : null;
    job.runCount += 1;

    if (evaluation.decision === 'block') {
      job.lastExitCode = 126;
      job.lastSummary = `Blocked: ${evaluation.reasons[0] ?? 'Policy denied'}`;
      appendAudit({
        id: `sched-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: nowIso,
        actor: `Scheduler (${triggeredBy})`,
        command: job.command,
        riskTier: evaluation.riskTier,
        decision: 'blocked',
        exitCode: 126,
        durationMs: 0,
        matchedAppName: evaluation.matchedAppName,
        summary: `Job "${job.name}" blocked by policy.`,
      });
      saveState(state);
      return job;
    }

    const result = await executePowerShellCommand({
      id: `sched-${crypto.randomUUID().slice(0, 8)}`,
      command: job.command,
      cwd: WORKSPACE_ROOT,
      workspaceRoot: WORKSPACE_ROOT,
      evaluation,
      actor: `Scheduler (${triggeredBy})`,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
      timeoutMs: state.settings.commandTimeoutSec * 1000,
    });

    job.lastExitCode = result.exitCode;
    job.lastSummary =
      (result.stdout || result.stderr || `Exit ${result.exitCode}`)
        .split(/\r?\n/)[0]
        ?.slice(0, 120) || `Exit ${result.exitCode}`;

    // Optional AI Watchdog Anomaly Summary
    if (job.aiWatchdogAgentId) {
      const watchdogAgent = state.agents.find((a) => a.id === job.aiWatchdogAgentId);
      const primaryConn =
        state.connections.find((c) => c.id === watchdogAgent?.preferredConnectionId && c.enabled) ??
        state.connections.find((c) => c.enabled);
      if (watchdogAgent && primaryConn) {
        const rawUserContent = `Job: ${job.name}\nCommand: ${job.command}\nExit Code: ${result.exitCode}\nStdout:\n${result.stdout.slice(0, 1600)}\nStderr:\n${result.stderr.slice(0, 600)}`;
        const authAi = resolveAuthorizedAiCall(primaryConn, rawUserContent);
        if (!authAi.ok) {
          job.lastAiSummary = `Watchdog AI skipped: ${authAi.error.slice(0, 120)}`;
        } else {
          try {
            const watchdogModel =
              authAi.primaryConnection.id === primaryConn.id
                ? watchdogAgent.preferredModel || primaryConn.defaultModel || primaryConn.models[0] || GEMINI_MODEL
                : authAi.primaryConnection.defaultModel || authAi.primaryConnection.models[0] || GEMINI_MODEL;
            const aiRes = await invokeAiWithFailover({
              primaryConnection: authAi.primaryConnection,
              primaryModel: watchdogModel,
              allConnections: authAi.allowedPool,
              failoverConnectionIds: state.settings.ai.failoverConnectionIds,
              systemInstruction: `${watchdogAgent.systemPrompt}\nYou are running as an automated scheduled watchdog. Summarize in 1-2 short sentences whether this output is HEALTHY or ANOMALOUS.`,
              userContent: authAi.scrubbedText,
              reasoningPreset: 'fast',
            });
            job.lastAiSummary = aiRes.reply.answer.slice(0, 260);
          state.traces = appendAgentTrace(state.traces, {
            id: `tr-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            kind: 'watchdog',
            agentName: watchdogAgent.name,
            connectionName: aiRes.connectionUsed.name,
            modelUsed: aiRes.modelUsed,
            promptPreview: `[Watchdog] ${job.name}`,
            ragHits: 0,
            failoverTriggered: aiRes.failoverTriggered,
            latencyMs: aiRes.latencyMs,
            estTokens: aiRes.estTokens,
            proposedCommand: aiRes.reply.proposedCommand || null,
            status: 'ok',
          });
          } catch (err) {
            job.lastAiSummary = `Watchdog AI skipped: ${err instanceof Error ? err.message.slice(0, 90) : 'provider unavailable'}`;
          }
        }
      }
    }

    const aiLower = (job.lastAiSummary || '').toLowerCase();
    const aiStatus: 'healthy' | 'anomalous' | 'skipped' = !job.aiWatchdogAgentId
      ? 'skipped'
      : aiLower.includes('anomal') || result.exitCode !== 0
        ? 'anomalous'
        : 'healthy';

    job.runHistory = appendJobRunHistory(job, {
      timestamp: result.timestamp,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      summary: job.lastSummary || `Exit ${result.exitCode}`,
      aiStatus,
    });

    // Optional anomaly alert webhook (loopback or HTTPS only)
    if (aiStatus === 'anomalous' && job.alertWebhookUrl) {
      const urlErr = validateConnectionUrl(job.alertWebhookUrl, 'openai-compatible');
      if (!urlErr) {
        fetch(job.alertWebhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app: 'MoneyDeck',
            event: 'watchdog-anomaly',
            jobName: job.name,
            exitCode: result.exitCode,
            summary: job.lastSummary,
            aiSummary: job.lastAiSummary,
            timestamp: result.timestamp,
          }),
        }).catch(() => {});
      }
    }

    appendAudit({
      id: result.id,
      timestamp: result.timestamp,
      actor: `Scheduler (${triggeredBy})`,
      command: job.command,
      riskTier: evaluation.riskTier,
      decision: 'executed',
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      matchedAppName: evaluation.matchedAppName,
      summary: `Scheduled job "${job.name}" finished (exit ${result.exitCode})`,
    });
    saveState(state);
    return job;
  }

  // Background interval scheduler tick (every 30s) + Scheduled FIM Integrity Check
  let lastAutoFimMs = 0;
  const schedulerInterval = setInterval(() => {
    const now = Date.now();
    for (const job of state.jobs) {
      if (isJobDue(job, now)) {
        job.nextRunAt = computeNextRunIso(job.intervalMinutes, now);
        void executeScheduledJob(job, 'Auto');
      }
    }
    const fimMinutes = state.security.fimScheduleMinutes ?? 0;
    if (fimMinutes > 0 && state.fimBaseline.length > 0 && now - lastAutoFimMs >= fimMinutes * 60_000) {
      lastAutoFimMs = now;
      const fimRes = verifyFimBaseline(WORKSPACE_ROOT, state.fimBaseline, state.fimCapturedAt);
      state.security.lastFimCheckedAt = new Date().toISOString();
      state.security.lastFimAlert = fimRes.clean
        ? null
        : `${fimRes.anomalies.length} FIM anomaly(ies) detected: ${fimRes.anomalies.slice(0, 3).map((a) => `${a.status} ${a.relativePath}`).join(', ')}`;
      if (!fimRes.clean) {
        appendAudit({
          id: `fim-alert-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          actor: 'Scheduled FIM',
          command: `[FIM Scheduled Check] ${fimRes.anomalies.length} workspace integrity anomaly(ies)`,
          riskTier: 'elevated',
          decision: 'executed',
          exitCode: 1,
          durationMs: 1,
          matchedAppName: 'Zero-Trust Guard',
          summary: state.security.lastFimAlert || 'FIM drift detected.',
        });
      } else {
        saveState(state);
      }
    }
  }, 30_000);
  schedulerInterval.unref();

  app.get('/api/jobs', requireAuth, (_req, res) => {
    res.json({ jobs: state.jobs });
  });

  app.post('/api/jobs', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const macroId = typeof req.body?.macroId === 'string' ? req.body.macroId.trim() : null;
    const aiWatchdogAgentId =
      typeof req.body?.aiWatchdogAgentId === 'string' && req.body.aiWatchdogAgentId.trim()
        ? req.body.aiWatchdogAgentId.trim()
        : null;
    const cronExpression =
      typeof req.body?.cronExpression === 'string' && req.body.cronExpression.trim()
        ? req.body.cronExpression.trim()
        : null;
    if (cronExpression) {
      const check = validateCronExpression(cronExpression);
      if (!check.valid) {
        res.status(400).json({ error: check.error || 'Invalid cron expression.' });
        return;
      }
    }
    const alertWebhookUrl =
      typeof req.body?.alertWebhookUrl === 'string' && req.body.alertWebhookUrl.trim()
        ? req.body.alertWebhookUrl.trim()
        : null;
    if (alertWebhookUrl) {
      const urlErr = validateConnectionUrl(alertWebhookUrl, 'openai-compatible');
      if (urlErr) {
        res.status(400).json({ error: `Invalid alert webhook URL: ${urlErr}` });
        return;
      }
    }
    const intervalMinutes = Math.max(
      1,
      Math.min(1440, Math.round(Number(req.body?.intervalMinutes) || 15))
    );
    const enabled = req.body?.enabled === true;

    if (!name || !command) {
      res.status(400).json({ error: 'Job name and PowerShell command are required.' });
      return;
    }

    const newJob: ScheduledJob = {
      id: `job-${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      macroId,
      command: command.slice(0, 2000),
      intervalMinutes,
      cronExpression,
      alertWebhookUrl,
      enabled,
      lastRunAt: null,
      nextRunAt: enabled ? computeNextRunIso(intervalMinutes) : null,
      lastExitCode: null,
      lastSummary: null,
      aiWatchdogAgentId,
      lastAiSummary: null,
      runCount: 0,
      runHistory: [],
      createdAt: new Date().toISOString(),
    };
    state.jobs.unshift(newJob);
    saveState(state);
    res.status(201).json({ job: newJob });
  });

  app.patch('/api/jobs/:id', requireAuth, (req, res) => {
    const target = state.jobs.find((j) => j.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Scheduled job not found.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      target.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.command === 'string' && req.body.command.trim()) {
      target.command = req.body.command.trim().slice(0, 2000);
    }
    if (req.body?.cronExpression !== undefined) {
      const expr = typeof req.body.cronExpression === 'string' ? req.body.cronExpression.trim() : '';
      if (expr) {
        const check = validateCronExpression(expr);
        if (!check.valid) {
          res.status(400).json({ error: check.error || 'Invalid cron expression.' });
          return;
        }
        target.cronExpression = expr;
      } else {
        target.cronExpression = null;
      }
    }
    if (req.body?.alertWebhookUrl !== undefined) {
      const url = typeof req.body.alertWebhookUrl === 'string' ? req.body.alertWebhookUrl.trim() : '';
      if (url) {
        const urlErr = validateConnectionUrl(url, 'openai-compatible');
        if (urlErr) {
          res.status(400).json({ error: `Invalid alert webhook URL: ${urlErr}` });
          return;
        }
        target.alertWebhookUrl = url;
      } else {
        target.alertWebhookUrl = null;
      }
    }
    if (req.body?.aiWatchdogAgentId !== undefined) {
      target.aiWatchdogAgentId =
        typeof req.body.aiWatchdogAgentId === 'string' && req.body.aiWatchdogAgentId.trim()
          ? req.body.aiWatchdogAgentId.trim()
          : null;
    }
    if (typeof req.body?.intervalMinutes === 'number' && Number.isFinite(req.body.intervalMinutes)) {
      target.intervalMinutes = Math.max(1, Math.min(1440, Math.round(req.body.intervalMinutes)));
      if (target.enabled) target.nextRunAt = computeNextRunIso(target.intervalMinutes);
    }
    if (typeof req.body?.enabled === 'boolean') {
      target.enabled = req.body.enabled;
      target.nextRunAt = target.enabled ? computeNextRunIso(target.intervalMinutes) : null;
    }
    saveState(state);
    res.json({ job: target });
  });

  app.delete('/api/jobs/:id', requireAuth, (req, res) => {
    const idx = state.jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Scheduled job not found.' });
      return;
    }
    state.jobs.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  app.post('/api/jobs/:id/run', requireAuth, async (req, res) => {
    const target = state.jobs.find((j) => j.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Scheduled job not found.' });
      return;
    }
    const updated = await executeScheduledJob(target, 'Manual');
    res.json({ job: updated });
  });

  // System Ops: Services, Listening Ports, Git Workbench, Docker Stacks
  app.get('/api/ops/services', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const data = await getCachedOrFreshServicesOverview(forceFresh);
    res.json(data);
  });

  app.post('/api/ops/services/action', requireAuth, async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const action = req.body?.action as 'start' | 'stop' | 'restart';
    if (!['start', 'stop', 'restart'].includes(action)) {
      res.status(400).json({ error: 'Invalid service action.' });
      return;
    }
    const result = await controlSystemService(name, action);
    void refreshTelemetryTierNow('ops');
    appendAudit({
      id: `svc-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[Service ${action.toUpperCase()}] ${name}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'Windows Services',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/ops/ports', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const data = await getCachedOrFreshListeningPorts(forceFresh);
    res.json(data);
  });

  app.get('/api/ops/git/status', requireAuth, async (_req, res) => {
    const status = await getGitStatus(WORKSPACE_ROOT);
    res.json(status);
  });

  app.get('/api/ops/git/diff', requireAuth, async (req, res) => {
    const filePath = typeof req.query.path === 'string' ? req.query.path : undefined;
    const staged = req.query.staged === 'true';
    try {
      const diff = await getGitDiff(WORKSPACE_ROOT, filePath, staged);
      res.json({ diff });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to load diff.' });
    }
  });

  app.post('/api/ops/git/action', requireAuth, async (req, res) => {
    const action = req.body?.action as
      | 'stage'
      | 'unstage'
      | 'stage-all'
      | 'commit'
      | 'checkout'
      | 'pull'
      | 'push';
    const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath : undefined;
    const message = typeof req.body?.message === 'string' ? req.body.message : undefined;
    const branch = typeof req.body?.branch === 'string' ? req.body.branch : undefined;

    const result = await runGitAction(WORKSPACE_ROOT, { action, filePath, message, branch });
    appendAudit({
      id: `git-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[Git ${action}] ${filePath || branch || message || ''}`.trim(),
      riskTier: action === 'push' || action === 'commit' ? 'elevated' : 'standard',
      decision: result.ok ? 'executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'Git Workbench',
      summary: result.output.split('\n')[0]?.slice(0, 140) || `git ${action}`,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/ops/git/ai-review', requireAuth, async (req, res) => {
    const mode = req.body?.mode === 'commit-message' ? 'commit-message' : 'review';
    const staged = req.body?.staged === true;
    try {
      let diff = await getGitDiff(WORKSPACE_ROOT, undefined, staged);
      if (!diff.trim()) {
        diff = await getGitDiff(WORKSPACE_ROOT, undefined, !staged);
      }
      if (!diff.trim()) {
        res.status(400).json({ error: 'No modified or staged Git diff found in workspace.' });
        return;
      }

      const connection =
        state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
        state.connections.find((c) => c.enabled) ??
        state.connections[0];
      if (!connection) {
        res.status(503).json({ error: 'No enabled AI connection available.' });
        return;
      }

      const prompt =
        mode === 'commit-message'
          ? `Write a concise Conventional Commit message (1-line subject + optional 2-bullet body) for this Git diff:\n\n${diff.slice(0, 8000)}`
          : `Review this Git diff for bugs, security risks, or edge cases. Keep feedback brief and actionable:\n\n${diff.slice(0, 8000)}`;

      const authAi = resolveAuthorizedAiCall(connection, prompt);
      if (!authAi.ok) {
        res.status(authAi.status).json({ error: authAi.error });
        return;
      }

      const aiResult = await invokeAiWithFailover({
        primaryConnection: authAi.primaryConnection,
        primaryModel: authAi.primaryConnection.defaultModel || authAi.primaryConnection.models[0] || GEMINI_MODEL,
        allConnections: authAi.allowedPool,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        systemInstruction:
          'You are a Principal Release Engineer reviewing a local Git diff. Put your entire review or commit message in the "answer" field and leave proposedCommand empty.',
        userContent: authAi.scrubbedText,
        reasoningPreset: state.settings.ai.reasoningPreset,
      });

      aiUsage.totalRequests += 1;
      aiUsage.totalLatencyMs += aiResult.latencyMs;
      aiUsage.totalEstTokens += aiResult.estTokens;
      aiUsage.lastProviderName = aiResult.connectionUsed.name;
      aiUsage.lastModelUsed = aiResult.modelUsed;

      res.json({
        mode,
        text: aiResult.reply.answer,
        connectionName: aiResult.connectionUsed.name,
        modelUsed: aiResult.modelUsed,
        latencyMs: aiResult.latencyMs,
      });
    } catch (err: unknown) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'AI Git review failed.' });
    }
  });

  app.get('/api/ops/docker', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const overview = await getCachedOrFreshDockerOverview(forceFresh);
    res.json(overview);
  });

  app.get('/api/ops/docker/logs', requireAuth, async (req, res) => {
    const container = typeof req.query.container === 'string' ? req.query.container : '';
    const tail = Number(req.query.tail) || 80;
    const result = await getDockerLogs(container, tail);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/ops/docker/action', requireAuth, async (req, res) => {
    const container = typeof req.body?.container === 'string' ? req.body.container.trim() : '';
    const action = req.body?.action as 'start' | 'stop' | 'restart';
    if (!['start', 'stop', 'restart'].includes(action)) {
      res.status(400).json({ error: 'Invalid container action.' });
      return;
    }
    const result = await runDockerAction(container, action);
    appendAudit({
      id: `dkr-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[Docker ${action}] ${container}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'Docker Stacks',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Agents CRUD
  app.get('/api/agents', requireAuth, (_req, res) => {
    res.json({ agents: state.agents });
  });

  app.post('/api/agents', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const role = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
    const systemPrompt = typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.trim() : '';
    const connectorType = req.body?.connectorType as AgentConfig['connectorType'];
    const autonomy = req.body?.autonomy as AgentConfig['autonomy'];
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : undefined;
    const preferredConnectionId =
      typeof req.body?.preferredConnectionId === 'string' && req.body.preferredConnectionId.trim()
        ? req.body.preferredConnectionId.trim()
        : undefined;
    const preferredModel =
      typeof req.body?.preferredModel === 'string' && req.body.preferredModel.trim()
        ? req.body.preferredModel.trim().slice(0, 120)
        : undefined;
    const assignedAppIds = Array.isArray(req.body?.assignedAppIds)
      ? req.body.assignedAppIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];

    if (!name || !role) {
      res.status(400).json({ error: 'Agent name and role are required.' });
      return;
    }
    const endpointError = validateAgentEndpoint(endpoint);
    if (endpointError) {
      res.status(400).json({ error: endpointError });
      return;
    }

    const newAgent: AgentConfig = {
      id: `agent-${crypto.randomUUID().slice(0, 8)}`,
      name,
      role,
      connectorType: ['gemini-native', 'local-mcp', 'cli-bridge'].includes(connectorType)
        ? connectorType
        : 'gemini-native',
      endpoint: endpoint || undefined,
      preferredConnectionId,
      preferredModel,
      systemPrompt:
        systemPrompt ||
        `You are ${name}, an agent focused on ${role}. Provide clear PowerShell commands and programming guidance.`,
      autonomy: ['suggest-only', 'ask-before-run', 'auto-run-safe'].includes(autonomy)
        ? autonomy
        : 'ask-before-run',
      assignedAppIds,
      active: true,
      isBuiltIn: false,
      createdAt: new Date().toISOString(),
    };
    state.agents.push(newAgent);
    saveState(state);
    res.status(201).json({ agent: newAgent });
  });

  app.patch('/api/agents/:id', requireAuth, (req, res) => {
    const target = state.agents.find((a) => a.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    if (typeof req.body?.active === 'boolean') {
      target.active = req.body.active;
    }
    if (
      typeof req.body?.autonomy === 'string' &&
      ['suggest-only', 'ask-before-run', 'auto-run-safe'].includes(req.body.autonomy)
    ) {
      target.autonomy = req.body.autonomy as AgentConfig['autonomy'];
    }
    if (Array.isArray(req.body?.assignedAppIds)) {
      target.assignedAppIds = req.body.assignedAppIds.filter(
        (id: unknown): id is string => typeof id === 'string'
      );
    }
    if (typeof req.body?.preferredConnectionId === 'string') {
      target.preferredConnectionId = req.body.preferredConnectionId.trim() || undefined;
    }
    if (typeof req.body?.preferredModel === 'string') {
      target.preferredModel = req.body.preferredModel.trim().slice(0, 120) || undefined;
    }
    if (
      typeof req.body?.toolPolicy === 'string' &&
      ['propose-only', 'auto-run-readonly'].includes(req.body.toolPolicy)
    ) {
      target.toolPolicy = req.body.toolPolicy as AgentConfig['toolPolicy'];
    }
    saveState(state);
    res.json({ agent: target });
  });

  app.delete('/api/agents/:id', requireAuth, (req, res) => {
    const idx = state.agents.findIndex((a) => a.id === req.params.id && !a.isBuiltIn);
    if (idx === -1) {
      res.status(404).json({ error: 'Custom agent not found or built-in agent cannot be deleted.' });
      return;
    }
    state.agents.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  // Multi-provider AI programming & PowerShell assistant route
  app.post('/api/gemini/assist', requireAuth, async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const agentId = typeof req.body?.agentId === 'string' ? req.body.agentId : 'agent-architect';
    const requestedConnectionId =
      typeof req.body?.connectionId === 'string' ? req.body.connectionId.trim() : '';
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    const terminalContext =
      typeof req.body?.terminalContext === 'string' ? req.body.terminalContext.slice(0, 4000) : '';
    const fileContext =
      typeof req.body?.fileContext === 'string' ? req.body.fileContext.slice(0, 6000) : '';

    if (!prompt || prompt.length > 4000) {
      res.status(400).json({ error: 'Prompt must be between 1 and 4000 characters.' });
      return;
    }

    const agent = state.agents.find((a) => a.id === agentId) ?? state.agents[0];
    const connection =
      state.connections.find((c) => c.id === requestedConnectionId && c.enabled) ??
      state.connections.find((c) => c.id === agent.preferredConnectionId && c.enabled) ??
      state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
      state.connections.find((c) => c.enabled) ??
      state.connections[0];

    if (!connection) {
      res.status(503).json({
        error: 'No AI API connection is enabled. Enable a provider under Settings & Audit.',
      });
      return;
    }

    const targetModel =
      requestedModel || agent.preferredModel || connection.defaultModel || connection.models[0] || GEMINI_MODEL;

    const scopedApps = state.apps
      .filter((a) => agent.assignedAppIds.includes(a.id))
      .map((a) => `${a.name} (${a.executable}: ${a.accessLevel})`)
      .join(', ');

    const systemInstruction = [
      agent.systemPrompt,
      state.settings.ai.globalSystemInstructions
        ? `Global Operator Instructions: ${state.settings.ai.globalSystemInstructions}`
        : '',
      `Active execution mode: ${state.executionMode}.`,
      `Host OS: ${os.platform()} (${os.arch()}), Workspace Root: ${WORKSPACE_ROOT}.`,
      `Assigned application permissions: ${scopedApps || 'General Read-Only PowerShell'}.`,
      'Respond concisely in plain text or short Markdown code blocks.',
      'If a PowerShell command directly helps solve the user request, populate proposedCommand with a single clean PowerShell command (no markdown fences) and briefly explain it in commandRationale.',
      'Never propose destructive commands unless the user explicitly asked for one, and always prefer safe inspection commands first.',
    ]
      .filter(Boolean)
      .join('\n');

    const contextBlocks: string[] = [];
    const relevantMemories = state.memoryFacts.filter(
      (m) => m.agentId === 'global' || m.agentId === agent.id
    );
    if (relevantMemories.length > 0) {
      contextBlocks.push(
        `Persistent Operator Memory:\n${relevantMemories.map((m) => `- ${m.key}: ${m.value}`).join('\n')}`
      );
    }

    let ragHitsCount = 0;
    if (state.ragAutoGround && ragChunksCache.length > 0) {
      const ragHits = searchRagChunks(ragChunksCache, prompt, 3);
      ragHitsCount = ragHits.length;
      if (ragHits.length > 0) {
        contextBlocks.push(
          `Workspace Knowledge Base (RAG Matches):\n${ragHits
            .map((h) => `[${h.relativePath}] ${h.excerpt}`)
            .join('\n---\n')}`
        );
      }
    }

    if (fileContext) {
      contextBlocks.push(`Attached workspace file:\n${fileContext}`);
    }
    if (terminalContext) {
      contextBlocks.push(`Recent console output:\n${terminalContext}`);
    }
    contextBlocks.push(`User request:\n${prompt}`);
    const fullContentsRaw = contextBlocks.join('\n\n');

    if (state.security.airGappedAiOnly && !isLoopbackAiConnection(connection)) {
      const localAlt = state.connections.find((c) => c.enabled && isLoopbackAiConnection(c));
      if (!localAlt) {
        res.status(403).json({
          error:
            'Strict Local-Only AI (Air-Gapped Mode) is active. Cloud AI providers are blocked; enable a local Ollama or LM Studio loopback connection.',
        });
        return;
      }
    }

    const effectiveConnection =
      state.security.airGappedAiOnly && !isLoopbackAiConnection(connection)
        ? state.connections.find((c) => c.enabled && isLoopbackAiConnection(c))!
        : connection;

    const preferLocalOnDlp = req.body?.preferLocalOnDlp === true;
    const preDlpCheck =
      state.security.outboundDlpRedaction && !isLoopbackAiConnection(effectiveConnection)
        ? scrubOutboundTextForDlp(fullContentsRaw)
        : { scrubbedText: fullContentsRaw, redactionCount: 0, categories: [] };

    let routedConnection = effectiveConnection;
    let routedModel = targetModel;
    let dlpResult = preDlpCheck;
    if (preferLocalOnDlp && preDlpCheck.redactionCount > 0 && !isLoopbackAiConnection(effectiveConnection)) {
      const localFallback = state.connections.find((c) => c.enabled && isLoopbackAiConnection(c));
      if (localFallback) {
        routedConnection = localFallback;
        routedModel = localFallback.defaultModel || localFallback.models[0] || targetModel;
        dlpResult = { scrubbedText: fullContentsRaw, redactionCount: preDlpCheck.redactionCount, categories: preDlpCheck.categories };
      }
    }

    const allowedPool = state.security.airGappedAiOnly
      ? state.connections.filter(isLoopbackAiConnection)
      : state.connections;

    try {
      const { reply, connectionUsed, modelUsed, latencyMs, estTokens, failoverTriggered } =
        await invokeAiWithFailover({
          primaryConnection: routedConnection,
          primaryModel: routedModel,
          allConnections: allowedPool,
          failoverConnectionIds: state.settings.ai.failoverConnectionIds,
          systemInstruction,
          userContent: dlpResult.scrubbedText,
          reasoningPreset: state.settings.ai.reasoningPreset,
        });

      recordAiTelemetry({
        latencyMs,
        estTokens,
        connectionName: connectionUsed.name,
        modelUsed,
        provider: connectionUsed.provider,
      });

      const proposedCommand = reply.proposedCommand || null;
      const validRiskHints = new Set<RiskTier>(['read-only', 'standard', 'elevated', 'destructive']);
      const riskHint =
        reply.riskHint && validRiskHints.has(reply.riskHint as RiskTier)
          ? (reply.riskHint as RiskTier)
          : proposedCommand
            ? evaluateCommandPolicy(proposedCommand, state.executionMode, state.apps, {
                customDenylist: state.settings.customDenylist,
                customAllowlist: state.settings.customAllowlist,
              }).riskTier
            : null;

      state.traces = appendAgentTrace(state.traces, {
        id: `tr-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        kind: 'chat',
        agentName: agent.name,
        connectionName: connectionUsed.name,
        modelUsed,
        promptPreview: prompt.slice(0, 120),
        ragHits: ragHitsCount,
        failoverTriggered,
        latencyMs,
        estTokens,
        proposedCommand,
        status: 'ok',
      });

      appendAudit({
        id: `ai-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: agent.name,
        command: proposedCommand ? `[Proposed] ${proposedCommand}` : `[Prompt] ${prompt.slice(0, 72)}`,
        riskTier: riskHint ?? 'read-only',
        decision: 'agent-query',
        exitCode: 0,
        durationMs: latencyMs,
        matchedAppName: null,
        summary: `${connectionUsed.name} (${modelUsed})${failoverTriggered ? ' [Failover]' : ''} assisted via ${agent.name}`,
      });

      res.json({
        agentId: agent.id,
        agentName: agent.name,
        connectionName: connectionUsed.name,
        modelUsed,
        latencyMs,
        estTokens,
        failoverTriggered,
        dlpRedactionCount: dlpResult.redactionCount,
        dlpCategories: dlpResult.categories,
        answer: reply.answer,
        proposedCommand,
        commandRationale: reply.commandRationale || null,
        riskHint,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'AI provider request failed.';
      state.traces = appendAgentTrace(state.traces, {
        id: `tr-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        kind: 'chat',
        agentName: agent.name,
        connectionName: connection.name,
        modelUsed: targetModel,
        promptPreview: prompt.slice(0, 120),
        ragHits: ragHitsCount,
        failoverTriggered: false,
        latencyMs: 0,
        estTokens: 0,
        proposedCommand: null,
        status: 'error',
        errorMessage: message.slice(0, 160),
      });
      saveState(state);
      res.status(502).json({ error: message });
    }
  });

  // AI Multi-Step Task Runner (Plan -> Approve -> Execute)
  app.post('/api/ai/plan', requireAuth, async (req, res) => {
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    const agentId = typeof req.body?.agentId === 'string' ? req.body.agentId : 'agent-architect';
    const requestedConnectionId =
      typeof req.body?.connectionId === 'string' ? req.body.connectionId.trim() : '';
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : '';

    if (!goal || goal.length > 2000) {
      res.status(400).json({ error: 'Task goal must be between 1 and 2000 characters.' });
      return;
    }

    const agent = state.agents.find((a) => a.id === agentId) ?? state.agents[0];
    const connection =
      state.connections.find((c) => c.id === requestedConnectionId && c.enabled) ??
      state.connections.find((c) => c.id === agent.preferredConnectionId && c.enabled) ??
      state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
      state.connections.find((c) => c.enabled) ??
      state.connections[0];

    if (!connection) {
      res.status(503).json({ error: 'No enabled AI API connection found.' });
      return;
    }

    const targetModel =
      requestedModel || agent.preferredModel || connection.defaultModel || connection.models[0] || GEMINI_MODEL;

    const systemInstruction = [
      agent.systemPrompt,
      state.settings.ai.globalSystemInstructions
        ? `Global Operator Instructions: ${state.settings.ai.globalSystemInstructions}`
        : '',
      `Host OS: ${os.platform()} (${os.arch()}), Workspace Root: ${WORKSPACE_ROOT}, Policy Mode: ${state.executionMode}.`,
    ]
      .filter(Boolean)
      .join('\n');

    const authAi = resolveAuthorizedAiCall(connection, goal);
    if (!authAi.ok) {
      res.status(authAi.status).json({ error: authAi.error });
      return;
    }

    const effectiveModel =
      authAi.primaryConnection.id === connection.id
        ? targetModel
        : authAi.primaryConnection.defaultModel || authAi.primaryConnection.models[0] || GEMINI_MODEL;

    try {
      const plan = await generateAiTaskPlan({
        goal: authAi.scrubbedText,
        primaryConnection: authAi.primaryConnection,
        primaryModel: effectiveModel,
        allConnections: authAi.allowedPool,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        systemInstruction,
        reasoningPreset: state.settings.ai.reasoningPreset,
      });

      aiUsage.totalRequests += 1;
      aiUsage.totalLatencyMs += plan.latencyMs;
      aiUsage.totalEstTokens += plan.estTokens;
      aiUsage.lastProviderName = plan.connectionName;
      aiUsage.lastModelUsed = plan.modelUsed;

      appendAudit({
        id: `plan-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: agent.name,
        command: `[Plan] ${goal.slice(0, 72)}`,
        riskTier: 'read-only',
        decision: 'agent-query',
        exitCode: 0,
        durationMs: plan.latencyMs,
        matchedAppName: 'Task Runner',
        summary: `Generated ${plan.steps.length}-step runbook via ${plan.connectionName} (${plan.modelUsed})`,
      });

      res.json({ plan });
    } catch (err: unknown) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to generate plan.' });
    }
  });

  // =========================================================================
  // Local AI Runtime Manager (Ollama / LM Studio VRAM, Pull, Modelfile, Arena)
  // =========================================================================
  app.get('/api/local-ai/runtime', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const overview = await getCachedOrFreshLocalAiRuntime(forceFresh);
    res.json(overview);
  });

  app.post('/api/local-ai/ollama/action', requireAuth, async (req, res) => {
    const action = req.body?.action as 'pull' | 'load' | 'unload' | 'delete';
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    if (!['pull', 'load', 'unload', 'delete'].includes(action)) {
      res.status(400).json({ error: 'Action must be pull, load, unload, or delete.' });
      return;
    }
    const ollamaConn = state.connections.find((c) => c.provider === 'ollama');
    const result = await manageOllamaModel({
      action,
      model,
      ollamaBaseUrl: ollamaConn?.baseUrl,
    });
    appendAudit({
      id: `ollama-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local AI Studio',
      command: `ollama ${action} ${model}`,
      riskTier: action === 'delete' ? 'elevated' : 'standard',
      decision: 'executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'Ollama',
      summary: result.message,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.post('/api/local-ai/ollama/create', requireAuth, async (req, res) => {
    const modelName = typeof req.body?.modelName === 'string' ? req.body.modelName.trim() : '';
    const baseModel = typeof req.body?.baseModel === 'string' ? req.body.baseModel.trim() : '';
    const systemPrompt = typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt : '';
    const numCtx = Number(req.body?.numCtx ?? 8192);
    const temperature = Number(req.body?.temperature ?? 0.3);
    const numGpu = req.body?.numGpu !== undefined && req.body?.numGpu !== '' ? Number(req.body.numGpu) : undefined;
    const ollamaConn = state.connections.find((c) => c.provider === 'ollama');

    const result = await createOllamaCustomModel({
      modelName,
      baseModel,
      systemPrompt,
      numCtx,
      temperature,
      numGpu,
      ollamaBaseUrl: ollamaConn?.baseUrl,
    });
    appendAudit({
      id: `mf-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local AI Studio',
      command: `ollama create ${modelName} (from ${baseModel})`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'Ollama',
      summary: result.message,
    });
    res.json(result);
  });

  app.post('/api/local-ai/arena', requireAuth, async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const targets = Array.isArray(req.body?.targets)
      ? (req.body.targets as Array<{ connectionId?: string; model?: string }>).slice(0, 3)
      : [];

    if (!prompt || prompt.length > 2000) {
      res.status(400).json({ error: 'Arena prompt must be 1–2000 characters.' });
      return;
    }
    if (targets.length === 0) {
      res.status(400).json({ error: 'Select 1 to 3 provider/model targets to compare.' });
      return;
    }

    const systemInstruction = [
      'You are participating in MoneyDeck Model Arena for a Windows PowerShell & engineering workstation.',
      'Be concise, technical, and include a single clean PowerShell command in proposedCommand when appropriate.',
    ].join('\n');

    const results: ArenaModelResult[] = await Promise.all(
      targets.map(async (t) => {
        const conn = state.connections.find((c) => c.id === t.connectionId);
        const model = (t.model || conn?.defaultModel || conn?.models[0] || '').trim();
        if (!conn || !model) {
          return {
            connectionId: String(t.connectionId ?? ''),
            connectionName: conn?.name ?? 'Unknown',
            model: model || 'unknown',
            ok: false,
            latencyMs: 0,
            estTokens: 0,
            tokensPerSec: 0,
            answer: '',
            proposedCommand: null,
            riskHint: null,
            error: 'Connection or model not found.',
          };
        }

        if (state.security.airGappedAiOnly && !isLoopbackAiConnection(conn)) {
          return {
            connectionId: conn.id,
            connectionName: conn.name,
            model,
            ok: false,
            latencyMs: 0,
            estTokens: 0,
            tokensPerSec: 0,
            answer: '',
            proposedCommand: null,
            riskHint: null,
            error: 'Blocked by Strict Local-Only AI (Air-Gapped Mode).',
          };
        }

        const arenaPrompt =
          state.security.outboundDlpRedaction && !isLoopbackAiConnection(conn)
            ? scrubOutboundTextForDlp(prompt).scrubbedText
            : prompt;

        try {
          const out = await invokeAiWithFailover({
            primaryConnection: conn,
            primaryModel: model,
            allConnections: [conn],
            failoverConnectionIds: [],
            systemInstruction,
            userContent: arenaPrompt,
            reasoningPreset: state.settings.ai.reasoningPreset,
          });
          const tokPerSec = out.latencyMs > 0 ? Number(((out.estTokens / out.latencyMs) * 1000).toFixed(1)) : 0;
          aiUsage.totalRequests += 1;
          aiUsage.totalLatencyMs += out.latencyMs;
          aiUsage.totalEstTokens += out.estTokens;
          state.traces = appendAgentTrace(state.traces, {
            id: `tr-${crypto.randomUUID().slice(0, 8)}`,
            timestamp: new Date().toISOString(),
            kind: 'arena',
            agentName: 'Model Arena',
            connectionName: conn.name,
            modelUsed: out.modelUsed,
            promptPreview: prompt.slice(0, 120),
            ragHits: 0,
            failoverTriggered: false,
            latencyMs: out.latencyMs,
            estTokens: out.estTokens,
            proposedCommand: out.reply.proposedCommand || null,
            status: 'ok',
          });
          return {
            connectionId: conn.id,
            connectionName: conn.name,
            model: out.modelUsed,
            ok: true,
            latencyMs: out.latencyMs,
            estTokens: out.estTokens,
            tokensPerSec: tokPerSec,
            answer: out.reply.answer,
            proposedCommand: out.reply.proposedCommand || null,
            riskHint: (out.reply.riskHint as RiskTier) || null,
          };
        } catch (err) {
          return {
            connectionId: conn.id,
            connectionName: conn.name,
            model,
            ok: false,
            latencyMs: 0,
            estTokens: 0,
            tokensPerSec: 0,
            answer: '',
            proposedCommand: null,
            riskHint: null,
            error: err instanceof Error ? err.message : 'Model invocation failed.',
          };
        }
      })
    );

    state.arenaBenchmarks = [
      {
        id: `arena-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        promptPreview: prompt.slice(0, 120),
        results: results.map((r) => ({
          connectionName: r.connectionName,
          model: r.model,
          ok: r.ok,
          latencyMs: r.latencyMs,
          tokensPerSec: r.tokensPerSec,
          estTokens: r.estTokens,
        })),
      },
      ...state.arenaBenchmarks,
    ].slice(0, 30);

    saveState(state);
    res.json({ results });
  });

  // =========================================================================
  // Agent Ops: Multi-Agent Pipelines, Workspace RAG, Memory, MCP, Prompts, Traces
  // =========================================================================
  app.get('/api/pipelines', requireAuth, (_req, res) => {
    res.json({ pipelines: state.pipelines });
  });

  app.post('/api/pipelines', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const rawSteps = Array.isArray(req.body?.steps) ? req.body.steps : [];
    const steps = rawSteps
      .slice(0, 5)
      .filter((s: unknown): s is { agentId: string; instruction: string } => Boolean(s && typeof s === 'object' && typeof (s as { agentId?: unknown }).agentId === 'string'))
      .map((s: { agentId: string; instruction: string }, idx: number) => ({
        id: `step-${idx + 1}-${crypto.randomUUID().slice(0, 4)}`,
        agentId: s.agentId.trim(),
        instruction: String(s.instruction ?? '').trim().slice(0, 600) || 'Analyze and refine the previous stage.',
      }));

    if (!name || steps.length < 2) {
      res.status(400).json({ error: 'Pipeline name and at least 2 agent steps are required.' });
      return;
    }

    const pipeline: AgentPipeline = {
      id: `pipe-${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      description: description.slice(0, 260) || 'Custom sequential multi-agent crew.',
      steps,
      createdAt: new Date().toISOString(),
    };
    state.pipelines.unshift(pipeline);
    saveState(state);
    res.status(201).json({ pipeline });
  });

  app.delete('/api/pipelines/:id', requireAuth, (req, res) => {
    const idx = state.pipelines.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Pipeline not found.' });
      return;
    }
    state.pipelines.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  app.post('/api/pipelines/:id/run', requireAuth, async (req, res) => {
    const pipeline = state.pipelines.find((p) => p.id === req.params.id);
    if (!pipeline) {
      res.status(404).json({ error: 'Pipeline not found.' });
      return;
    }
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    if (!goal || goal.length > 2000) {
      res.status(400).json({ error: 'Provide a task goal (1–2000 characters) to run the crew.' });
      return;
    }

    const stages: AgentPipelineRunStage[] = [];
    let handoffContext = `Original Operator Goal:\n${goal}`;

    for (const step of pipeline.steps) {
      const agent = state.agents.find((a) => a.id === step.agentId) ?? state.agents[0];
      const conn =
        state.connections.find((c) => c.id === agent.preferredConnectionId && c.enabled) ??
        state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
        state.connections.find((c) => c.enabled);
      if (!conn) {
        res.status(503).json({ error: 'No enabled AI provider available for pipeline execution.' });
        return;
      }
      const model = agent.preferredModel || conn.defaultModel || conn.models[0] || GEMINI_MODEL;
      const sysInst = [
        agent.systemPrompt,
        `You are stage ${stages.length + 1} of ${pipeline.steps.length} in pipeline "${pipeline.name}".`,
        `Stage Objective: ${step.instruction}`,
        `Host OS: ${os.platform()}, Workspace Root: ${WORKSPACE_ROOT}, Policy: ${state.executionMode}.`,
      ].join('\n');

      const authAi = resolveAuthorizedAiCall(conn, handoffContext);
      if (!authAi.ok) {
        res.status(authAi.status).json({ error: authAi.error });
        return;
      }
      const effectiveModel =
        authAi.primaryConnection.id === conn.id
          ? model
          : authAi.primaryConnection.defaultModel || authAi.primaryConnection.models[0] || GEMINI_MODEL;

      try {
        const out = await invokeAiWithFailover({
          primaryConnection: authAi.primaryConnection,
          primaryModel: effectiveModel,
          allConnections: authAi.allowedPool,
          failoverConnectionIds: state.settings.ai.failoverConnectionIds,
          systemInstruction: sysInst,
          userContent: authAi.scrubbedText,
          reasoningPreset: state.settings.ai.reasoningPreset,
        });
        aiUsage.totalRequests += 1;
        aiUsage.totalLatencyMs += out.latencyMs;
        aiUsage.totalEstTokens += out.estTokens;
        const proposed = out.reply.proposedCommand || null;
        const stage: AgentPipelineRunStage = {
          stepId: step.id,
          agentId: agent.id,
          agentName: agent.name,
          modelUsed: out.modelUsed,
          connectionName: out.connectionUsed.name,
          latencyMs: out.latencyMs,
          answer: out.reply.answer,
          proposedCommand: proposed,
          riskHint: (out.reply.riskHint as RiskTier) || null,
        };
        stages.push(stage);
        handoffContext += `\n\n--- Handoff from ${agent.name} ---\n${stage.answer}${proposed ? `\nProposed Command: ${proposed}` : ''}`;
        state.traces = appendAgentTrace(state.traces, {
          id: `tr-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          kind: 'pipeline',
          agentName: `${pipeline.name} · ${agent.name}`,
          connectionName: out.connectionUsed.name,
          modelUsed: out.modelUsed,
          promptPreview: goal.slice(0, 120),
          ragHits: 0,
          failoverTriggered: out.failoverTriggered,
          latencyMs: out.latencyMs,
          estTokens: out.estTokens,
          proposedCommand: proposed,
          status: 'ok',
        });
      } catch (err) {
        saveState(state);
        res.status(502).json({
          error: `Pipeline halted at ${agent.name}: ${err instanceof Error ? err.message : 'AI failure'}`,
          stages,
        });
        return;
      }
    }

    appendAudit({
      id: `pipe-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: pipeline.name,
      command: `[Crew ${stages.length} stages] ${goal.slice(0, 72)}`,
      riskTier: 'read-only',
      decision: 'agent-query',
      exitCode: 0,
      durationMs: stages.reduce((acc, s) => acc + s.latencyMs, 0),
      matchedAppName: 'Agent Pipeline',
      summary: `Completed ${stages.length}-agent pipeline "${pipeline.name}".`,
    });
    saveState(state);
    res.json({ pipelineId: pipeline.id, stages });
  });

  // Workspace RAG Knowledge Base
  app.get('/api/rag/status', requireAuth, (_req, res) => {
    res.json({
      indexedFolders: state.ragFolders,
      fileCount: ragFileCount,
      chunkCount: ragChunksCache.length,
      lastIndexedAt: ragLastIndexedAt,
      autoGroundWorkbench: state.ragAutoGround,
    });
  });

  app.post('/api/rag/index', requireAuth, (req, res) => {
    const folders = Array.isArray(req.body?.folders)
      ? (req.body.folders as unknown[]).map((f) => String(f ?? '').trim())
      : state.ragFolders;
    const built = buildWorkspaceRagIndex(WORKSPACE_ROOT, folders);
    ragChunksCache = built.chunks;
    ragFileCount = built.fileCount;
    ragLastIndexedAt = new Date().toISOString();
    state.ragFolders = built.indexedFolders;
    saveState(state);
    res.json({
      indexedFolders: state.ragFolders,
      fileCount: ragFileCount,
      chunkCount: ragChunksCache.length,
      lastIndexedAt: ragLastIndexedAt,
      autoGroundWorkbench: state.ragAutoGround,
    });
  });

  app.post('/api/rag/search', requireAuth, async (req, res) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const mode = req.body?.mode === 'semantic' ? 'semantic' : 'keyword';
    if (!query) {
      res.status(400).json({ error: 'Search query is required.' });
      return;
    }
    if (ragChunksCache.length === 0) {
      const built = buildWorkspaceRagIndex(WORKSPACE_ROOT, state.ragFolders);
      ragChunksCache = built.chunks;
      ragFileCount = built.fileCount;
      ragLastIndexedAt = new Date().toISOString();
    }
    if (mode === 'semantic') {
      const ollamaConn = state.connections.find((c) => c.provider === 'ollama');
      const semRes = await searchRagSemanticWithOllama(
        ragChunksCache,
        query,
        ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
        6
      );
      res.json(semRes);
      return;
    }
    const matches = searchRagChunks(ragChunksCache, query, 6);
    res.json({ matches, modeUsed: 'keyword' });
  });

  app.patch('/api/rag/settings', requireAuth, (req, res) => {
    if (typeof req.body?.autoGroundWorkbench === 'boolean') {
      state.ragAutoGround = req.body.autoGroundWorkbench;
      saveState(state);
    }
    res.json({
      indexedFolders: state.ragFolders,
      fileCount: ragFileCount,
      chunkCount: ragChunksCache.length,
      lastIndexedAt: ragLastIndexedAt,
      autoGroundWorkbench: state.ragAutoGround,
    });
  });

  // Persistent Agent Memory Facts
  app.get('/api/memory', requireAuth, (_req, res) => {
    res.json({ facts: state.memoryFacts });
  });

  app.post('/api/memory', requireAuth, (req, res) => {
    const agentId = typeof req.body?.agentId === 'string' && req.body.agentId.trim() ? req.body.agentId.trim() : 'global';
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
    if (!key || !value) {
      res.status(400).json({ error: 'Fact key and value are required.' });
      return;
    }
    const fact: AgentMemoryFact = {
      id: `mem-${crypto.randomUUID().slice(0, 8)}`,
      agentId,
      key: key.slice(0, 80),
      value: value.slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    state.memoryFacts.unshift(fact);
    saveState(state);
    res.status(201).json({ fact });
  });

  app.delete('/api/memory/:id', requireAuth, (req, res) => {
    const idx = state.memoryFacts.findIndex((f) => f.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Memory fact not found.' });
      return;
    }
    state.memoryFacts.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  // MCP Tool Server Registry
  app.get('/api/mcp', requireAuth, (_req, res) => {
    res.json({ servers: state.mcpServers });
  });

  app.post('/api/mcp', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const transport = req.body?.transport === 'http-sse' ? 'http-sse' : 'stdio';
    const commandOrUrl = typeof req.body?.commandOrUrl === 'string' ? req.body.commandOrUrl.trim() : '';
    const args = Array.isArray(req.body?.args)
      ? (req.body.args as unknown[]).map((a) => String(a).trim()).filter(Boolean)
      : typeof req.body?.args === 'string'
        ? req.body.args.split(/\s+/).filter(Boolean)
        : [];
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const allowedAgentIds = Array.isArray(req.body?.allowedAgentIds)
      ? (req.body.allowedAgentIds as unknown[]).map(String)
      : state.agents.map((a) => a.id);

    const err = validateMcpServerPayload({ name, transport, commandOrUrl, args, description });
    if (err) {
      res.status(400).json({ error: err });
      return;
    }

    const server: McpToolServer = {
      id: `mcp-${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      transport,
      commandOrUrl,
      args,
      description: description.slice(0, 240) || 'Custom local MCP tool server.',
      enabled: true,
      allowedAgentIds,
      createdAt: new Date().toISOString(),
    };
    state.mcpServers.unshift(server);
    saveState(state);
    res.status(201).json({ server });
  });

  app.patch('/api/mcp/:id', requireAuth, (req, res) => {
    const target = state.mcpServers.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'MCP server not found.' });
      return;
    }
    if (typeof req.body?.enabled === 'boolean') target.enabled = req.body.enabled;
    if (Array.isArray(req.body?.allowedAgentIds)) {
      target.allowedAgentIds = (req.body.allowedAgentIds as unknown[]).map(String);
    }
    saveState(state);
    res.json({ server: target });
  });

  app.delete('/api/mcp/:id', requireAuth, (req, res) => {
    const idx = state.mcpServers.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'MCP server not found.' });
      return;
    }
    state.mcpServers.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  // Prompt Library & Agent Trace Inspector
  app.get('/api/prompts', requireAuth, (_req, res) => {
    res.json({ templates: state.promptTemplates });
  });

  app.post('/api/prompts', requireAuth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    const category = (
      ['PowerShell', 'Code Review', 'SysOps', 'Security', 'Docker & VM'].includes(req.body?.category)
        ? req.body.category
        : 'PowerShell'
    ) as PromptTemplate['category'];
    const recommendedAgentId =
      typeof req.body?.recommendedAgentId === 'string' ? req.body.recommendedAgentId.trim() : undefined;

    if (!name || !body) {
      res.status(400).json({ error: 'Template name and prompt body are required.' });
      return;
    }
    const tpl: PromptTemplate = {
      id: `tpl-${crypto.randomUUID().slice(0, 8)}`,
      name: name.slice(0, 80),
      category,
      body: body.slice(0, 2000),
      variables: extractTemplateVariables(body),
      recommendedAgentId,
      createdAt: new Date().toISOString(),
    };
    state.promptTemplates.unshift(tpl);
    saveState(state);
    res.status(201).json({ template: tpl });
  });

  app.delete('/api/prompts/:id', requireAuth, (req, res) => {
    const idx = state.promptTemplates.findIndex((t) => t.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Prompt template not found.' });
      return;
    }
    state.promptTemplates.splice(idx, 1);
    saveState(state);
    res.json({ ok: true });
  });

  app.get('/api/traces', requireAuth, (_req, res) => {
    res.json({ traces: state.traces });
  });

  app.delete('/api/traces', requireAuth, (_req, res) => {
    state.traces = [];
    saveState(state);
    res.json({ ok: true });
  });

  // =========================================================================
  // Virtualization: WSL2 Distros, Hyper-V / VirtualBox VMs, Snapshots, Sandbox
  // =========================================================================
  app.get('/api/virt/wsl', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const overview = await getCachedOrFreshWslOverview(forceFresh);
    res.json(overview);
  });

  app.post('/api/virt/wsl/action', requireAuth, async (req, res) => {
    const distro = typeof req.body?.distro === 'string' ? req.body.distro.trim() : '';
    const action = req.body?.action as 'start' | 'terminate' | 'shutdown-all';
    if (!['start', 'terminate', 'shutdown-all'].includes(action)) {
      res.status(400).json({ error: 'Action must be start, terminate, or shutdown-all.' });
      return;
    }
    const result = await controlWslDistro(distro, action);
    void refreshTelemetryTierNow('virt');
    appendAudit({
      id: `wsl-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Console',
      command: action === 'shutdown-all' ? 'wsl --shutdown' : `wsl ${action} ${distro}`,
      riskTier: 'elevated',
      decision: 'approved-and-executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'WSL2',
      summary: result.message,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.post('/api/virt/wsl/install', requireAuth, async (req, res) => {
    const distro = typeof req.body?.distro === 'string' ? req.body.distro.trim() : '';
    const webDownload = req.body?.webDownload !== false;
    const result = await installWslDistro(distro, webDownload);
    void refreshTelemetryTierNow('virt');
    appendAudit({
      id: `wsl-inst-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Console',
      command: result.command || `wsl.exe --install -d ${distro}`,
      riskTier: 'elevated',
      decision: 'approved-and-executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'WSL2',
      summary: result.message,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.message, command: result.command });
      return;
    }
    res.json(result);
  });

  app.get('/api/virt/vms', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const overview = await getCachedOrFreshVmOverview(WORKSPACE_ROOT, forceFresh);
    res.json(overview);
  });

  app.get('/api/virt/hyperv/status', requireAuth, async (_req, res) => {
    const status = await inspectHyperVHostStatus(WORKSPACE_ROOT);
    res.json({ status });
  });

  app.post('/api/virt/hyperv/setup', requireAuth, async (req, res) => {
    const payload = {
      enableHyperVFeature: req.body?.enableHyperVFeature !== false,
      includeWindowsHomeDism: req.body?.includeWindowsHomeDism === true,
      ensureVmmsServiceRunning: req.body?.ensureVmmsServiceRunning !== false,
      addCurrentUserToHyperVAdmins: req.body?.addCurrentUserToHyperVAdmins !== false,
      configureWorkspaceStoragePaths: req.body?.configureWorkspaceStoragePaths !== false,
      enableEnhancedSessionMode: req.body?.enableEnhancedSessionMode !== false,
      createNatSwitch: req.body?.createNatSwitch === true,
      natSwitchName:
        typeof req.body?.natSwitchName === 'string' && req.body.natSwitchName.trim()
          ? req.body.natSwitchName.trim()
          : 'MoneyDeck-NAT-Switch',
      natSubnetCidr:
        typeof req.body?.natSubnetCidr === 'string' && req.body.natSubnetCidr.trim()
          ? req.body.natSubnetCidr.trim()
          : '10.88.0.0/24',
    };

    const result = await installAndConfigureHyperV(payload, WORKSPACE_ROOT);
    appendAudit({
      id: `hv-setup-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Console',
      command: `[Hyper-V Auto-Install & Config] vmms=${payload.ensureVmmsServiceRunning} nat=${payload.createNatSwitch ? payload.natSwitchName : 'none'}`,
      riskTier: 'elevated',
      decision: 'approved-and-executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: 'hyper-v',
      summary: result.message,
    });
    if (!result.ok && !result.powerShellScript) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.post('/api/virt/vms/provision', requireAuth, async (req, res) => {
    const payload: VmProvisionPayload = {
      hypervisor: req.body?.hypervisor === 'virtualbox' ? 'virtualbox' : 'hyper-v',
      name: typeof req.body?.name === 'string' ? req.body.name.trim() : '',
      osPreset: req.body?.osPreset,
      cpuCount: Number(req.body?.cpuCount ?? 2),
      memoryMb: Number(req.body?.memoryMb ?? 4096),
      diskGb: Number(req.body?.diskGb ?? req.body?.diskSizeGb ?? 40),
      switchName: typeof req.body?.switchName === 'string' ? req.body.switchName.trim() : 'Default Switch',
      isoPath: typeof req.body?.isoPath === 'string' ? req.body.isoPath.trim() : '',
      autoStart: req.body?.autoStart === true,
    };

    const result = await provisionLocalVm(payload, WORKSPACE_ROOT);
    appendAudit({
      id: `vm-prov-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Console',
      command: `[Provision ${payload.hypervisor}] ${payload.name} (${payload.cpuCount} vCPU, ${payload.memoryMb} MB RAM, ${payload.diskGb} GB)`,
      riskTier: 'elevated',
      decision: 'approved-and-executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: payload.hypervisor,
      summary: result.message,
    });
    if (!result.ok) {
      res.status(400).json({
        error: result.message,
        powerShellScript: result.powerShellScript,
      });
      return;
    }
    res.json(result);
  });

  app.post('/api/virt/vms/action', requireAuth, async (req, res) => {
    const hypervisor = req.body?.hypervisor as 'hyper-v' | 'virtualbox' | 'vmware';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const action = req.body?.action as 'start' | 'stop' | 'pause' | 'save' | 'reset';
    if (!['hyper-v', 'virtualbox', 'vmware'].includes(hypervisor)) {
      res.status(400).json({ error: 'Invalid hypervisor.' });
      return;
    }
    if (!['start', 'stop', 'pause', 'save', 'reset'].includes(action)) {
      res.status(400).json({ error: 'Invalid VM action.' });
      return;
    }
    const result = await controlLocalVm({ hypervisor, name, action });
    appendAudit({
      id: `vm-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Console',
      command: `${hypervisor} ${action} ${name}`,
      riskTier: 'elevated',
      decision: 'approved-and-executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: hypervisor,
      summary: result.message,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.post('/api/virt/vms/snapshot', requireAuth, async (req, res) => {
    const hypervisor = req.body?.hypervisor as 'hyper-v' | 'virtualbox' | 'vmware';
    const vmName = typeof req.body?.vmName === 'string' ? req.body.vmName.trim() : '';
    const action = req.body?.action as 'create' | 'restore';
    const snapshotName = typeof req.body?.snapshotName === 'string' ? req.body.snapshotName.trim() : '';
    if (!['create', 'restore'].includes(action)) {
      res.status(400).json({ error: 'Snapshot action must be create or restore.' });
      return;
    }
    const result = await manageVmSnapshot({ hypervisor, vmName, action, snapshotName });
    appendAudit({
      id: `snap-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Console',
      command: `${hypervisor} snapshot ${action} ${vmName} (${snapshotName})`,
      riskTier: action === 'restore' ? 'destructive' : 'elevated',
      decision: 'approved-and-executed',
      exitCode: result.ok ? 0 : 1,
      durationMs: 0,
      matchedAppName: hypervisor,
      summary: result.message,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.post('/api/virt/sandbox/run', requireAuth, async (req, res) => {
    const runtime = req.body?.runtime as 'docker-pwsh' | 'docker-bash' | 'windows-sandbox-wsb';
    const script = typeof req.body?.script === 'string' ? req.body.script : '';
    const readOnlyMount = req.body?.readOnlyMount !== false;
    const networking = req.body?.networking === true;
    const vGpu = req.body?.vGpu === true;

    if (!['docker-pwsh', 'docker-bash', 'windows-sandbox-wsb'].includes(runtime)) {
      res.status(400).json({ error: 'Invalid sandbox runtime.' });
      return;
    }
    if (runtime !== 'windows-sandbox-wsb' && !script.trim()) {
      res.status(400).json({ error: 'Provide a script to run inside the isolated sandbox.' });
      return;
    }

    const result = await runIsolatedSandbox({
      runtime,
      script,
      workspaceRoot: WORKSPACE_ROOT,
      readOnlyMount,
      networking,
      vGpu,
    });
    appendAudit({
      id: `sbx-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Sandbox Runner',
      command: `[${runtime}] ${(script.trim() || 'Generate .wsb profile').slice(0, 72)}`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      matchedAppName: 'Sandbox',
      summary: result.ok ? `Sandbox run succeeded (${result.engine})` : `Sandbox note (${result.engine})`,
    });
    res.json(result);
  });

  // =========================================================================
  // Zero-Trust Security Center, TOTP 2FA, DLP, FIM, Windows Posture & Panic
  // =========================================================================
  app.get('/api/security/overview', requireAuth, (_req, res) => {
    const auditChain = verifyAuditLedgerChain(state.auditLog);
    const fim = verifyFimBaseline(WORKSPACE_ROOT, state.fimBaseline, state.fimCapturedAt);
    res.json({
      config: state.security,
      totpEnrolled: Boolean(state.totpSecret && state.security.totpEnabled),
      auditChain,
      fim,
      executionMode: state.executionMode,
    });
  });

  app.put('/api/security/config', requireAuth, (req, res) => {
    state.security = sanitizeSecurityConfig(req.body, state.security);
    saveState(state);
    const { token } = extractSessionAuth(req);
    if (state.security.allowCookieSession && token) {
      setSessionCookieIfEnabled(req, res, token);
    } else if (!state.security.allowCookieSession) {
      clearSessionCookie(req, res);
    }
    appendAudit({
      id: `sec-cfg-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[Zero-Trust Config] DLP:${state.security.outboundDlpRedaction} AirGap:${state.security.airGappedAiOnly} IPGuard:${state.security.enforceIpAllowlist} CookieSession:${state.security.allowCookieSession}`,
      riskTier: 'elevated',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Zero-Trust Guard',
      summary: 'Updated Zero-Trust security policies and DLP guardrails.',
    });
    res.json({ config: state.security });
  });

  app.post('/api/security/totp/setup', requireAuth, (_req, res) => {
    pendingTotpEnrollmentSecret = generateTotpSecret();
    const otpauthUri = buildOtpAuthUri(pendingTotpEnrollmentSecret, 'LocalOperator', 'MoneyDeck');
    res.json({
      secret: pendingTotpEnrollmentSecret,
      otpauthUri,
    });
  });

  app.post('/api/security/totp/enable', requireAuth, (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const candidateSecret = pendingTotpEnrollmentSecret || state.totpSecret;
    if (!candidateSecret) {
      res.status(400).json({ error: 'Generate a TOTP 2FA secret key first.' });
      return;
    }
    if (!verifyTotpCode(candidateSecret, code)) {
      res.status(400).json({
        error: 'Invalid 6-digit verification code. Check your authenticator clock and try again.',
      });
      return;
    }
    state.totpSecret = candidateSecret;
    state.security.totpEnabled = true;
    pendingTotpEnrollmentSecret = null;
    saveState(state);
    appendAudit({
      id: `2fa-on-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: '[Vault 2FA] Enabled RFC 6238 TOTP Authenticator',
      riskTier: 'elevated',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Vault Security',
      summary: 'Enrolled RFC 6238 TOTP 2FA for local vault authentication.',
    });
    res.json({ ok: true, config: state.security });
  });

  app.post('/api/security/totp/disable', requireAuth, (_req, res) => {
    state.security.totpEnabled = false;
    state.totpSecret = null;
    pendingTotpEnrollmentSecret = null;
    saveState(state);
    appendAudit({
      id: `2fa-off-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: '[Vault 2FA] Disabled TOTP 2FA',
      riskTier: 'elevated',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Vault Security',
      summary: 'Disabled TOTP 2FA requirement on vault login.',
    });
    res.json({ ok: true, config: state.security });
  });

  app.post('/api/security/jit-elevate', requireAuth, (req, res) => {
    const minutes = Number(req.body?.minutes ?? 0);
    if (![0, 5, 10, 15, 30].includes(minutes)) {
      res.status(400).json({ error: 'JIT duration must be 0, 5, 10, 15, or 30 minutes.' });
      return;
    }
    if (minutes === 0) {
      state.security.jitElevationUntil = null;
      state.executionMode = 'approval-required';
      appendAudit({
        id: `jit-off-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Local Operator',
        command: '[JIT Elevation] Revoked -> Approval Gate',
        riskTier: 'standard',
        decision: 'executed',
        exitCode: 0,
        durationMs: 1,
        matchedAppName: 'Zero-Trust Guard',
        summary: 'Revoked temporary Full Access window and restored Approval Gate.',
      });
    } else {
      const expiresIso = new Date(Date.now() + minutes * 60_000).toISOString();
      state.security.jitElevationUntil = expiresIso;
      state.executionMode = 'full-access';
      appendAudit({
        id: `jit-on-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Local Operator',
        command: `[JIT Elevation] Granted Full Access for ${minutes}m`,
        riskTier: 'elevated',
        decision: 'approved-and-executed',
        exitCode: 0,
        durationMs: 1,
        matchedAppName: 'Zero-Trust Guard',
        summary: `Activated temporary Full Access until ${expiresIso}.`,
      });
    }
    res.json({
      executionMode: state.executionMode,
      config: state.security,
    });
  });

  app.post('/api/security/fim/baseline', requireAuth, (_req, res) => {
    state.fimBaseline = captureFimBaseline(WORKSPACE_ROOT);
    state.fimCapturedAt = new Date().toISOString();
    saveState(state);
    appendAudit({
      id: `fim-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[FIM] Captured SHA-256 Baseline (${state.fimBaseline.length} files)`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: 0,
      durationMs: 5,
      matchedAppName: 'File Integrity Monitor',
      summary: `Snapshotted SHA-256 hashes for ${state.fimBaseline.length} workspace scripts and config files.`,
    });
    const verification = verifyFimBaseline(WORKSPACE_ROOT, state.fimBaseline, state.fimCapturedAt);
    res.json(verification);
  });

  app.get('/api/security/fim/verify', requireAuth, (_req, res) => {
    const verification = verifyFimBaseline(WORKSPACE_ROOT, state.fimBaseline, state.fimCapturedAt);
    res.json(verification);
  });

  app.get('/api/security/audit/verify', requireAuth, (_req, res) => {
    const verification = verifyAuditLedgerChain(state.auditLog);
    res.json(verification);
  });

  app.post('/api/security/scan', requireAuth, (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 12000) : '';
    const exfiltration = scanCommandForExfiltration(text);
    const dlp = scrubOutboundTextForDlp(text);
    res.json({ exfiltration, dlp });
  });

  app.get('/api/security/posture', requireAuth, async (_req, res) => {
    const portsData = await listListeningPorts();
    const posture = await inspectHostSecurityPosture(
      WORKSPACE_ROOT,
      portsData.ports,
      state.security
    );
    res.json(posture);
  });

  app.post('/api/security/panic', requireAuth, (req, res) => {
    let killedJobsCount = 0;
    for (const [jobId, job] of activeStreamJobs.entries()) {
      try {
        job.kill();
        killedJobsCount += 1;
      } catch {
        // Ignore already exited
      }
      activeStreamJobs.delete(jobId);
    }

    state.executionMode = 'safe-allowlist';
    state.security.jitElevationUntil = null;
    appendAudit({
      id: `panic-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Emergency Kill-Switch',
      command: `[PANIC LOCKDOWN] Terminated ${killedJobsCount} jobs, locked to Safe Allowlist, purged sessions`,
      riskTier: 'destructive',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Zero-Trust Guard',
      summary: 'Emergency Panic Kill-Switch activated by operator.',
    });

    sessions.clear();
    clearSessionCookie(req, res);
    res.json({
      ok: true,
      killedJobsCount,
      executionMode: state.executionMode,
    });
  });

  // ============================================================================
  // Android ADB Terminal, Wireless Pairing, Logcat & AI Device Diagnostics
  // ============================================================================
  app.get('/api/adb/overview', requireAuth, async (req, res) => {
    try {
      const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
      const overview = await getCachedOrFreshAdbOverview(forceFresh);
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect ADB.' });
    }
  });

  app.post('/api/adb/connect', requireAuth, async (req, res) => {
    const hostPort = typeof req.body?.hostPort === 'string' ? req.body.hostPort.trim() : '';
    const pairingCode = typeof req.body?.pairingCode === 'string' ? req.body.pairingCode.trim() : undefined;
    const pairHostPort = typeof req.body?.pairHostPort === 'string' ? req.body.pairHostPort.trim() : undefined;
    try {
      const result = await connectWirelessAdbDevice(hostPort, pairingCode, pairHostPort);
      appendAudit({
        id: `adb-conn-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Android ADB Bridge',
        command: pairingCode
          ? `adb pair ${pairHostPort || hostPort} & connect ${hostPort}`
          : `adb connect ${hostPort}`,
        riskTier: 'elevated',
        decision: 'executed',
        exitCode: 0,
        durationMs: 25,
        matchedAppName: 'Android ADB & Fastboot',
        summary: result.message,
      });
      const overview = await getAdbOverview();
      res.json({ result, overview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Wireless ADB connection failed.' });
    }
  });

  app.get('/api/adb/mdns', requireAuth, async (_req, res) => {
    try {
      const endpoints = await discoverAdbMdnsEndpoints();
      res.json({ endpoints });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'mDNS scan failed.' });
    }
  });

  app.post('/api/adb/disconnect', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    if (!serial) {
      res.status(400).json({ error: 'Device serial is required.' });
      return;
    }
    const result = await disconnectWirelessAdbDevice(serial);
    const overview = await getAdbOverview();
    res.json({ result, overview });
  });

  app.post('/api/adb/execute', requireAuth, async (req, res) => {
    const rawCommand = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : undefined;
    const approvedByUser = req.body?.approvedByUser === true;

    if (!rawCommand) {
      res.status(400).json({ error: 'ADB command cannot be empty.' });
      return;
    }

    try {
      const tokenized = tokenizeAdbCommand(rawCommand, serial);
      const evaluation = evaluateCommandPolicy(
        tokenized.normalizedCommand,
        state.executionMode,
        state.apps,
        {
          customDenylist: state.settings.customDenylist,
          customAllowlist: state.settings.customAllowlist,
        }
      );

      if (evaluation.decision === 'block') {
        appendAudit({
          id: `adb-blk-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          actor: 'Android ADB Terminal',
          command: tokenized.normalizedCommand,
          riskTier: evaluation.riskTier,
          decision: 'blocked',
          exitCode: null,
          durationMs: 0,
          matchedAppName: evaluation.matchedAppName ?? 'Android ADB & Fastboot',
          summary: evaluation.reasons.join(' '),
        });
        res.status(403).json({
          error: evaluation.reasons.join(' '),
          evaluation,
        });
        return;
      }

      if (evaluation.decision === 'require-approval' && !approvedByUser) {
        res.status(202).json({
          requiresApproval: true,
          evaluation,
        });
        return;
      }

      const execRes = await runAdbCommand(rawCommand, serial);
      execRes.riskTier = evaluation.riskTier;

      appendAudit({
        id: `adb-run-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Android ADB Terminal',
        command: execRes.command,
        riskTier: evaluation.riskTier,
        decision: approvedByUser ? 'approved-and-executed' : 'executed',
        exitCode: execRes.exitCode,
        durationMs: execRes.durationMs,
        matchedAppName: 'Android ADB & Fastboot',
        summary: execRes.ok
          ? `Executed on ${serial || 'default device'} (${execRes.stdout.slice(0, 90)})`
          : `Failed: ${execRes.stderr.slice(0, 90)}`,
      });

      res.json({ result: execRes, evaluation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid ADB command.' });
    }
  });

  app.get('/api/adb/logcat', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    const levelRaw = typeof req.query.level === 'string' ? req.query.level.toUpperCase() : 'ALL';
    const filterLevel: 'ALL' | 'W' | 'E' =
      levelRaw === 'E' ? 'E' : levelRaw === 'W' ? 'W' : 'ALL';
    try {
      const snapshot = await getDeviceLogcatSnapshot(serial, filterLevel, 80);
      res.json(snapshot);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to fetch Logcat.' });
    }
  });

  app.get('/api/adb/packages', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial.trim() : '';
    const includeSystem = req.query.system === 'true';
    try {
      const result = await listDevicePackages(serial, includeSystem);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to list APK packages.' });
    }
  });

  app.post('/api/adb/install-tools', requireAuth, async (_req, res) => {
    const script = buildWindowsAdbInstallerScript();
    if (process.platform === 'win32' && ALLOW_LOCAL_POWERSHELL) {
      const evaluation = evaluateCommandPolicy(
        'Invoke-WebRequest https://dl.google.com/android/repository/platform-tools-latest-windows.zip',
        state.executionMode,
        state.apps
      );
      const execRes = await executePowerShellCommand({
        id: `adb-inst-${crypto.randomUUID().slice(0, 8)}`,
        command: script,
        cwd: WORKSPACE_ROOT,
        workspaceRoot: WORKSPACE_ROOT,
        evaluation,
        actor: 'Android ADB Setup',
        allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
        timeoutMs: 120_000,
      });
      appendAudit({
        id: `adb-inst-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Android ADB Setup',
        command: 'Install Google Android SDK Platform-Tools (C:\\platform-tools)',
        riskTier: 'elevated',
        decision: 'approved-and-executed',
        exitCode: execRes.exitCode,
        durationMs: execRes.durationMs,
        matchedAppName: 'Android ADB & Fastboot',
        summary: execRes.exitCode === 0 ? 'Installed Android SDK Platform-Tools (adb & fastboot) to C:\\platform-tools.' : execRes.stderr,
      });
      res.json({
        ok: execRes.exitCode === 0,
        executedOnHost: true,
        script,
        message:
          execRes.exitCode === 0
            ? 'Installed Google Android SDK Platform-Tools (adb.exe, fastboot.exe) into C:\\platform-tools.'
            : execRes.stderr || 'Platform-Tools installer returned a non-zero exit status.',
      });
      return;
    }

    appendAudit({
      id: `adb-inst-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Android ADB Setup',
      command: 'Generate Windows Android Platform-Tools installer script',
      riskTier: 'standard',
      decision: 'executed',
      exitCode: 0,
      durationMs: 4,
      matchedAppName: 'Android ADB & Fastboot',
      summary: 'Generated direct 1-Click Windows PowerShell installer for Google Android SDK Platform-Tools (no winget required).',
    });

    res.json({
      ok: true,
      executedOnHost: false,
      script,
      message:
        'Generated 1-Click Windows PowerShell installer script for Google Platform-Tools (adb + fastboot, no winget required).',
    });
  });

  app.post('/api/adb/ai-assist', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial.trim() : '';
    const mode = req.body?.mode === 'diagnose-logcat' ? 'diagnose-logcat' : 'generate-command';
    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const rawLogcat = typeof req.body?.logcatText === 'string' ? req.body.logcatText.trim() : '';

    if (!rawPrompt && !rawLogcat) {
      res.status(400).json({ error: 'Provide an ADB request or Logcat trace to analyze.' });
      return;
    }

    const serialDisplay = serial || '<device-serial>';
    const inputText =
      mode === 'diagnose-logcat'
        ? `Target Android Device Serial: ${serialDisplay}\nOperator Question: ${rawPrompt || 'Diagnose the Android Logcat errors/ANR below, explain the root cause, and provide exact adb commands to inspect or fix the issue.'}\n\nLogcat / Dumpsys Output:\n${rawLogcat.slice(0, 6000)}`
        : `Target Android Device Serial: ${serialDisplay}\nOperator Request: ${rawPrompt}\n\nProvide a concise technical explanation and exact runnable \`adb${serial ? ` -s ${serial}` : ''} ...\` command(s) inside a fenced code block.`;

    const scrubbedInput = state.security.outboundDlpRedaction
      ? scrubOutboundTextForDlp(inputText).scrubbedText
      : inputText;

    const systemInstruction = [
      'You are MoneyDeck Android ADB & Systems Architect.',
      serial
        ? `The active Android device serial is "${serial}".`
        : 'No specific device serial is currently selected; generate standard adb commands.',
      `Always generate safe, accurate \`adb${serial ? ` -s ${serial}` : ''} ...\` commands inside a \`\`\`powershell or \`\`\`bash code block so the operator can execute them in 1 click.`,
      'Prefer read-only inspection (`adb shell dumpsys`, `adb shell getprop`, `adb shell pm list`, `adb logcat -d`) before state-mutating operations.',
    ].join(' ');

    const started = Date.now();
    try {
      const candidateConns = state.security.airGappedAiOnly
        ? state.connections.filter(
            (c) =>
              c.enabled &&
              (c.provider === 'ollama' ||
                c.baseUrl.includes('127.0.0.1') ||
                c.baseUrl.includes('localhost'))
          )
        : state.connections;

      if (state.security.airGappedAiOnly && candidateConns.length === 0) {
        res.status(403).json({
          error:
            'Air-Gapped Local AI Only mode is active, and no enabled loopback Ollama / LM Studio connection was found.',
        });
        return;
      }

      const primary = candidateConns.find((c) => c.enabled) ?? state.connections[0];
      const aiRes = await invokeAiWithFailover({
        primaryConnection: primary,
        primaryModel: primary.defaultModel || primary.models[0] || GEMINI_MODEL,
        allConnections: candidateConns.length > 0 ? candidateConns : state.connections,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        systemInstruction,
        userContent: scrubbedInput,
        reasoningPreset: state.settings.ai.reasoningPreset,
      });

      const replyText = aiRes.reply.answer || '';
      const codeMatch = replyText.match(/```(?:powershell|bash|sh|adb)?\s*([\s\S]*?)```/i);
      const suggestedCommand =
        aiRes.reply.proposedCommand ||
        (codeMatch
          ? codeMatch[1]
              .split(/\r?\n/)
              .map((l: string) => l.trim())
              .find((l: string) => l.length > 0 && !l.startsWith('#')) ?? null
          : null);

      appendAudit({
        id: `adb-ai-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: `Android AI (${aiRes.modelUsed})`,
        command: suggestedCommand || `[ADB AI ${mode}] ${rawPrompt.slice(0, 72)}`,
        riskTier: 'read-only',
        decision: 'agent-query',
        exitCode: 0,
        durationMs: Date.now() - started,
        matchedAppName: 'Android ADB & Fastboot',
        summary: `AI ${mode === 'diagnose-logcat' ? 'Logcat diagnosis' : 'ADB command synthesis'} via ${aiRes.connectionUsed.name}.`,
      });

      res.json({
        reply: replyText,
        suggestedCommand,
        modelUsed: aiRes.modelUsed,
        connectionName: aiRes.connectionUsed.name,
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `AI provider unreachable: ${err.message}`
            : 'AI provider unreachable (configure GEMINI_API_KEY in .env or start Ollama on 127.0.0.1:11434).',
      });
    }
  });

  // ============================================================================
  // Wi-Fi Airwaves Scanner, LAN Device Discovery & Network Socket Listener
  // ============================================================================
  app.get('/api/network-radar/overview', requireAuth, async (req, res) => {
    try {
      const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
      const overview = await getCachedOrFreshNetworkRadar(forceFresh);
      res.json(overview);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to scan Wi-Fi and LAN devices.',
      });
    }
  });

  app.post('/api/network-radar/probe', requireAuth, async (req, res) => {
    const ipAddress = typeof req.body?.ipAddress === 'string' ? req.body.ipAddress.trim() : '';
    try {
      const probe = await probeLanDevicePorts(ipAddress);
      appendAudit({
        id: `lan-prb-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Network Radar',
        command: `[LAN Port Probe] ${ipAddress}`,
        riskTier: 'read-only',
        decision: 'executed',
        exitCode: 0,
        durationMs: probe.latencyMs,
        matchedAppName: 'Network & Firewall',
        summary: `Probed ${ipAddress} — open TCP ports: ${probe.openPorts.join(', ') || 'none'}`,
      });
      res.json(probe);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid IPv4 address for LAN probe.',
      });
    }
  });

  app.post('/api/network-radar/ai-audit', requireAuth, async (_req, res) => {
    const started = Date.now();
    const overview = await getNetworkRadarOverview();
    const summaryPayload = [
      `Local Subnet: ${overview.subnetPrefix} (Host IP: ${overview.localIp} on ${overview.wifiInterface})`,
      `Nearby Wi-Fi APs (${overview.wifiNetworks.length}):`,
      ...overview.wifiNetworks.map(
        (w) =>
          `- SSID="${w.ssid}" BSSID=${w.bssid} Signal=${w.signalPct}% (${w.rssiDbm} dBm) Ch=${w.channel} (${w.band}) Auth=${w.authentication}/${w.encryption}${w.securityWarning ? ` [WARNING: ${w.securityWarning}]` : ''}`
      ),
      `Discovered LAN Devices (${overview.lanDevices.length}):`,
      ...overview.lanDevices.map(
        (d) =>
          `- IP=${d.ipAddress} MAC=${d.macAddress} Host=${d.hostname} Vendor="${d.vendor}" Type=${d.deviceType} OpenPorts=[${d.openPorts.join(', ')}]`
      ),
      `Active Host Socket Connections (${overview.activeConnections.length}):`,
      ...overview.activeConnections.map(
        (c) =>
          `- ${c.protocol} ${c.localAddress}:${c.localPort} -> ${c.remoteAddress}:${c.remotePort} (${c.state}) Process=${c.processName} (PID ${c.pid})`
      ),
    ].join('\n');

    try {
      const primary = state.connections.find((c) => c.enabled) ?? state.connections[0];
      const authAi = resolveAuthorizedAiCall(primary, summaryPayload);
      if (!authAi.ok) {
        res.status(authAi.status).json({ error: authAi.error });
        return;
      }
      const aiRes = await invokeAiWithFailover({
        primaryConnection: authAi.primaryConnection,
        primaryModel: authAi.primaryConnection.defaultModel || authAi.primaryConnection.models[0] || GEMINI_MODEL,
        allConnections: authAi.allowedPool,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        systemInstruction:
          'You are MoneyDeck Wi-Fi & LAN Security Analyst. Review the Wi-Fi APs, ARP/LAN neighbors, and active TCP sockets. Flag open/rogue Wi-Fi APs, exposed LAN ports (like ADB 5555 or SMB 445), and give concise PowerShell / firewall hardening commands.',
        userContent: authAi.scrubbedText,
        reasoningPreset: state.settings.ai.reasoningPreset,
      });

      res.json({
        report: aiRes.reply.answer,
        suggestedCommand: aiRes.reply.proposedCommand || null,
        modelUsed: aiRes.modelUsed,
        connectionName: aiRes.connectionUsed.name,
        latencyMs: Date.now() - started,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `AI network auditor unreachable: ${err.message}`
            : 'AI provider unreachable (configure GEMINI_API_KEY in .env or start Ollama on 127.0.0.1:11434).',
      });
    }
  });

  // ============================================================================
  // 14-Category Upgrade Endpoints: Workspace CRUD/Search, SSE Streams, ADB Tools,
  // LAN WoL/Nicknames, Policy Dry-Run, Monthly Audit Archives & Stack Readiness
  // ============================================================================

  // [2] Workspace Create File, Rename, Delete, Find-in-Files
  app.post('/api/workspace/file/create', requireAuth, (req, res) => {
    const rel = typeof req.body?.path === 'string' ? req.body.path : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    try {
      const file = createWorkspaceFile(WORKSPACE_ROOT, rel, content);
      appendAudit({
        id: `ws-new-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Workspace Editor',
        command: `[Create File] ${file.relativePath}`,
        riskTier: 'standard',
        decision: 'executed',
        exitCode: 0,
        durationMs: 1,
        matchedAppName: 'Workspace Explorer',
        summary: `Created workspace file ${file.relativePath}`,
      });
      res.status(201).json({ file });
    } catch (err) {
      const status = err instanceof WorkspaceFsError ? err.status : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to create file.' });
    }
  });

  app.post('/api/workspace/rename', requireAuth, (req, res) => {
    const fromPath = typeof req.body?.fromPath === 'string' ? req.body.fromPath : '';
    const toPath = typeof req.body?.toPath === 'string' ? req.body.toPath : '';
    try {
      const out = renameWorkspaceEntry(WORKSPACE_ROOT, fromPath, toPath);
      appendAudit({
        id: `ws-ren-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Workspace Editor',
        command: `[Rename] ${fromPath} -> ${out.relativePath}`,
        riskTier: 'standard',
        decision: 'executed',
        exitCode: 0,
        durationMs: 1,
        matchedAppName: 'Workspace Explorer',
        summary: `Renamed ${fromPath} to ${out.relativePath}`,
      });
      res.json(out);
    } catch (err) {
      const status = err instanceof WorkspaceFsError ? err.status : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to rename entry.' });
    }
  });

  app.delete('/api/workspace/entry', requireAuth, (req, res) => {
    const rel = typeof req.body?.path === 'string' ? req.body.path : '';
    try {
      const out = deleteWorkspaceEntry(WORKSPACE_ROOT, rel);
      appendAudit({
        id: `ws-del-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Workspace Editor',
        command: `[Delete] ${out.deletedPath}`,
        riskTier: 'elevated',
        decision: 'approved-and-executed',
        exitCode: 0,
        durationMs: 1,
        matchedAppName: 'Workspace Explorer',
        summary: `Deleted workspace entry ${out.deletedPath}`,
      });
      res.json({ ok: true, deletedPath: out.deletedPath });
    } catch (err) {
      const status = err instanceof WorkspaceFsError ? err.status : 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete entry.' });
    }
  });

  app.get('/api/workspace/search', requireAuth, (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const result = searchWorkspaceFiles(WORKSPACE_ROOT, q, 80);
    res.json(result);
  });

  // [4] AI Studio: SSE Ollama Pull, LM Studio Control, Arena History
  app.post('/api/local-ai/ollama/pull-stream', requireAuth, async (req, res) => {
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    if (!model) {
      res.status(400).json({ error: 'Model name is required.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    const ollamaConn = state.connections.find((c) => c.provider === 'ollama');
    const result = await streamOllamaPull({
      model,
      ollamaBaseUrl: ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
      signal: controller.signal,
      onProgress: (info) => {
        res.write(`event: progress\ndata: ${JSON.stringify(info)}\n\n`);
      },
    });
    if (result.ok) {
      res.write(`event: done\ndata: ${JSON.stringify(result)}\n\n`);
    } else {
      res.write(`event: error\ndata: ${JSON.stringify({ error: result.message })}\n\n`);
    }
    res.end();
  });

  app.post('/api/local-ai/lmstudio/action', requireAuth, async (req, res) => {
    const action = req.body?.action === 'unload' ? 'unload' : 'load';
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    const lmConn = state.connections.find((c) => c.baseUrl.includes(':1234'));
    const result = await controlLmStudioModel({
      action,
      model,
      lmStudioBaseUrl: lmConn?.baseUrl || 'http://127.0.0.1:1234',
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/local-ai/arena/history', requireAuth, (_req, res) => {
    res.json({ history: state.arenaBenchmarks });
  });

  app.post('/api/local-ai/software/install', requireAuth, async (req, res) => {
    const target = req.body?.target === 'lmstudio' ? 'lmstudio' : 'ollama';
    const initialModel =
      typeof req.body?.initialModel === 'string' && req.body.initialModel.trim()
        ? req.body.initialModel.trim()
        : 'qwen2.5-coder:14b';

    const script =
      target === 'ollama'
        ? buildWindowsOllamaInstallerScript(initialModel)
        : buildWindowsLmStudioInstallerScript();

    if (process.platform === 'win32' && ALLOW_LOCAL_POWERSHELL) {
      const evaluation = evaluateCommandPolicy(
        target === 'ollama'
          ? 'winget install --id Ollama.Ollama'
          : 'winget install --id ElementLabs.LMStudio',
        state.executionMode,
        state.apps
      );
      const execRes = await executePowerShellCommand({
        id: `ai-inst-${crypto.randomUUID().slice(0, 8)}`,
        command: script,
        cwd: WORKSPACE_ROOT,
        workspaceRoot: WORKSPACE_ROOT,
        evaluation,
        actor: 'Local AI Studio',
        allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
        timeoutMs: 300_000,
      });
      appendAudit({
        id: `ai-inst-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Local AI Studio',
        command:
          target === 'ollama'
            ? `Install Ollama & pull ${initialModel}`
            : 'Install LM Studio & start loopback server (:1234)',
        riskTier: 'elevated',
        decision: 'approved-and-executed',
        exitCode: execRes.exitCode,
        durationMs: execRes.durationMs,
        matchedAppName: target === 'ollama' ? 'Ollama' : 'LM Studio',
        summary:
          execRes.exitCode === 0
            ? `Installed and started local ${target === 'ollama' ? 'Ollama (:11434)' : 'LM Studio (:1234)'}.`
            : execRes.stderr || 'Installer exited with non-zero code.',
      });
      res.json({
        ok: execRes.exitCode === 0,
        executedOnHost: true,
        target,
        action: 'install' as const,
        script,
        message:
          execRes.exitCode === 0
            ? target === 'ollama'
              ? `Installed Ollama, started loopback daemon on 127.0.0.1:11434, and pulled ${initialModel}.`
              : 'Installed LM Studio and started local server on 127.0.0.1:1234.'
            : execRes.stderr || 'Local AI software installer returned a non-zero exit code.',
      });
      return;
    }

    appendAudit({
      id: `ai-inst-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local AI Studio',
      command:
        target === 'ollama'
          ? `Generate 1-Click Windows Ollama installer + pull ${initialModel}`
          : 'Generate 1-Click Windows LM Studio installer + server starter',
      riskTier: 'standard',
      decision: 'executed',
      exitCode: 0,
      durationMs: 3,
      matchedAppName: target === 'ollama' ? 'Ollama' : 'LM Studio',
      summary: `Generated 1-Click PowerShell installer script for ${target === 'ollama' ? 'Ollama (:11434)' : 'LM Studio (:1234)'}.`,
    });

    res.json({
      ok: true,
      executedOnHost: false,
      target,
      action: 'install' as const,
      script,
      message:
        target === 'ollama'
          ? `Generated 1-Click Windows PowerShell installer for Ollama + starter model (${initialModel}). Click "Run in Workbench" or set ALLOW_LOCAL_POWERSHELL=true on your Windows PC for direct host execution.`
          : 'Generated 1-Click Windows PowerShell installer for LM Studio & local server (:1234). Click "Run in Workbench" or set ALLOW_LOCAL_POWERSHELL=true on your Windows PC for direct host execution.',
    });
  });

  app.post('/api/local-ai/software/start-server', requireAuth, async (req, res) => {
    const target = req.body?.target === 'lmstudio' ? 'lmstudio' : 'ollama';
    const ollamaConn = state.connections.find((c) => c.provider === 'ollama');
    const lmConn = state.connections.find((c) => c.id === 'conn-lmstudio');
    const out = await startLocalAiDaemon(
      target,
      ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
      lmConn?.baseUrl || 'http://127.0.0.1:1234'
    );
    appendAudit({
      id: `ai-srv-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local AI Studio',
      command: target === 'ollama' ? 'ollama serve (127.0.0.1:11434)' : 'lms server start --port 1234',
      riskTier: 'standard',
      decision: 'executed',
      exitCode: out.ok ? 0 : 1,
      durationMs: 12,
      matchedAppName: target === 'ollama' ? 'Ollama' : 'LM Studio',
      summary: out.message,
    });
    res.json({
      ...out,
      target,
      action: 'start-server' as const,
    });
  });

  app.post('/api/local-ai/models/download', requireAuth, async (req, res) => {
    const target = req.body?.target === 'lmstudio' ? 'lmstudio' : 'ollama';
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    const ollamaConn = state.connections.find((c) => c.provider === 'ollama');
    const out = await downloadModelViaCli({
      target,
      model,
      ollamaBaseUrl: ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
    });
    appendAudit({
      id: `ai-dl-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local AI Studio',
      command: target === 'ollama' ? `ollama pull ${model}` : `lms get ${model} --yes`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: out.ok ? 0 : 1,
      durationMs: 15,
      matchedAppName: target === 'ollama' ? 'Ollama' : 'LM Studio',
      summary: out.message,
    });
    res.json({
      ...out,
      target,
      action: 'download-model' as const,
    });
  });

  // HuggingFace GGUF Search, Streamed Downloader, Local GGUF Scanner & 1-Click Ollama Wrapper
  app.get('/api/local-ai/hf/search', requireAuth, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'ALL';
    const snap = await getCachedOrFreshResourceSnapshot(false).catch(() => null);
    const firstGpuVramMb = snap?.gpu?.memoryTotalMb ?? 0;
    const hostVramGb = firstGpuVramMb > 0 ? Number((firstGpuVramMb / 1024).toFixed(1)) : 12;
    const hostRamGb = snap?.memory?.totalGb
      ? Number(snap.memory.totalGb.toFixed(1))
      : 16;

    const result = await searchHuggingFaceGgufRepos({
      query,
      category,
      hostVramGb,
      hostRamGb,
    });
    res.json({
      ...result,
      hostVramGb,
      hostRamGb,
      localFiles: listLocalGgufFiles(WORKSPACE_ROOT),
    });
  });

  app.get('/api/local-ai/hf/local-files', requireAuth, (_req, res) => {
    res.json({
      files: listLocalGgufFiles(WORKSPACE_ROOT),
    });
  });

  app.post('/api/local-ai/hf/download-stream', requireAuth, async (req, res) => {
    const repoId = typeof req.body?.repoId === 'string' ? req.body.repoId.trim() : '';
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    const expectedBytes = Number(req.body?.expectedBytes || 0);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const sendFrame = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const out = await streamHuggingFaceGgufDownload({
      repoId,
      filename,
      expectedBytes,
      workspaceRoot: WORKSPACE_ROOT,
      signal: abortController.signal,
      onProgress: (frame) => sendFrame(frame),
    });

    appendAudit({
      id: `hf-dl-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'AI Model Studio',
      command: `hf-gguf-download ${repoId}/${filename}`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: out.ok ? 0 : 1,
      durationMs: 40,
      matchedAppName: 'HuggingFace GGUF',
      summary: out.message,
    });

    sendFrame({
      done: true,
      ok: out.ok,
      message: out.message,
      savedFile: out.savedFile,
      localFiles: listLocalGgufFiles(WORKSPACE_ROOT),
    });
    if (!res.writableEnded) res.end();
  });

  app.post('/api/local-ai/hf/import-ollama', requireAuth, async (req, res) => {
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
    const modelName = typeof req.body?.modelName === 'string' ? req.body.modelName.trim() : '';
    const systemPrompt =
      typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt.trim() : undefined;
    const numCtx = Number(req.body?.numCtx || 16384);
    const temperature = Number(req.body?.temperature ?? 0.2);

    const ollamaConn = state.connections.find((c) => c.provider === 'ollama');
    const out = await registerLocalGgufInOllama({
      filename,
      modelName,
      systemPrompt,
      numCtx,
      temperature,
      workspaceRoot: WORKSPACE_ROOT,
      ollamaBaseUrl: ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
    });

    appendAudit({
      id: `hf-reg-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'AI Model Studio',
      command: `ollama create ${modelName} (from ${filename})`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: out.ok ? 0 : 1,
      durationMs: 25,
      matchedAppName: 'Ollama',
      summary: out.message,
    });
    refreshTelemetryTierNow('local-ai');
    res.json(out);
  });

  // Deep RAG Knowledge Vault: Streamed Indexing with Progress + Cited Q&A Synthesis
  app.post('/api/rag/index-stream', requireAuth, (req, res) => {
    const folders = Array.isArray(req.body?.folders)
      ? (req.body.folders as unknown[]).map((f) => String(f ?? '').trim())
      : state.ragFolders;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendFrame = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const built = buildWorkspaceRagIndex(WORKSPACE_ROOT, folders, (info) => {
      const pct = Math.min(96, Math.max(5, Math.round((info.filesProcessed / 90) * 100)));
      sendFrame({
        status: `Indexing ${info.currentFile} (${info.chunksCreated} chunks)...`,
        filesProcessed: info.filesProcessed,
        chunksCreated: info.chunksCreated,
        currentFile: info.currentFile,
        pct,
      });
    });

    ragChunksCache = built.chunks;
    ragFileCount = built.fileCount;
    ragLastIndexedAt = new Date().toISOString();
    state.ragFolders = built.indexedFolders;
    saveState(state);

    sendFrame({
      done: true,
      pct: 100,
      status: `Indexed ${ragFileCount} files (${ragChunksCache.length} line-numbered chunks)`,
      ragStatus: {
        indexedFolders: state.ragFolders,
        fileCount: ragFileCount,
        chunkCount: ragChunksCache.length,
        lastIndexedAt: ragLastIndexedAt,
        autoGroundWorkbench: state.ragAutoGround,
      },
    });
    if (!res.writableEnded) res.end();
  });

  app.post('/api/rag/ask', requireAuth, async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const mode = req.body?.mode === 'semantic' ? 'semantic' : 'keyword';
    if (!question || question.length > 2000) {
      res.status(400).json({ error: 'Question must be 1–2000 characters.' });
      return;
    }

    if (ragChunksCache.length === 0) {
      const built = buildWorkspaceRagIndex(WORKSPACE_ROOT, state.ragFolders);
      ragChunksCache = built.chunks;
      ragFileCount = built.fileCount;
      ragLastIndexedAt = new Date().toISOString();
    }

    const topMatches =
      mode === 'semantic'
        ? (
            await searchRagSemanticWithOllama(
              ragChunksCache,
              question,
              state.connections.find((c) => c.provider === 'ollama')?.baseUrl ||
                'http://127.0.0.1:11434',
              5
            )
          ).matches
        : searchRagChunks(ragChunksCache, question, 5);

    const citations = topMatches.map((m) => ({
      chunkId: m.id,
      relativePath: m.relativePath,
      startLine: m.startLine ?? 1,
      endLine: m.endLine ?? 25,
      score: m.score,
      excerpt: m.excerpt,
    }));

    const contextBlock = citations
      .map(
        (c, i) =>
          `[Source ${i + 1}: ${c.relativePath}:L${c.startLine}-L${c.endLine}]\n${c.excerpt}`
      )
      .join('\n\n');

    const started = Date.now();
    const primaryConn =
      state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
      state.connections.find((c) => c.enabled) ??
      state.connections[0];
    const primaryModel =
      primaryConn?.defaultModel || primaryConn?.models[0] || GEMINI_MODEL;

    try {
      if (!primaryConn) throw new Error('No AI connection configured');
      const aiRes = await invokeAiWithFailover({
        primaryConnection: primaryConn,
        primaryModel,
        allConnections: state.connections,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        reasoningPreset: state.settings.ai.reasoningPreset,
        systemInstruction:
          'You are MoneyDeck Knowledge Vault Analyst. Answer the user question using ONLY the provided workspace source chunks. Always cite sources inline using [relativePath:Lstart-Lend]. Keep the explanation technical, concise, and actionable.',
        userContent: `Workspace Sources:\n${contextBlock || '(No matching files)'}\n\nQuestion: ${question}`,
      });

      const responsePayload: RagCitedQaResponse = {
        answer: aiRes.reply.answer || buildGroundedRagFallbackAnswer(question, citations),
        citations,
        modelUsed: aiRes.modelUsed,
        connectionName: aiRes.connectionUsed.name,
        latencyMs: aiRes.latencyMs,
        proposedCommand: aiRes.reply.proposedCommand || null,
      };
      res.json(responsePayload);
    } catch {
      const fallback: RagCitedQaResponse = {
        answer: buildGroundedRagFallbackAnswer(question, citations),
        citations,
        modelUsed: 'local-rag-synthesizer',
        connectionName: 'MoneyDeck Knowledge Vault',
        latencyMs: Date.now() - started,
        proposedCommand: null,
      };
      res.json(fallback);
    }
  });

  // Autonomous Agent Workflows with Live PowerShell Tool-Use Loop
  app.post('/api/agents/autonomous/run', requireAuth, async (req, res) => {
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    const agentId = typeof req.body?.agentId === 'string' ? req.body.agentId.trim() : '';
    const approveMutating = req.body?.approveMutating === true;

    if (!goal || goal.length > 2000) {
      res.status(400).json({ error: 'Autonomous workflow goal must be 1–2000 characters.' });
      return;
    }

    const agent = state.agents.find((a) => a.id === agentId) ?? state.agents[0];
    let planningEngine: 'gemini-function-calling' | 'deterministic-fallback' = 'deterministic-fallback';
    let plannedSequence = buildAutonomousToolSequence(goal);

    const geminiConn = state.connections.find((c) => c.provider === 'gemini' && c.enabled);
    if (geminiConn && !state.security.airGappedAiOnly) {
      const fnPlan = await planAutonomousToolsWithGemini({
        connection: geminiConn,
        model: agent?.preferredModel || geminiConn.defaultModel || GEMINI_MODEL,
        agentPrompt: agent?.systemPrompt || 'You are a Windows SysOps specialist.',
        goal,
      });
      if (fnPlan && fnPlan.length > 0) {
        const mapped = fnPlan
          .map((d) => {
            if (d.toolName === 'search_workspace_rag') {
              return {
                thought: d.rationale,
                tool: 'search_workspace_rag' as const,
                toolInput: d.args.query || goal,
                riskTier: 'read-only' as const,
              };
            }
            if (d.toolName === 'read_workspace_file') {
              const rel = (d.args.relativePath || 'package.json').replace(/["'`;|&]/g, '');
              return {
                thought: d.rationale,
                tool: 'run_readonly_powershell' as const,
                toolInput:
                  process.platform === 'win32'
                    ? `Get-Content -LiteralPath "${rel}" -TotalCount 80`
                    : `head -n 80 "${rel}"`,
                riskTier: 'read-only' as const,
              };
            }
            if (d.toolName === 'propose_mutating_command' && d.args.command) {
              return {
                thought: d.rationale,
                tool: 'propose_mutating_command' as const,
                toolInput: d.args.command,
                riskTier: 'elevated' as const,
              };
            }
            if (d.toolName === 'run_readonly_powershell' && d.args.command) {
              return {
                thought: d.rationale,
                tool: 'run_readonly_powershell' as const,
                toolInput: d.args.command,
                riskTier: 'read-only' as const,
              };
            }
            return null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);
        if (mapped.length > 0) {
          plannedSequence = mapped;
          planningEngine = 'gemini-function-calling';
        }
      }
    }

    const steps: AutonomousAgentStep[] = [];
    let proposedMutatingCommand: string | null = null;
    let pausedForApproval = false;
    const loopStartedAt = Date.now();

    if (ragChunksCache.length === 0) {
      const built = buildWorkspaceRagIndex(WORKSPACE_ROOT, state.ragFolders);
      ragChunksCache = built.chunks;
      ragFileCount = built.fileCount;
      ragLastIndexedAt = new Date().toISOString();
    }

    for (let idx = 0; idx < plannedSequence.length; idx++) {
      const item = plannedSequence[idx];
      const stepStarted = Date.now();

      if (item.tool === 'search_workspace_rag') {
        const hits = searchRagChunks(ragChunksCache, item.toolInput, 3);
        const obs =
          hits.length > 0
            ? hits
                .map(
                  (h) =>
                    `[${h.relativePath}:L${h.startLine ?? 1}-L${h.endLine ?? 20}] (score ${h.score}): ${h.excerpt
                      .replace(/\s+/g, ' ')
                      .slice(0, 160)}`
                )
                .join('\n')
            : 'No matching workspace files found in RAG index.';
        steps.push({
          stepNumber: idx + 1,
          totalSteps: plannedSequence.length,
          timestamp: new Date().toISOString(),
          thought: item.thought,
          tool: item.tool,
          toolInput: item.toolInput,
          riskTier: 'read-only',
          requiresApproval: false,
          executedAutomatically: true,
          observation: obs,
          durationMs: Date.now() - stepStarted,
          status: 'completed',
        });
        continue;
      }

      // Evaluate command policy for PowerShell tool calls
      const evaluation = evaluateCommandPolicy(
        item.toolInput,
        state.executionMode,
        state.apps,
        {
          customDenylist: state.settings.customDenylist,
          customAllowlist: state.settings.customAllowlist,
        }
      );

      const isReadOnlySafe =
        item.tool === 'run_readonly_powershell' &&
        evaluation.riskTier === 'read-only' &&
        evaluation.decision !== 'block';

      if (isReadOnlySafe || approveMutating) {
        const execOut = await executePowerShellCommand({
          id: `auto-step-${idx + 1}-${crypto.randomUUID().slice(0, 6)}`,
          command: item.toolInput,
          cwd: WORKSPACE_ROOT,
          workspaceRoot: WORKSPACE_ROOT,
          evaluation,
          actor: agent?.name || 'Autonomous Agent',
          allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
          timeoutMs: Math.min(15, state.settings.commandTimeoutSec) * 1000,
        });
        const combinedOut = (execOut.stdout || execOut.stderr || '(Command completed with empty output)').trim();
        steps.push({
          stepNumber: idx + 1,
          totalSteps: plannedSequence.length,
          timestamp: new Date().toISOString(),
          thought: item.thought,
          tool: item.tool,
          toolInput: item.toolInput,
          riskTier: evaluation.riskTier,
          requiresApproval: false,
          executedAutomatically: true,
          observation: combinedOut.slice(0, 700),
          durationMs: execOut.durationMs,
          status: 'completed',
        });
      } else {
        proposedMutatingCommand = item.toolInput;
        pausedForApproval = true;
        steps.push({
          stepNumber: idx + 1,
          totalSteps: plannedSequence.length,
          timestamp: new Date().toISOString(),
          thought: item.thought,
          tool: 'propose_mutating_command',
          toolInput: item.toolInput,
          riskTier: evaluation.riskTier,
          requiresApproval: true,
          executedAutomatically: false,
          observation: `Paused by Zero-Trust Policy Gate (${evaluation.riskTier.toUpperCase()}): Operator approval required before executing "${item.toolInput}".`,
          durationMs: Date.now() - stepStarted,
          status: 'paused-for-approval',
        });
        break;
      }
    }

    // Final synthesis across all observations
    const obsSummary = steps
      .map(
        (s) =>
          `Step ${s.stepNumber} [${s.tool}: ${s.toolInput}]\nObservation:\n${s.observation}`
      )
      .join('\n\n');

    let finalReport = '';
    let modelUsed = 'local-react-engine';
    let connectionName = 'MoneyDeck Autonomous Engine';

    const autoConn =
      state.connections.find((c) => c.id === agent?.preferredConnectionId && c.enabled) ??
      state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
      state.connections.find((c) => c.enabled) ??
      state.connections[0];
    const autoModel =
      agent?.preferredModel || autoConn?.defaultModel || autoConn?.models[0] || GEMINI_MODEL;

    try {
      if (!autoConn) throw new Error('No AI connection configured');
      const aiRes = await invokeAiWithFailover({
        primaryConnection: autoConn,
        primaryModel: autoModel,
        allConnections: state.connections,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        reasoningPreset: state.settings.ai.reasoningPreset,
        systemInstruction: `${agent?.systemPrompt || 'You are an autonomous Windows SysOps agent.'}\nSynthesize a clear operational report from the executed tool-use steps and observations.`,
        userContent: `Goal: ${goal}\n\nExecuted Tool Steps:\n${obsSummary}`,
      });
      finalReport = aiRes.reply.answer;
      modelUsed = aiRes.modelUsed;
      connectionName = aiRes.connectionUsed.name;
      if (!proposedMutatingCommand && aiRes.reply.proposedCommand) {
        proposedMutatingCommand = aiRes.reply.proposedCommand;
      }
    } catch {
      finalReport = [
        `### Autonomous Diagnostic Report — ${agent?.name || 'Agent'}`,
        `**Goal:** ${goal}`,
        '',
        ...steps.map(
          (s) =>
            `- **Step ${s.stepNumber} (${s.tool})**: \`${s.toolInput}\`\n  ${s.observation
              .split('\n')
              .slice(0, 4)
              .join(' · ')}`
        ),
        '',
        pausedForApproval
          ? `**Action Required:** Review and approve the proposed command \`${proposedMutatingCommand}\` to complete remediation.`
          : '**Status:** All read-only diagnostic probes completed cleanly.',
      ].join('\n');
    }

    const totalDurationMs = Date.now() - loopStartedAt;
    appendAudit({
      id: `auto-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: agent?.name || 'Autonomous Agent',
      command: `[Autonomous Loop ${steps.length} steps] ${goal.slice(0, 68)}`,
      riskTier: pausedForApproval ? 'elevated' : 'read-only',
      decision: 'agent-query',
      exitCode: 0,
      durationMs: totalDurationMs,
      matchedAppName: 'Autonomous Agent Hub',
      summary: `Executed ${steps.length} autonomous tool-use step(s) for goal "${goal.slice(0, 60)}".`,
    });

    state.traces = appendAgentTrace(state.traces, {
      id: `tr-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      kind: 'pipeline',
      agentName: agent?.name || 'Autonomous Agent',
      connectionName,
      modelUsed,
      promptPreview: `[Autonomous Loop] ${goal.slice(0, 90)}`,
      ragHits: steps.filter((s) => s.tool === 'search_workspace_rag').length,
      failoverTriggered: false,
      latencyMs: totalDurationMs,
      estTokens: Math.max(120, Math.round(finalReport.length / 4)),
      proposedCommand: proposedMutatingCommand,
      status: 'ok',
    });
    saveState(state);

    res.json({
      goal,
      agentId: agent?.id || 'agent-architect',
      agentName: agent?.name || 'Code Architect',
      modelUsed,
      connectionName,
      planningEngine,
      steps,
      finalReport,
      proposedMutatingCommand,
      pausedForApproval,
      totalDurationMs,
    });
  });

  // [5] Agent Hub: MCP Probe, Tool Call & SSE Multi-Agent Pipeline Streaming
  app.post('/api/mcp/:id/probe', requireAuth, async (req, res) => {
    const srv = state.mcpServers.find((s) => s.id === req.params.id);
    if (!srv) {
      res.status(404).json({ error: 'MCP server not found.' });
      return;
    }
    const probe = await probeMcpServer(srv);
    srv.lastProbeAt = new Date().toISOString();
    srv.lastProbeOk = probe.ok;
    srv.lastProbeMessage = probe.message;
    srv.discoveredTools = probe.tools;
    saveState(state);
    res.json({ server: srv, ok: probe.ok, message: probe.message });
  });

  app.post('/api/mcp/:id/call', requireAuth, async (req, res) => {
    const srv = state.mcpServers.find((s) => s.id === req.params.id);
    if (!srv) {
      res.status(404).json({ error: 'MCP server not found.' });
      return;
    }
    const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName.trim() : '';
    const args =
      req.body?.arguments && typeof req.body.arguments === 'object' && !Array.isArray(req.body.arguments)
        ? (req.body.arguments as Record<string, unknown>)
        : {};
    const result = await invokeMcpTool(srv, toolName, args);
    appendAudit({
      id: `mcp-call-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'MCP Tool Runner',
      command: `[MCP ${srv.name}] tools/call ${toolName}`,
      riskTier: 'elevated',
      decision: result.ok ? 'executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: result.durationMs,
      matchedAppName: 'MCP Registry',
      summary: result.output.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/pipelines/:id/stream', requireAuth, async (req, res) => {
    const pipeline = state.pipelines.find((p) => p.id === req.params.id);
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    if (!pipeline) {
      res.status(404).json({ error: 'Pipeline not found.' });
      return;
    }
    if (!goal || goal.length > 2000) {
      res.status(400).json({ error: 'Pipeline goal must be 1–2000 characters.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const stages: AgentPipelineRunStage[] = [];
    let handoff = `Operator Goal:\n${goal}`;
    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    try {
      for (let i = 0; i < pipeline.steps.length; i++) {
        if (closed) break;
        const step = pipeline.steps[i];
        const agent = state.agents.find((a) => a.id === step.agentId) ?? state.agents[0];
        res.write(
          `event: stage-start\ndata: ${JSON.stringify({
            stepIndex: i,
            totalSteps: pipeline.steps.length,
            agentName: agent.name,
          })}\n\n`
        );

        const preferred =
          state.connections.find((c) => c.id === agent.preferredConnectionId && c.enabled) ??
          state.connections.find((c) => c.enabled) ??
          state.connections[0];

        const authAi = resolveAuthorizedAiCall(preferred, `${handoff}\n\nStage Directive:\n${step.instruction}`);
        if (!authAi.ok) {
          res.write(`event: error\ndata: ${JSON.stringify({ error: authAi.error })}\n\n`);
          res.end();
          return;
        }
        const model =
          authAi.primaryConnection.id === preferred.id
            ? agent.preferredModel || preferred.defaultModel || preferred.models[0] || GEMINI_MODEL
            : authAi.primaryConnection.defaultModel || authAi.primaryConnection.models[0] || GEMINI_MODEL;

        const out = await invokeAiWithFailover({
          primaryConnection: authAi.primaryConnection,
          primaryModel: model,
          allConnections: authAi.allowedPool,
          failoverConnectionIds: state.settings.ai.failoverConnectionIds,
          systemInstruction: agent.systemPrompt,
          userContent: authAi.scrubbedText,
          reasoningPreset: state.settings.ai.reasoningPreset,
        });

        const stage: AgentPipelineRunStage = {
          stepId: step.id,
          agentId: agent.id,
          agentName: agent.name,
          modelUsed: out.modelUsed,
          connectionName: out.connectionUsed.name,
          latencyMs: out.latencyMs,
          answer: out.reply.answer,
          proposedCommand: out.reply.proposedCommand || null,
          riskHint: (out.reply.riskHint as RiskTier) || null,
        };
        stages.push(stage);
        handoff = `${handoff}\n\n[Stage ${i + 1} — ${agent.name}]:\n${stage.answer}`;
        state.traces = appendAgentTrace(state.traces, {
          id: `tr-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date().toISOString(),
          kind: 'pipeline',
          agentName: agent.name,
          connectionName: out.connectionUsed.name,
          modelUsed: out.modelUsed,
          promptPreview: `[${pipeline.name}] ${goal.slice(0, 80)}`,
          ragHits: 0,
          failoverTriggered: out.failoverTriggered,
          latencyMs: out.latencyMs,
          estTokens: out.estTokens,
          proposedCommand: stage.proposedCommand,
          status: 'ok',
        });
        res.write(`event: stage-done\ndata: ${JSON.stringify(stage)}\n\n`);
      }
      saveState(state);
      res.write(`event: done\ndata: ${JSON.stringify({ stages })}\n\n`);
      res.end();
    } catch (err) {
      res.write(
        `event: error\ndata: ${JSON.stringify({ error: err instanceof Error ? err.message : 'Pipeline failed.' })}\n\n`
      );
      res.end();
    }
  });

  // [6] & [7] Process Kill, Docker Stats, Compose & SSE Docker Logs
  app.post('/api/ops/process/kill', requireAuth, async (req, res) => {
    const pid = Number(req.body?.pid);
    const approved = req.body?.approved === true;
    if (!approved) {
      res.status(400).json({ error: 'Explicit operator approval is required to terminate a host process.' });
      return;
    }
    const result = await killHostProcessByPid(pid);
    appendAudit({
      id: `proc-kill-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `[End Process] PID ${pid}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Process Manager',
      summary: result.message,
    });
    void refreshTelemetryTierNow('resources');
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/ops/docker/stats', requireAuth, async (req, res) => {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const result = await getCachedOrFreshDockerStats(forceFresh);
    res.json(result);
  });

  app.post('/api/ops/docker/compose', requireAuth, async (req, res) => {
    const action = req.body?.action as 'up' | 'down' | 'restart';
    if (!['up', 'down', 'restart'].includes(action)) {
      res.status(400).json({ error: 'Unsupported docker compose action.' });
      return;
    }
    const result = await runDockerComposeAction(WORKSPACE_ROOT, action);
    appendAudit({
      id: `compose-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Local Operator',
      command: `docker compose ${action}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Docker CLI',
      summary: result.output.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/ops/docker/logs/stream', requireAuth, (req, res) => {
    const container = typeof req.query.container === 'string' ? req.query.container : '';
    const tail = Number(req.query.tail ?? 60);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const handle = spawnDockerLogsStream(
      container,
      tail,
      (line) => {
        res.write(`event: log\ndata: ${JSON.stringify({ line })}\n\n`);
      },
      () => {
        res.write(`event: done\ndata: {}\n\n`);
        res.end();
      }
    );
    if ('error' in handle) {
      res.write(`event: log\ndata: ${JSON.stringify({ line: handle.error })}\n\n`);
      res.end();
      return;
    }
    req.on('close', () => handle.stop());
  });

  // [8] WSL .wslconfig Tuner
  app.get('/api/virt/wsl/config', requireAuth, (_req, res) => {
    res.json(readWslConfig(WORKSPACE_ROOT));
  });

  app.put('/api/virt/wsl/config', requireAuth, (req, res) => {
    const memory = typeof req.body?.memory === 'string' ? req.body.memory : '8GB';
    const processors = Number(req.body?.processors ?? 4);
    const swap = typeof req.body?.swap === 'string' ? req.body.swap : '2GB';
    const localhostForwarding = req.body?.localhostForwarding !== false;
    const result = writeWslConfig(WORKSPACE_ROOT, { memory, processors, swap, localhostForwarding });
    appendAudit({
      id: `wslcfg-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Virtualization Control',
      command: `[WSL Config] memory=${memory} processors=${processors} swap=${swap}`,
      riskTier: 'standard',
      decision: result.ok ? 'executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'WSL2 Subsystem',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // [9] Android ADB Extended Actions & SSE Logcat
  app.get('/api/adb/logcat/stream', requireAuth, (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial : '';
    const level = req.query.level === 'E' ? 'E' : req.query.level === 'W' ? 'W' : 'ALL';
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const handle = spawnAdbLogcatStream(
      serial,
      level,
      (entry) => {
        res.write(`event: entry\ndata: ${JSON.stringify(entry)}\n\n`);
      },
      () => {
        res.write(`event: done\ndata: {}\n\n`);
        res.end();
      }
    );
    if ('error' in handle) {
      res.write(`event: done\ndata: ${JSON.stringify({ error: handle.error })}\n\n`);
      res.end();
      return;
    }
    req.on('close', () => handle.stop());
  });

  app.post('/api/adb/package/action', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial : '';
    const packageName = typeof req.body?.packageName === 'string' ? req.body.packageName : '';
    const action = req.body?.action as 'force-stop' | 'clear-cache' | 'uninstall' | 'pull-apk';
    if (!['force-stop', 'clear-cache', 'uninstall', 'pull-apk'].includes(action)) {
      res.status(400).json({ error: 'Unsupported package action.' });
      return;
    }
    if (action === 'uninstall' && req.body?.approved !== true) {
      res.status(400).json({ error: 'Explicit approval required to uninstall an Android package.' });
      return;
    }
    const result = await runAdbPackageAction({ serial, packageName, action, workspaceRoot: WORKSPACE_ROOT });
    appendAudit({
      id: `adb-pkg-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Android ADB',
      command: `[ADB ${action}] ${packageName} (${serial})`,
      riskTier: action === 'uninstall' ? 'destructive' : 'standard',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Android ADB & Fastboot',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/adb/screenshot', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial : '';
    const result = await captureAdbScreenshot(serial);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/adb/scrcpy', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial : '';
    const result = await launchAdbScrcpy(serial);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/adb/apk/install', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial : '';
    const relativeApkPath = typeof req.body?.relativeApkPath === 'string' ? req.body.relativeApkPath : '';
    try {
      const result = await installAdbApkFromWorkspace(serial, WORKSPACE_ROOT, relativeApkPath);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'APK install failed.' });
    }
  });

  app.get('/api/adb/files', requireAuth, async (req, res) => {
    const serial = typeof req.query.serial === 'string' ? req.query.serial : '';
    const devicePath = typeof req.query.path === 'string' ? req.query.path : '/sdcard';
    const result = await listAdbDeviceFiles(serial, devicePath);
    res.json(result);
  });

  app.post('/api/adb/files/transfer', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial : '';
    const direction = req.body?.direction === 'push' ? 'push' : 'pull';
    const localRelPath = typeof req.body?.localRelPath === 'string' ? req.body.localRelPath : '';
    const devicePath = typeof req.body?.devicePath === 'string' ? req.body.devicePath : '';
    try {
      const result = await transferAdbFile({
        serial,
        direction,
        localRelPath,
        devicePath,
        workspaceRoot: WORKSPACE_ROOT,
      });
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ADB file transfer failed.' });
    }
  });

  app.post('/api/adb/reboot', requireAuth, async (req, res) => {
    const serial = typeof req.body?.serial === 'string' ? req.body.serial : '';
    const mode =
      req.body?.mode === 'recovery'
        ? 'recovery'
        : req.body?.mode === 'bootloader'
          ? 'bootloader'
          : 'system';
    const result = await rebootAdbDevice(serial, mode);
    res.status(result.ok ? 200 : 400).json(result);
  });

  // [10] Wi-Fi & LAN Radar: MAC Nicknames, Wake-on-LAN, Ping
  app.put('/api/network-radar/devices', requireAuth, (req, res) => {
    const rawMac = typeof req.body?.macAddress === 'string' ? req.body.macAddress : '';
    const normMac = normalizeMacAddress(rawMac);
    if (!normMac) {
      res.status(400).json({ error: 'Invalid MAC address format.' });
      return;
    }
    const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname.trim().slice(0, 60) : '';
    const trusted = req.body?.trusted === true;
    const now = new Date().toISOString();
    const existing = state.knownLanDevices.find((d) => d.macAddress === normMac);
    if (existing) {
      existing.nickname = nickname || existing.nickname;
      existing.trusted = trusted;
      existing.lastSeenAt = now;
    } else {
      state.knownLanDevices.unshift({
        macAddress: normMac,
        nickname: nickname || normMac,
        trusted,
        firstSeenAt: now,
        lastSeenAt: now,
      });
    }
    saveState(state);
    res.json({ knownDevices: state.knownLanDevices });
  });

  app.post('/api/network-radar/wol', requireAuth, async (req, res) => {
    const mac = typeof req.body?.macAddress === 'string' ? req.body.macAddress : '';
    const result = await sendWakeOnLanPacket(mac);
    appendAudit({
      id: `wol-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Network Radar',
      command: `[Wake-on-LAN] ${mac}`,
      riskTier: 'standard',
      decision: result.ok ? 'executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Network & Firewall',
      summary: result.message,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/network-radar/ping', requireAuth, async (req, res) => {
    const ipAddress = typeof req.body?.ipAddress === 'string' ? req.body.ipAddress : '';
    try {
      const result = await pingLanHost(ipAddress);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ping failed.' });
    }
  });

  // [12] Policy Dry-Run Evaluator & Monthly Audit Archives
  app.post('/api/policies/dry-run', requireAuth, (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    if (!command) {
      res.status(400).json({ error: 'Command text is required for dry-run evaluation.' });
      return;
    }
    const evaluation = evaluateCommandPolicy(command, state.executionMode, state.apps, {
      customDenylist: state.settings.customDenylist,
      customAllowlist: state.settings.customAllowlist,
    });
    const exfiltration = scanCommandForExfiltration(command);
    res.json({ evaluation, exfiltration });
  });

  app.get('/api/audit/archives', requireAuth, (_req, res) => {
    res.json({ archives: listMonthlyAuditArchives(LOGS_DIR) });
  });

  app.get('/api/audit/archives/:month', requireAuth, (req, res) => {
    const result = readMonthlyAuditArchive(LOGS_DIR, String(req.params.month || ''));
    if (!result.ok) {
      res.status(404).json({ error: result.error || 'Archive not found.' });
      return;
    }
    res.json({ month: req.params.month, entries: result.entries });
  });

  app.get('/api/audit/archives/:month/download', requireAuth, (req, res) => {
    const month = String(req.params.month || '');
    const result = readMonthlyAuditArchive(LOGS_DIR, month);
    if (!result.ok) {
      res.status(404).json({ error: result.error || 'Archive not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="moneydeck-audit-${month}.jsonl"`);
    res.send(result.rawText);
  });

  // [13] Local Stack Readiness Checklist & Redacted Logs Bundle
  app.get('/api/system/readiness', requireAuth, (_req, res) => {
    const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
    let workspaceWritable = false;
    try {
      fs.accessSync(WORKSPACE_ROOT, fs.constants.W_OK);
      workspaceWritable = true;
    } catch {
      workspaceWritable = false;
    }
    const envFilePresent = fs.existsSync(path.join(process.cwd(), '.env'));
    const auditChain = verifyAuditLedgerChain(state.auditLog);
    const checks: StackReadinessCheck[] = [
      {
        id: 'node-lts',
        label: 'Node.js Runtime (>= 20 LTS)',
        ok: nodeMajor >= 20,
        detail: `Detected Node ${process.version} (${process.platform}/${process.arch})`,
      },
      {
        id: 'workspace-rw',
        label: 'Active Workspace Writable',
        ok: workspaceWritable,
        detail: workspaceWritable ? `Writable: ${WORKSPACE_ROOT}` : `Not writable or missing: ${WORKSPACE_ROOT}`,
      },
      {
        id: 'env-config',
        label: 'Local .env Configuration',
        ok: envFilePresent || Boolean(process.env.GEMINI_API_KEY),
        detail: envFilePresent ? '.env detected in app root' : 'Using defaults / runtime environment variables',
      },
      {
        id: 'audit-chain',
        label: 'SHA-256 Audit Chain Integrity',
        ok: auditChain.valid,
        detail: auditChain.message,
      },
      {
        id: 'powershell-flag',
        label: 'Local PowerShell Execution Flag',
        ok: process.platform === 'win32' ? ALLOW_LOCAL_POWERSHELL : true,
        detail:
          process.platform === 'win32'
            ? ALLOW_LOCAL_POWERSHELL
              ? 'ALLOW_LOCAL_POWERSHELL=true (native host active)'
              : 'ALLOW_LOCAL_POWERSHELL is false — enable in .env for native Windows PowerShell'
            : 'Preview sandbox mode (native Windows PowerShell activates on Windows PC)',
      },
      {
        id: 'cookie-policy',
        label: 'Vault Session Storage Policy',
        ok: true,
        detail: state.security.allowCookieSession
          ? 'Optional HttpOnly session cookie enabled (with CSRF Origin guard)'
          : 'Strict RAM-only Bearer token (default Zero-Trust)',
      },
    ];
    res.json({ checks, checkedAt: new Date().toISOString() });
  });

  app.get('/api/system/logs/bundle', requireAuth, (_req, res) => {
    const parts: string[] = [
      `=== MoneyDeck Redacted Diagnostic Bundle (${new Date().toISOString()}) ===`,
      `Host: ${os.platform()}/${os.arch()} · Node ${process.version}`,
      `Execution Mode: ${state.executionMode} · Active Workspaces: ${state.workspaces.length}`,
      '',
    ];
    const logCandidates = ['stdout.log', 'stderr.log'];
    for (const file of logCandidates) {
      const full = path.join(LOGS_DIR, file);
      if (fs.existsSync(full)) {
        try {
          const raw = fs.readFileSync(full, 'utf8').slice(-40_000);
          parts.push(`--- logs/${file} (redacted) ---`, redactLogTextForSupport(raw), '');
        } catch {
          parts.push(`--- logs/${file} --- (unreadable)`, '');
        }
      } else {
        parts.push(`--- logs/${file} --- (not present yet on this host)`, '');
      }
    }
    const recentAudit = state.auditLog
      .slice(0, 40)
      .map((e) => `${e.timestamp} [${e.decision}] ${e.actor}: ${e.command} (${e.summary})`)
      .join('\n');
    parts.push('--- Recent Audit Summary (redacted) ---', redactLogTextForSupport(recentAudit));

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="moneydeck-redacted-logs.txt"');
    res.send(parts.join('\n'));
  });

  // Windows System Suite (Updates/Drivers, Tweaker, Registry Backup/Maintenance, Gaming Optimizer) & PC/RDP Hardening
  app.get('/api/win-suite/env', requireAuth, async (_req, res) => {
    const env = await probeWindowsSuiteEnvironment();
    res.json({ env });
  });

  app.get('/api/win-suite/updates', requireAuth, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const result = await scanDriversAndSoftwareUpdates(query);
    res.json(result);
  });

  app.post('/api/win-suite/updates/upgrade', requireAuth, async (req, res) => {
    const packageId = typeof req.body?.packageId === 'string' ? req.body.packageId.trim() : '';
    const rawSource = req.body?.source;
    const source: 'winget' | 'choco' | 'scoop' =
      rawSource === 'choco' || rawSource === 'scoop' ? rawSource : 'winget';
    const result = await runWingetUpgradePackage(packageId, ALLOW_LOCAL_POWERSHELL, source);
    appendAudit({
      id: `wg-upd-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Software & Driver Center',
      command:
        source === 'choco'
          ? `choco upgrade ${packageId} -y`
          : source === 'scoop'
            ? `scoop update ${packageId}`
            : `winget upgrade --id ${packageId}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Windows Package & Driver Center',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok || !result.executedOnHost ? 200 : 400).json(result);
  });

  app.post('/api/win-suite/drivers/backup', requireAuth, async (_req, res) => {
    try {
      const result = await backupInstalledWindowsDrivers({
        logsDir: LOGS_DIR,
        allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
      });
      appendAudit({
        id: `drv-bak-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Software & Driver Center',
        command: `pnputil /export-driver * "${result.backupDir}"`,
        riskTier: 'elevated',
        decision: result.ok ? 'approved-and-executed' : 'blocked',
        exitCode: result.ok ? 0 : 1,
        durationMs: 1,
        matchedAppName: 'Windows Package & Driver Center',
        summary: result.message.slice(0, 140),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Driver backup failed.' });
    }
  });

  app.get('/api/win-suite/tweaks', requireAuth, async (_req, res) => {
    const env = await probeWindowsSuiteEnvironment();
    res.json({ env, tweaks: getCuratedWindowsTweaksCatalog() });
  });

  app.post('/api/win-suite/tweaks/apply', requireAuth, async (req, res) => {
    const tweakId = typeof req.body?.tweakId === 'string' ? req.body.tweakId : '';
    const action = req.body?.action === 'undo' ? 'undo' : 'apply';
    const createRestorePoint = req.body?.createRestorePoint === true;
    try {
      const result = await applyWindowsTweak({
        tweakId,
        action,
        logsDir: LOGS_DIR,
        allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
        createRestorePoint,
      });
      appendAudit({
        id: `tweak-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Windows Tweaker',
        command: `[Tweak ${action}] ${tweakId}`,
        riskTier: 'elevated',
        decision: result.ok ? 'approved-and-executed' : 'blocked',
        exitCode: result.ok ? 0 : 1,
        durationMs: 1,
        matchedAppName: 'Windows Registry & Tweaker',
        summary: result.message.slice(0, 140),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Tweak failed.' });
    }
  });

  app.get('/api/win-suite/registry/backups', requireAuth, (_req, res) => {
    res.json({ snapshots: listRegistryBackups(LOGS_DIR) });
  });

  app.post('/api/win-suite/registry/backups', requireAuth, async (req, res) => {
    const label = typeof req.body?.label === 'string' ? req.body.label : 'Manual Registry Snapshot';
    const hives = Array.isArray(req.body?.hives) ? (req.body.hives as string[]) : ['HKCU', 'HKLM'];
    const createRestorePoint = req.body?.createRestorePoint === true;
    const snapshot = await createRegistryBackupSnapshot({
      logsDir: LOGS_DIR,
      label,
      trigger: 'manual',
      hives,
      createRestorePoint,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
    });
    appendAudit({
      id: `regbak-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Registry Vault',
      command: `[Reg Backup] ${snapshot.hives.join(',')} (${snapshot.id})`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Windows Registry & Tweaker',
      summary: `Captured registry snapshot "${snapshot.label}"`,
    });
    res.status(201).json({ snapshot });
  });

  app.post('/api/win-suite/registry/restore', requireAuth, async (req, res) => {
    const snapshotId = typeof req.body?.snapshotId === 'string' ? req.body.snapshotId : '';
    const result = await restoreRegistryBackupSnapshot({
      logsDir: LOGS_DIR,
      snapshotId,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
    });
    appendAudit({
      id: `regres-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Registry Vault',
      command: `[Reg Restore] ${snapshotId}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Windows Registry & Tweaker',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/win-suite/registry/backups/:id/restore', requireAuth, async (req, res) => {
    const snapshotId = typeof req.params.id === 'string' ? req.params.id : '';
    const result = await restoreRegistryBackupSnapshot({
      logsDir: LOGS_DIR,
      snapshotId,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
    });
    appendAudit({
      id: `regres-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Registry Vault',
      command: `[Reg Restore] ${snapshotId}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Windows Registry & Tweaker',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/win-suite/registry/backups/:id/download', requireAuth, (req, res) => {
    const snapshotId = typeof req.params.id === 'string' ? req.params.id : '';
    const fileRes = readRegistryBackupRollbackScript(LOGS_DIR, snapshotId);
    if (!fileRes.ok) {
      res.status(404).json({ error: fileRes.error || 'Registry rollback script not found.' });
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileRes.filename}"`);
    res.send(fileRes.content);
  });

  app.get('/api/win-suite/registry/audit', requireAuth, async (_req, res) => {
    const result = await scanRegistryAndCacheHygiene();
    res.json(result);
  });

  app.post('/api/win-suite/registry/clean', requireAuth, async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title : 'Registry Item';
    const cleanScript = typeof req.body?.cleanScript === 'string' ? req.body.cleanScript : '';
    const createRestorePoint = req.body?.createRestorePoint === true;
    const result = await cleanRegistryAuditItem({
      logsDir: LOGS_DIR,
      title,
      cleanScript,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
      createRestorePoint,
    });
    appendAudit({
      id: `regcln-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Registry Maintenance',
      command: `[Safe Clean] ${title}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Windows Registry & Tweaker',
      summary: result.message.slice(0, 140),
    });
    res.json(result);
  });

  app.get('/api/win-suite/gaming', requireAuth, async (_req, res) => {
    const overview = await getGamingOptimizerOverview();
    res.json(overview);
  });

  app.post('/api/win-suite/gaming/apply', requireAuth, async (req, res) => {
    const mode = req.body?.mode as 'fps' | 'visuals' | 'default' | undefined;
    const settingId = typeof req.body?.settingId === 'string' ? req.body.settingId : undefined;
    const targetMode = req.body?.targetMode as 'fps' | 'visuals' | 'default' | undefined;
    const createRestorePoint = req.body?.createRestorePoint === true;
    try {
      const result = await applyGamingPresetOrSetting({
        mode,
        settingId,
        targetMode,
        logsDir: LOGS_DIR,
        allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
        createRestorePoint,
      });
      appendAudit({
        id: `game-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: 'Gaming Optimizer',
        command: `[Gaming ${targetMode || mode || 'fps'}] ${settingId || 'Full Profile'}`,
        riskTier: 'elevated',
        decision: result.ok ? 'approved-and-executed' : 'blocked',
        exitCode: result.ok ? 0 : 1,
        durationMs: 1,
        matchedAppName: 'Gaming & GPU Optimizer',
        summary: result.message.slice(0, 140),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gaming apply failed.' });
    }
  });

  app.get('/api/win-suite/gaming/nip', requireAuth, (req, res) => {
    const mode = req.query.mode === 'visuals' ? 'visuals' : req.query.mode === 'default' ? 'default' : 'fps';
    const xml = buildNvidiaProfileInspectorXml(mode);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="moneydeck-${mode}.nip"`);
    res.send(xml);
  });

  app.get('/api/security/hardening', requireAuth, async (_req, res) => {
    const posture = await inspectPcHardeningPosture();
    res.json(posture);
  });

  app.post('/api/security/hardening', requireAuth, async (req, res) => {
    const port = Number(req.body?.port ?? 3389);
    const result = await applyPcHardeningChanges({
      logsDir: LOGS_DIR,
      allowLocalPowerShell: ALLOW_LOCAL_POWERSHELL,
      rdpEnabled: Boolean(req.body?.rdpEnabled),
      nlaRequired: req.body?.nlaRequired !== false,
      port: Number.isInteger(port) ? port : 3389,
      syncFirewall: req.body?.syncFirewall !== false,
      disableSmbv1: Boolean(req.body?.disableSmbv1),
      disableLlmnr: Boolean(req.body?.disableLlmnr),
      enableDefenderRealtime: req.body?.enableDefenderRealtime !== false,
      enableAsrRuleIds: Array.isArray(req.body?.enableAsrRuleIds)
        ? (req.body.enableAsrRuleIds as string[])
        : [],
      createRestorePoint: req.body?.createRestorePoint === true,
    });
    appendAudit({
      id: `harden-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'PC & RDP Hardening',
      command: `[Hardening] RDP=${Boolean(req.body?.rdpEnabled)} NLA=${req.body?.nlaRequired !== false} Port=${port}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Network & Firewall',
      summary: result.message.slice(0, 140),
    });
    res.json(result);
  });

  app.post('/api/security/rdp/logoff', requireAuth, async (req, res) => {
    const sessionId = Number(req.body?.sessionId);
    const result = await disconnectRdpSession(sessionId, ALLOW_LOCAL_POWERSHELL);
    appendAudit({
      id: `rdp-off-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'RDP Session Manager',
      command: `logoff ${sessionId}`,
      riskTier: 'elevated',
      decision: result.ok ? 'approved-and-executed' : 'blocked',
      exitCode: result.ok ? 0 : 1,
      durationMs: 1,
      matchedAppName: 'Network & Firewall',
      summary: result.message.slice(0, 140),
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Audit log
  app.get('/api/audit', requireAuth, (_req, res) => {
    res.json({ entries: state.auditLog });
  });

  app.get('/api/audit/export', requireAuth, (req, res) => {
    const format = req.query.format === 'json' ? 'json' : 'csv';
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="moneydeck-audit-log.json"');
      res.send(JSON.stringify(state.auditLog, null, 2));
      return;
    }
    const csv = serializeAuditLogToCsv(state.auditLog);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="moneydeck-audit-log.csv"');
    res.send(csv);
  });

  app.delete('/api/audit', requireAuth, (_req, res) => {
    state.auditLog = [];
    saveState(state);
    res.json({ ok: true });
  });

  // Clean local PC + IIS install ZIP download (excludes secrets, state, and build artifacts)
  app.get('/api/export/install-bundle', requireAuth, (_req, res) => {
    try {
      const zipBuffer = buildCleanInstallZip(process.cwd());
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="moneydeck-local-iis-install.zip"'
      );
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch {
      res.status(500).json({ error: 'Failed to generate clean install archive.' });
    }
  });

  // Unified Advanced AI Audit across all 17 MoneyDeck panels
  app.post('/api/ai/panel-audit', requireAuth, async (req, res) => {
    const sectionId =
      typeof req.body?.sectionId === 'string' && req.body.sectionId.trim()
        ? req.body.sectionId.trim().slice(0, 48)
        : 'mesh-hud';
    const sectionLabel =
      typeof req.body?.sectionLabel === 'string' && req.body.sectionLabel.trim()
        ? req.body.sectionLabel.trim().slice(0, 80)
        : sectionId;
    const rawLens = typeof req.body?.lens === 'string' ? req.body.lens.trim() : 'security';
    const lens: PanelAiAuditLens = (
      ['security', 'performance', 'remediation', 'compliance'].includes(rawLens)
        ? rawLens
        : 'security'
    ) as PanelAiAuditLens;
    const rawDepth = typeof req.body?.reasoningPreset === 'string' ? req.body.reasoningPreset.trim() : '';
    const stateDepth = state.settings?.ai?.reasoningPreset;
    const reasoningPreset: ReasoningPreset = (
      ['fast', 'balanced', 'deep', 'max'].includes(rawDepth)
        ? rawDepth
        : ['fast', 'balanced', 'deep', 'max'].includes(stateDepth)
          ? stateDepth
          : 'balanced'
    ) as ReasoningPreset;
    const focusPrompt =
      typeof req.body?.focusPrompt === 'string' ? req.body.focusPrompt.trim().slice(0, 1200) : '';
    const requestedConnectionId =
      typeof req.body?.connectionId === 'string' ? req.body.connectionId.trim() : '';
    const requestedModel =
      typeof req.body?.model === 'string' ? req.body.model.trim().slice(0, 120) : '';

    const connection =
      state.connections.find((c) => c.id === requestedConnectionId && c.enabled) ??
      state.connections.find((c) => c.id === 'conn-gemini' && c.enabled) ??
      state.connections.find((c) => c.enabled) ??
      state.connections[0];

    if (!connection) {
      res.status(503).json({
        error: 'No enabled AI connection available. Enable a provider under AI Model Studio or Host Settings.',
      });
      return;
    }

    const targetModel =
      requestedModel || connection.defaultModel || connection.models[0] || GEMINI_MODEL;

    // Collect live, real telemetry grounded specifically to the active panel
    const contextParts: string[] = [];
    const contextSources: string[] = [];
    const pushSection = (src: string, lines: string[]) => {
      contextSources.push(src);
      contextParts.push(`[${src}]\n${lines.join('\n')}`);
    };

    try {
      const resSnap = await getCachedOrFreshResourceSnapshot().catch(() => null);
      if (resSnap) {
        pushSection('Host Telemetry', [
          `Host: ${resSnap.hostname} (${resSnap.platform}/${resSnap.arch}) Uptime=${Math.round(resSnap.uptimeSeconds / 60)}m`,
          `CPU=${resSnap.cpu.totalPct}% (${resSnap.cpu.model}, ${resSnap.cpu.cores.length} cores) RAM=${resSnap.memory.usedPct}% (${resSnap.memory.usedGb}/${resSnap.memory.totalGb} GB)`,
          `GPU=${resSnap.gpu.available ? `${resSnap.gpu.name} util=${resSnap.gpu.utilizationPct}% temp=${resSnap.gpu.temperatureC}C` : 'No nvidia-smi telemetry'}`,
          `Disks: ${resSnap.disks.map((d) => `${d.mount} ${d.usedPct}% (${d.freeGb}GB free)`).join(', ') || 'None'}`,
          `Top Procs: ${resSnap.topProcesses.slice(0, 5).map((p) => `${p.name}:${p.cpuPct}%/${p.memoryMb}MB`).join(', ')}`,
        ]);
      }

      if (sectionId === 'workbench' || sectionId === 'mesh-hud' || sectionId === 'security' || sectionId === 'policies') {
        const hardening = await inspectPcHardeningPosture().catch(() => null);
        const auditChain = verifyAuditLedgerChain(state.auditLog);
        pushSection('Zero-Trust & Guardrails', [
          `ExecutionMode=${state.executionMode}, 2FA=${Boolean(state.totpSecret)}, AirGappedAI=${state.security.airGappedAiOnly}, DLP=${state.security.outboundDlpRedaction}`,
          `AuditChain=${auditChain.valid ? 'VALID' : 'BROKEN'} (${state.auditLog.length} events, latest blocked=${state.auditLog.filter((e) => e.decision === 'blocked').length})`,
          hardening
            ? `HardeningScore=${hardening.hardeningScore}/100 RDP=${hardening.rdpEnabled} NLA=${hardening.rdpNlaRequired} SMBv1=${hardening.smbv1Enabled} Defender=${hardening.defenderRealtime}`
            : 'HardeningProbe=unavailable',
          `RecentAudit: ${state.auditLog.slice(0, 6).map((a) => `${a.decision}:${a.command}`).join(' | ')}`,
        ]);
      }

      if (sectionId === 'workspace') {
        const activeWs = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
        const fimResult = verifyFimBaseline(WORKSPACE_ROOT, state.fimBaseline, state.fimCapturedAt);
        const modCount = fimResult.anomalies.filter((a) => a.status === 'modified').length;
        const delCount = fimResult.anomalies.filter((a) => a.status === 'deleted').length;
        const addCount = fimResult.anomalies.filter((a) => a.status === 'added').length;
        pushSection('Workspace & Integrity', [
          `ActiveWorkspace=${activeWs?.name ?? 'Primary'} (${WORKSPACE_ROOT})`,
          `FIM Baseline=${fimResult.hasBaseline} Tracked=${fimResult.trackedFilesCount} Modified=${modCount}, Deleted=${delCount}, Added=${addCount}`,
          `RAG Folders=${state.ragFolders.join(', ') || 'Workspace Root'} (${ragChunksCache.length} chunks indexed)`,
        ]);
      }

      if (sectionId === 'scripts') {
        pushSection('Macros & Watchdogs', [
          `SavedMacros=${state.scripts.length}, ScheduledJobs=${state.jobs.length} (enabled=${state.jobs.filter((j) => j.enabled).length})`,
          ...state.jobs.slice(0, 8).map(
            (j) =>
              `- Job "${j.name}" cron="${j.cronExpression || `every ${j.intervalMinutes}m`}" enabled=${j.enabled} lastExit=${j.lastExitCode ?? 'never'} lastRun=${j.lastRunAt ?? 'never'}`
          ),
        ]);
      }

      if (sectionId === 'ai-studio' || sectionId === 'agents') {
        pushSection('AI Providers & Agents', [
          `Connections (${state.connections.length}): ${state.connections.map((c) => `${c.name}[${c.provider},enabled=${c.enabled},default=${c.defaultModel}]`).join(', ')}`,
          `FailoverChain=${state.settings.ai.failoverConnectionIds.join(' -> ')} | TotalReqs=${aiUsage.totalRequests} AvgLatency=${aiUsage.totalRequests ? Math.round(aiUsage.totalLatencyMs / aiUsage.totalRequests) : 0}ms`,
          `Agents (${state.agents.length}): ${state.agents.map((a) => `${a.name}(${a.autonomy},active=${a.active})`).join(', ')}`,
          `MCP Servers (${state.mcpServers.length}): ${state.mcpServers.map((m) => `${m.name}[enabled=${m.enabled}]`).join(', ')}`,
          `RecentTraces=${state.traces.slice(0, 5).map((t) => `${t.agentName}:${t.modelUsed}:${t.status}(${t.latencyMs}ms)`).join(' | ')}`,
        ]);
      }

      if (sectionId === 'ops') {
        const [services, ports, docker, git] = await Promise.all([
          getCachedOrFreshServicesOverview().catch(() => null),
          getCachedOrFreshListeningPorts().catch(() => null),
          getCachedOrFreshDockerOverview().catch(() => null),
          getGitStatus(WORKSPACE_ROOT).catch(() => null),
        ]);
        pushSection('Ops Services, Ports & Docker', [
          `Services=${services?.services?.length ?? 0} | ListeningPorts=${ports?.ports?.slice(0, 12).map((p) => `${p.protocol}:${p.port}(${p.processName})`).join(', ') || 'none'}`,
          `Docker=${docker?.available ? `${docker.containers.length} containers` : 'unavailable'}`,
          `GitBranch=${git?.branch ?? 'unknown'} dirtyFiles=${git?.files?.length ?? 0}`,
        ]);
      }

      if (sectionId === 'virt') {
        const [wsl, vm] = await Promise.all([
          getCachedOrFreshWslOverview().catch(() => null),
          getCachedOrFreshVmOverview(WORKSPACE_ROOT).catch(() => null),
        ]);
        pushSection('WSL2 & Virtualization', [
          `WSL2 Available=${wsl?.available ?? false} Distros=${wsl?.distros.map((d) => `${d.name}:${d.state}(v${d.version})`).join(', ') || 'none'}`,
          `VMs=${vm?.vms?.map((v) => `${v.name}:${v.state}(${v.hypervisor})`).join(', ') || 'none'}`,
        ]);
      }

      if (sectionId === 'win-updates' || sectionId === 'win-tweaker') {
        const env = await probeWindowsSuiteEnvironment().catch(() => null);
        if (env) {
          pushSection('Windows Hardware & Package Managers', [
            `OS=${env.osEdition} Build=${env.osBuild} Platform=${env.platform}`,
            `WinGet=${env.wingetInstalled ? env.wingetVersion : 'No'} Choco=${env.chocoInstalled ? env.chocoVersion : 'No'} Scoop=${env.scoopInstalled ? 'Yes' : 'No'}`,
            `GPUs=${env.gpus?.map((g) => `${g.name} [v${g.driverVersion}, discrete=${g.isDiscrete}]`).join(' | ') || env.gpuName}`,
          ]);
        }
        const tweaks = getCuratedWindowsTweaksCatalog();
        pushSection('Tweaker & Backup Coverage', [
          `CuratedTweaks=${tweaks.length} across ${new Set(tweaks.map((t) => t.category)).size} categories`,
          `RegistrySnapshots=${listRegistryBackups(LOGS_DIR).length}`,
        ]);
      }

      if (sectionId === 'win-registry') {
        const snaps = listRegistryBackups(LOGS_DIR);
        const hygiene = await scanRegistryAndCacheHygiene().catch(() => null);
        pushSection('Registry Vault & Hygiene', [
          `StoredSnapshots=${snaps.length} latest=${snaps[0]?.label ?? 'none'} (${snaps[0]?.trigger ?? '-'})`,
          `HygieneCandidates=${hygiene?.findings.length ?? 0} reclaimBytes=${hygiene?.totalReclaimBytes ?? 0}`,
        ]);
      }

      if (sectionId === 'win-gaming') {
        const gaming = await getGamingOptimizerOverview().catch(() => null);
        const gamingBackups = listRegistryBackups(LOGS_DIR).filter((b) => b.trigger === 'auto-gaming');
        pushSection('Gaming & GPU Optimizer', [
          `PowerPlan=${gaming?.activePowerPlan ?? 'unknown'} ActivePreset=${gaming?.activePreset ?? 'custom'}`,
          `NVIDIA=${gaming?.nvidia.available ? `${gaming.nvidia.name} v${gaming.nvidia.driverVersion} temp=${gaming.nvidia.tempC}C util=${gaming.nvidia.utilizationPct}%` : 'not active'}`,
          `AMD=${gaming?.amd.available ? `${gaming.amd.adapterName} ulpsDisabled=${gaming.amd.ulpsDisabled}` : 'not detected'}`,
          `Settings: ${gaming?.settings.map((s) => `${s.id}=${s.currentValue}`).join(', ') || 'none'}`,
          `PreModeGamingBackups=${gamingBackups.length} (latest: ${gamingBackups[0]?.id ?? 'none'})`,
        ]);
      }

      if (sectionId === 'network-radar') {
        const radar = await getCachedOrFreshNetworkRadar().catch(() => null);
        const onlineServers = state.managedServers.filter((s) => toManagedServerSummary(s).online).length;
        pushSection('Wi-Fi, LAN & Server Fleet', [
          `Subnet=${radar?.subnetPrefix ?? 'unknown'} HostIP=${radar?.localIp ?? 'unknown'} WiFi=${radar?.wifiNetworks.length ?? 0} LAN=${radar?.lanDevices.length ?? 0} Sockets=${radar?.activeConnections.length ?? 0}`,
          `WiFiWarnings: ${radar?.wifiNetworks.filter((w) => w.securityWarning).map((w) => `${w.ssid}:${w.securityWarning}`).join('; ') || 'none'}`,
          `LANOpenPorts: ${radar?.lanDevices.slice(0, 8).map((d) => `${d.ipAddress}[${d.openPorts.join(',')}]`).join(' | ') || 'none'}`,
          `ManagedServers=${state.managedServers.length} (Online=${onlineServers})`,
          ...state.managedServers.slice(0, 6).map((s) => {
            const sum = toManagedServerSummary(s);
            return `- ${sum.name} (${sum.host}, ${sum.os}) online=${sum.online} cpu=${sum.telemetry?.cpuPct ?? '?'}% ram=${sum.telemetry?.ramPct ?? '?'}%`;
          }),
        ]);
      }

      if (sectionId === 'adb') {
        const adb = await getCachedOrFreshAdbOverview().catch(() => null);
        pushSection('Android ADB Bridge', [
          `ADBInstalled=${adb?.adbInstalled ?? false} Devices=${adb?.devices.length ?? 0}`,
          ...(adb?.devices ?? []).map(
            (d) => `- ${d.model} (${d.serial}) state=${d.state} android=${d.androidVersion} bat=${d.batteryPct}% transport=${d.transport}`
          ),
        ]);
      }

      if (sectionId === 'audit' || sectionId === 'resources') {
        pushSection('Host Runtime & Alert Posture', [
          `AlertThresholds: CPU>=${state.settings.alerts.cpuPct}% RAM>=${state.settings.alerts.ramPct}% GPU>=${state.settings.alerts.gpuTempC}C Disk>=${state.settings.alerts.diskPct}%`,
          `Auth2FA=${Boolean(state.totpSecret)} IPAllowlist=${state.security.enforceIpAllowlist} AutoLock=${state.settings.autoLockMinutes}m`,
        ]);
      }
    } catch {
      // Fallback still uses whatever context was collected
    }

    const rawSnapshot = contextParts.join('\n\n') || `Panel=${sectionId}, Host=${os.hostname()} (${os.platform()})`;
    const authAi = resolveAuthorizedAiCall(connection, `${rawSnapshot}\n${focusPrompt}`);
    if (!authAi.ok) {
      res.status(authAi.status).json({ error: authAi.error });
      return;
    }

    try {
      const report = await generatePanelAiAudit({
        sectionId,
        sectionLabel,
        lens,
        focusPrompt: focusPrompt || undefined,
        contextSnapshot: authAi.scrubbedText,
        contextSources: contextSources.length > 0 ? contextSources : ['Host Runtime'],
        primaryConnection: authAi.primaryConnection,
        primaryModel: targetModel,
        allConnections: authAi.allowedPool,
        failoverConnectionIds: state.settings.ai.failoverConnectionIds,
        globalSystemInstructions: state.settings.ai.globalSystemInstructions,
        reasoningPreset,
      });

      recordAiTelemetry({
        latencyMs: report.latencyMs,
        estTokens: report.estTokens,
        connectionName: report.connectionName,
        modelUsed: report.modelUsed,
      });

      state.traces = appendAgentTrace(state.traces, {
        id: `trace-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        kind: 'chat',
        agentName: `Panel Auditor (${sectionId})`,
        connectionName: report.connectionName,
        modelUsed: report.modelUsed,
        promptPreview: `[${lens.toUpperCase()} / ${reasoningPreset.toUpperCase()}] ${focusPrompt || sectionLabel}`.slice(0, 120),
        ragHits: 0,
        failoverTriggered: report.failoverTriggered,
        latencyMs: report.latencyMs,
        estTokens: report.estTokens,
        proposedCommand: report.recommendedCommands[0]?.command ?? null,
        status: 'ok',
      });
      appendAudit({
        id: `aiaudit-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date().toISOString(),
        actor: `AI Panel Auditor (${report.modelUsed})`,
        command: `[AI Audit] ${sectionId} lens=${lens} depth=${reasoningPreset}`,
        riskTier: 'read-only',
        decision: 'executed',
        exitCode: 0,
        durationMs: report.latencyMs,
        matchedAppName: 'AI Telemetry Auditor',
        summary: `Score ${report.score}/100 (${report.riskLevel}) · ${report.findings.length} findings`,
      });

      res.json({
        ...report,
        dlpRedactionCount: authAi.redactionCount,
      });
    } catch (err: unknown) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Panel AI audit failed: ${err.message}`
            : 'AI provider unreachable (check GEMINI_API_KEY in .env or local Ollama).',
      });
    }
  });

  // ============================================================================
  // Network Server Fleet Management & Installable Client Agent Endpoints
  // ============================================================================
  app.get('/api/fleet/servers', requireAuth, async (req, res) => {
    const now = Date.now();
    const radar = await getCachedOrFreshNetworkRadar().catch(() => null);
    const localIp = radar?.localIp && radar.localIp !== '127.0.0.1' ? radar.localIp : '';
    const hostHeader = req.get('host') || `127.0.0.1:${PORT}`;
    const portPart = hostHeader.includes(':') ? hostHeader.split(':').pop() : String(PORT);
    const suggestedControllerUrl = localIp
      ? `${req.protocol}://${localIp}:${portPart}`
      : `${req.protocol}://${hostHeader}`;

    res.json({
      servers: state.managedServers.map((s) => toManagedServerSummary(s, now)),
      suggestedControllerUrl,
    });
  });

  app.post('/api/fleet/servers', requireAuth, (req, res) => {
    const clean = sanitizeServerInput({
      name: req.body?.name,
      host: req.body?.host,
      os: req.body?.os,
      role: req.body?.role,
      tags: req.body?.tags,
    });
    if (!clean.ok) {
      res.status(400).json({ error: clean.error });
      return;
    }

    const record: ManagedServerRecord = {
      id: `srv-${crypto.randomUUID().slice(0, 8)}`,
      name: clean.name,
      host: clean.host,
      os: clean.os,
      role: clean.role,
      tags: clean.tags,
      agentToken: generateAgentToken(),
      enrolled: false,
      lastSeenAt: null,
      telemetry: null,
      tasks: [],
      createdAt: new Date().toISOString(),
    };
    state.managedServers.unshift(record);
    saveState(state);
    appendAudit({
      id: `fleet-add-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Network Fleet',
      command: `[Fleet Enroll] ${record.name} (${record.host}, ${record.os})`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Network & Firewall',
      summary: `Registered managed server ${record.id}`,
    });
    res.status(201).json({ summary: toManagedServerSummary(record) });
  });

  app.delete('/api/fleet/servers/:id', requireAuth, (req, res) => {
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const idx = state.managedServers.findIndex((s) => s.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Managed server not found.' });
      return;
    }
    const [removed] = state.managedServers.splice(idx, 1);
    saveState(state);
    appendAudit({
      id: `fleet-del-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Network Fleet',
      command: `[Fleet Remove] ${removed.name} (${removed.host})`,
      riskTier: 'standard',
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Network & Firewall',
      summary: `Removed managed server ${removed.id}`,
    });
    res.json({ ok: true });
  });

  app.post('/api/fleet/servers/:id/rotate-token', requireAuth, (req, res) => {
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const server = state.managedServers.find((s) => s.id === id);
    if (!server) {
      res.status(404).json({ error: 'Managed server not found.' });
      return;
    }
    server.agentToken = generateAgentToken();
    saveState(state);
    res.json({ summary: toManagedServerSummary(server) });
  });

  app.get('/api/fleet/servers/:id/installer', requireAuth, (req, res) => {
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const server = state.managedServers.find((s) => s.id === id);
    if (!server) {
      res.status(404).json({ error: 'Managed server not found.' });
      return;
    }
    const fallbackOrigin = `${req.protocol}://${req.get('host') || `127.0.0.1:${PORT}`}`;
    const requestedUrl =
      typeof req.query.controllerUrl === 'string' ? req.query.controllerUrl : fallbackOrigin;
    const controllerUrl = normalizeControllerUrl(requestedUrl, fallbackOrigin);

    if (req.query.format === 'zip') {
      const zip = buildServerInstallerZip(server, controllerUrl);
      const slug = server.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || server.id;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="moneydeck-agent-${slug}.zip"`);
      res.setHeader('Content-Length', String(zip.length));
      res.send(zip);
      return;
    }

    res.json(buildServerInstallerBundleInfo(server, controllerUrl));
  });

  app.post('/api/fleet/servers/:id/tasks', requireAuth, (req, res) => {
    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const server = state.managedServers.find((s) => s.id === id);
    if (!server) {
      res.status(404).json({ error: 'Managed server not found.' });
      return;
    }
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    const label = typeof req.body?.label === 'string' ? req.body.label.trim() : undefined;
    if (!command || command.length > 2000) {
      res.status(400).json({ error: 'Command must be between 1 and 2000 characters.' });
      return;
    }

    const evaluation = evaluateCommandPolicy(
      command,
      state.executionMode,
      state.apps,
      state.settings
    );
    if (evaluation.decision === 'block') {
      res.status(403).json({
        error: `Blocked by command guardrail: ${evaluation.reasons.join('; ') || 'Disallowed command'}`,
      });
      return;
    }

    const task = queueTaskOnServer(server, command, label);
    saveState(state);
    appendAudit({
      id: `fleet-tsk-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor: 'Network Fleet',
      command: `[Remote ${server.name}] ${command}`,
      riskTier: evaluation.riskTier,
      decision: 'executed',
      exitCode: 0,
      durationMs: 1,
      matchedAppName: 'Network & Firewall',
      summary: `Queued task ${task.id} (${task.label}) for ${server.name}`,
    });
    res.status(201).json({ task, summary: toManagedServerSummary(server) });
  });

  // Remote Agent Callback Endpoints (Authenticated via Server ID + Timing-Safe Agent Bearer Token)
  app.post('/api/fleet/agent/checkin', (req, res) => {
    const agentIdRaw = req.header('x-moneydeck-agent-id') ?? req.body?.serverId ?? '';
    const agentId = typeof agentIdRaw === 'string' ? agentIdRaw.trim() : '';
    if (!isValidServerId(agentId)) {
      res.status(400).json({ error: 'Invalid or missing X-MoneyDeck-Agent-Id header.' });
      return;
    }
    const server = state.managedServers.find((s) => s.id === agentId);
    if (!server || !verifyAgentBearerToken(server.agentToken, req.headers.authorization)) {
      res.status(401).json({ error: 'Agent authentication failed.' });
      return;
    }
    const tasks = applyAgentCheckin(server, req.body?.telemetry);
    saveState(state);
    res.json({
      ok: true,
      serverId: server.id,
      tasks: tasks.map((t) => ({ id: t.id, command: t.command, label: t.label })),
    });
  });

  app.post('/api/fleet/agent/task-result', (req, res) => {
    const agentIdRaw = req.header('x-moneydeck-agent-id') ?? req.body?.serverId ?? '';
    const agentId = typeof agentIdRaw === 'string' ? agentIdRaw.trim() : '';
    if (!isValidServerId(agentId)) {
      res.status(400).json({ error: 'Invalid or missing X-MoneyDeck-Agent-Id header.' });
      return;
    }
    const server = state.managedServers.find((s) => s.id === agentId);
    if (!server || !verifyAgentBearerToken(server.agentToken, req.headers.authorization)) {
      res.status(401).json({ error: 'Agent authentication failed.' });
      return;
    }
    const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId.trim() : '';
    if (!taskId) {
      res.status(400).json({ error: 'taskId is required.' });
      return;
    }
    const updated = applyAgentTaskResult(server, {
      taskId,
      exitCode: req.body?.exitCode,
      stdout: req.body?.stdout,
      stderr: req.body?.stderr,
    });
    if (!updated) {
      res.status(404).json({ error: 'Task not found on this server.' });
      return;
    }
    saveState(state);
    res.json({ ok: true, status: updated.status });
  });

  // Always return clean JSON 404 for unknown /api routes instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite dev middleware or production static build
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`MoneyDeck listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MoneyDeck server:', err);
  process.exit(1);
});
