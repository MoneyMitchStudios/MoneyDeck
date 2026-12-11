import type {
  AdbCommandResult,
  AdbDeviceFileEntry,
  AdbLogcatEntry,
  AdbOverview,
  AdbPackageInfo,
  AgentConfig,
  AgentMemoryFact,
  AgentPipeline,
  AgentPipelineRunStage,
  AgentTraceEntry,
  AiTaskPlan,
  AiUsageTelemetry,
  ApiConnectionConfig,
  ApiConnectionTestResult,
  ApiProviderType,
  AppAccessLevel,
  AppPermission,
  ArenaBenchmarkRecord,
  ArenaModelResult,
  AuditArchiveSummary,
  AuditChainVerification,
  AuditEntry,
  AuthStatus,
  DeckSettings,
  DlpScrubResult,
  DockerContainerStat,
  DockerOverview,
  ExecutionMode,
  ExfiltrationScanResult,
  FimVerificationResult,
  GeminiDiagnosticResult,
  GeminiModelId,
  GitStatusSummary,
  KnownLanDevice,
  ListeningPortEntry,
  LocalAiSoftwareActionResult,
  LocalRuntimeOverview,
  LocalVmInfo,
  McpToolServer,
  PolicyEvaluation,
  PromptTemplate,
  RagChunkSummary,
  RagIndexStatus,
  ResourceSnapshot,
  RiskTier,
  SandboxExecutionResult,
  SavedScript,
  ScheduledJob,
  SecurityConfig,
  ServiceEntry,
  ShellExecutionResult,
  StackReadinessCheck,
  SystemInfo,
  SystemMetrics,
  TelemetryBootstrapPayload,
  TelemetryStreamFastTickEvent,
  TelemetryStreamSubsystemEvent,
  VmOverview,
  VmProvisionPayload,
  VmProvisionResult,
  WindowsSecurityPosture,
  WorkspaceEntry,
  WorkspaceFileContent,
  WorkspaceProfile,
  WorkspaceSearchMatch,
  NetworkRadarOverview,
  AutonomousAgentRunResult,
  HuggingFaceGgufRepo,
  HyperVHostStatus,
  HyperVSetupPayload,
  HyperVSetupResult,
  LocalGgufFileEntry,
  RagCitedQaResponse,
  WslConfigSettings,
  WslInstallResult,
  WslOverview,
  WinSuiteEnvProbe,
  DriversUpdatesScanResult,
  WinTweakItem,
  RegistryBackupSnapshot,
  RegistryAuditFinding,
  GamingOptimizerOverview,
  GamingProfileMode,
  PcHardeningPosture,
  ManagedServerOs,
  ManagedServerSummary,
  ServerAgentTask,
  ServerInstallerBundleInfo,
  PanelAiAuditLens,
  PanelAiAuditResult,
  ReasoningPreset,
} from '../types/moneydeck';

export class ApiError extends Error {
  status: number;
  data?: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

function buildAuthHeaders(token: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'MoneyDeck-SPA',
    ...(extra || {}),
  };
  if (token && token !== '__cookie_session__') {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function consumeSseStream(
  res: Response,
  onEvent: (eventName: string, data: unknown) => void
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) {
    throw new ApiError('Browser streaming reader unavailable.', 500);
  }
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
      let eventName = 'message';
      let dataLine = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        onEvent(eventName, JSON.parse(dataLine));
      } catch {
        // Ignore malformed SSE frames
      }
    }
  }
}

async function requestJson<T>(
  url: string,
  token: string | null,
  options: RequestInit = {}
): Promise<T> {
  const headers = buildAuthHeaders(token, {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  });

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let message =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    if (
      res.status === 404 &&
      message === 'Request failed with status 404' &&
      (url.startsWith('/api/win-suite/') || url.startsWith('/api/fleet/') || url.startsWith('/api/ai/'))
    ) {
      message = `Endpoint ${url} returned 404 (restart MoneyDeck service if recently updated).`;
    }
    throw new ApiError(message, res.status, data);
  }
  return data as T;
}

export const api = {
  getAuthStatus(token: string | null) {
    return requestJson<AuthStatus>('/api/auth/status', token);
  },

  setupPassphrase(passphrase: string) {
    return requestJson<{ token: string }>('/api/auth/setup', null, {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
  },

  login(passphrase: string, totpCode?: string) {
    return requestJson<{ token: string }>('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ passphrase, totpCode }),
    });
  },

  logout(token: string | null) {
    return requestJson<{ ok: boolean }>('/api/auth/logout', token, {
      method: 'POST',
    });
  },

  getSystemInfo(token: string) {
    return requestJson<SystemInfo>('/api/system/info', token);
  },

  getSystemMetrics(token: string) {
    return requestJson<SystemMetrics>('/api/system/metrics', token);
  },

  getSystemResources(token: string, forceFresh = false) {
    return requestJson<ResourceSnapshot>(
      forceFresh ? '/api/system/resources?fresh=1' : '/api/system/resources',
      token
    );
  },

  getTelemetryBootstrap(token: string) {
    return requestJson<TelemetryBootstrapPayload>('/api/telemetry/bootstrap', token);
  },

  async streamTelemetry(
    token: string,
    callbacks: {
      onFastTick?: (event: TelemetryStreamFastTickEvent) => void;
      onSubsystemUpdate?: (event: TelemetryStreamSubsystemEvent) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch('/api/telemetry/stream', {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
      signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as { error?: string }).error || `Telemetry stream failed (${res.status})`, res.status);
    }
    await consumeSseStream(res, (event, payload) => {
      if (event === 'fast-tick') {
        callbacks.onFastTick?.(payload as TelemetryStreamFastTickEvent);
      } else if (event === 'subsystem-update') {
        callbacks.onSubsystemUpdate?.(payload as TelemetryStreamSubsystemEvent);
      }
    });
  },

  testGeminiConnection(token: string, model?: GeminiModelId, connectionId?: string) {
    return requestJson<GeminiDiagnosticResult>('/api/diagnostics/gemini', token, {
      method: 'POST',
      body: JSON.stringify({ model, connectionId }),
    });
  },

  // Multi-provider API Connections
  getConnections(token: string) {
    return requestJson<{ connections: ApiConnectionConfig[] }>('/api/connections', token);
  },

  createConnection(
    token: string,
    payload: {
      name: string;
      provider: ApiProviderType;
      baseUrl: string;
      envVarName: string;
      models: string[];
      description?: string;
    }
  ) {
    return requestJson<{ connection: ApiConnectionConfig }>('/api/connections', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateConnection(
    token: string,
    id: string,
    payload: Partial<
      Pick<ApiConnectionConfig, 'name' | 'baseUrl' | 'envVarName' | 'models' | 'defaultModel' | 'enabled'>
    >
  ) {
    return requestJson<{ connection: ApiConnectionConfig }>(
      `/api/connections/${encodeURIComponent(id)}`,
      token,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
  },

  deleteConnection(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/connections/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  testConnection(token: string, id: string, model?: string) {
    return requestJson<ApiConnectionTestResult>(
      `/api/connections/${encodeURIComponent(id)}/test`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ model }),
      }
    );
  },

  discoverConnectionModels(token: string, id: string) {
    return requestJson<{ discoveredCount: number; connection: ApiConnectionConfig }>(
      `/api/connections/${encodeURIComponent(id)}/discover`,
      token,
      {
        method: 'POST',
      }
    );
  },

  // Workspace Explorer
  getWorkspaceTree(token: string, dir = '') {
    const qs = dir ? `?dir=${encodeURIComponent(dir)}` : '';
    return requestJson<{
      workspaceRoot: string;
      currentDir: string;
      entries: WorkspaceEntry[];
    }>(`/api/workspace/tree${qs}`, token);
  },

  getWorkspaceFile(token: string, relativePath: string) {
    return requestJson<{ file: WorkspaceFileContent }>(
      `/api/workspace/file?path=${encodeURIComponent(relativePath)}`,
      token
    );
  },

  saveWorkspaceFile(token: string, relativePath: string, content: string) {
    return requestJson<{ file: WorkspaceFileContent }>('/api/workspace/file', token, {
      method: 'PUT',
      body: JSON.stringify({ path: relativePath, content }),
    });
  },

  createWorkspaceFolder(token: string, relativePath: string) {
    return requestJson<{ relativePath: string }>('/api/workspace/mkdir', token, {
      method: 'POST',
      body: JSON.stringify({ path: relativePath }),
    });
  },

  createWorkspaceFile(token: string, relativePath: string, content = '') {
    return requestJson<{ file: WorkspaceFileContent }>('/api/workspace/file/create', token, {
      method: 'POST',
      body: JSON.stringify({ path: relativePath, content }),
    });
  },

  renameWorkspaceEntry(token: string, fromPath: string, toPath: string) {
    return requestJson<{ relativePath: string }>('/api/workspace/rename', token, {
      method: 'POST',
      body: JSON.stringify({ fromPath, toPath }),
    });
  },

  deleteWorkspaceEntry(token: string, relativePath: string) {
    return requestJson<{ ok: boolean }>('/api/workspace/entry', token, {
      method: 'DELETE',
      body: JSON.stringify({ path: relativePath }),
    });
  },

  searchWorkspaceFiles(token: string, query: string) {
    return requestJson<{ matches: WorkspaceSearchMatch[]; truncated: boolean }>(
      `/api/workspace/search?q=${encodeURIComponent(query)}`,
      token
    );
  },

  // Saved PowerShell Scripts / Macros
  getScripts(token: string) {
    return requestJson<{ scripts: SavedScript[] }>('/api/scripts', token);
  },

  createScript(
    token: string,
    payload: {
      name: string;
      category: SavedScript['category'];
      command: string;
      description: string;
      pinned: boolean;
      tags?: string[];
      parameters?: string[];
      chainedCommands?: string[];
    }
  ) {
    return requestJson<{ script: SavedScript }>('/api/scripts', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateScript(
    token: string,
    id: string,
    payload: Partial<
      Pick<
        SavedScript,
        'name' | 'category' | 'command' | 'description' | 'pinned' | 'tags' | 'parameters' | 'chainedCommands'
      >
    > & {
      markRun?: boolean;
    }
  ) {
    return requestJson<{ script: SavedScript }>(`/api/scripts/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteScript(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/scripts/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  getPolicies(token: string) {
    return requestJson<{ executionMode: ExecutionMode; apps: AppPermission[] }>(
      '/api/policies',
      token
    );
  },

  setExecutionMode(token: string, executionMode: ExecutionMode) {
    return requestJson<{ executionMode: ExecutionMode }>('/api/policies/mode', token, {
      method: 'PUT',
      body: JSON.stringify({ executionMode }),
    });
  },

  updateAppPermission(
    token: string,
    id: string,
    accessLevel: AppAccessLevel,
    allowedPaths?: string
  ) {
    return requestJson<{ app: AppPermission }>(`/api/policies/apps/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify({ accessLevel, allowedPaths }),
    });
  },

  bulkUpdateApps(token: string, payload: { accessLevel?: AppAccessLevel; resetDefaults?: boolean }) {
    return requestJson<{ executionMode: ExecutionMode; apps: AppPermission[] }>(
      '/api/policies/apps/bulk',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  addCustomApp(
    token: string,
    payload: {
      name: string;
      executable: string;
      category: AppPermission['category'];
      accessLevel: AppAccessLevel;
      allowedPaths: string;
      description: string;
    }
  ) {
    return requestJson<{ app: AppPermission }>('/api/policies/apps', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteCustomApp(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/policies/apps/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  executeCommand(
    token: string,
    payload: { command: string; cwd?: string; approved?: boolean; actor?: string }
  ) {
    return requestJson<{
      requiresApproval?: boolean;
      evaluation?: PolicyEvaluation;
      result?: ShellExecutionResult;
    }>('/api/shell/execute', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAgents(token: string) {
    return requestJson<{ agents: AgentConfig[] }>('/api/agents', token);
  },

  createAgent(
    token: string,
    payload: {
      name: string;
      role: string;
      connectorType: AgentConfig['connectorType'];
      endpoint?: string;
      preferredConnectionId?: string;
      preferredModel?: string;
      systemPrompt: string;
      autonomy: AgentConfig['autonomy'];
      assignedAppIds: string[];
    }
  ) {
    return requestJson<{ agent: AgentConfig }>('/api/agents', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateAgent(
    token: string,
    id: string,
    payload: Partial<
      Pick<
        AgentConfig,
        'active' | 'autonomy' | 'assignedAppIds' | 'preferredConnectionId' | 'preferredModel' | 'toolPolicy'
      >
    >
  ) {
    return requestJson<{ agent: AgentConfig }>(`/api/agents/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteAgent(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/agents/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  askGemini(
    token: string,
    payload: {
      prompt: string;
      agentId: string;
      connectionId?: string;
      model?: GeminiModelId;
      terminalContext?: string;
      fileContext?: string;
    }
  ) {
    return requestJson<{
      agentId: string;
      agentName: string;
      connectionName?: string;
      modelUsed: GeminiModelId;
      latencyMs?: number;
      estTokens?: number;
      failoverTriggered?: boolean;
      answer: string;
      proposedCommand: string | null;
      commandRationale: string | null;
      riskHint: RiskTier | null;
    }>('/api/gemini/assist', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  generateAiPlan(
    token: string,
    payload: {
      goal: string;
      agentId: string;
      connectionId?: string;
      model?: GeminiModelId;
    }
  ) {
    return requestJson<{ plan: AiTaskPlan }>('/api/ai/plan', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  killStreamJob(token: string, jobId: string) {
    return requestJson<{ ok: boolean }>(`/api/shell/kill/${encodeURIComponent(jobId)}`, token, {
      method: 'POST',
    });
  },

  async streamCommand(
    token: string,
    payload: {
      command: string;
      cwd?: string;
      approved?: boolean;
      actor?: string;
      shellType?: 'powershell' | 'wsl';
      wslDistro?: string;
    },
    callbacks: {
      onStart?: (data: { jobId: string; command: string; evaluation: PolicyEvaluation }) => void;
      onChunk?: (data: { jobId: string; stream: 'stdout' | 'stderr'; text: string }) => void;
      onDone?: (data: { jobId: string; result: ShellExecutionResult }) => void;
    }
  ): Promise<{ requiresApproval?: boolean; evaluation?: PolicyEvaluation; result?: ShellExecutionResult }> {
    const res = await fetch('/api/shell/stream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        requiresApproval?: boolean;
        evaluation?: PolicyEvaluation;
      };
      if (!res.ok) {
        throw new ApiError(data.error || `Request failed with status ${res.status}`, res.status, data);
      }
      return data;
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new ApiError('Browser streaming reader unavailable.', 500);
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: ShellExecutionResult | undefined;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');

        let eventName = 'message';
        let dataLine = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        try {
          const parsed = JSON.parse(dataLine);
          if (eventName === 'start') callbacks.onStart?.(parsed);
          else if (eventName === 'chunk') callbacks.onChunk?.(parsed);
          else if (eventName === 'done') {
            finalResult = parsed.result;
            callbacks.onDone?.(parsed);
          }
        } catch {
          // Ignore partial/malformed SSE JSON
        }
      }
    }

    return { result: finalResult };
  },

  // Security & Advanced Settings
  changePassphrase(token: string, currentPassphrase: string, newPassphrase: string) {
    return requestJson<{ ok: boolean }>('/api/auth/change-passphrase', token, {
      method: 'POST',
      body: JSON.stringify({ currentPassphrase, newPassphrase }),
    });
  },

  getSettings(token: string) {
    return requestJson<{ settings: DeckSettings; aiUsage: AiUsageTelemetry }>('/api/settings', token);
  },

  saveSettings(token: string, settings: DeckSettings) {
    return requestJson<{ settings: DeckSettings }>('/api/settings', token, {
      method: 'PUT',
      body: JSON.stringify({ settings }),
    });
  },

  async downloadSettingsBackup(token: string): Promise<Blob> {
    const res = await fetch('/api/settings/backup', {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    if (!res.ok) {
      throw new ApiError('Failed to download settings backup.', res.status);
    }
    return res.blob();
  },

  restoreSettingsBackup(token: string, backup: unknown) {
    return requestJson<{
      ok: boolean;
      settings: DeckSettings;
      executionMode: ExecutionMode;
      scripts: SavedScript[];
      jobs: ScheduledJob[];
      agents: AgentConfig[];
      apps: AppPermission[];
      connections: ApiConnectionConfig[];
    }>('/api/settings/restore', token, {
      method: 'POST',
      body: JSON.stringify({ backup }),
    });
  },

  // Scheduled Jobs
  getJobs(token: string) {
    return requestJson<{ jobs: ScheduledJob[] }>('/api/jobs', token);
  },

  createJob(
    token: string,
    payload: {
      name: string;
      macroId?: string | null;
      command: string;
      intervalMinutes: number;
      cronExpression?: string | null;
      alertWebhookUrl?: string | null;
      enabled: boolean;
      aiWatchdogAgentId?: string | null;
    }
  ) {
    return requestJson<{ job: ScheduledJob }>('/api/jobs', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateJob(
    token: string,
    id: string,
    payload: Partial<
      Pick<
        ScheduledJob,
        'name' | 'command' | 'intervalMinutes' | 'cronExpression' | 'alertWebhookUrl' | 'enabled' | 'aiWatchdogAgentId'
      >
    >
  ) {
    return requestJson<{ job: ScheduledJob }>(`/api/jobs/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteJob(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/jobs/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  runJobNow(token: string, id: string) {
    return requestJson<{ job: ScheduledJob }>(`/api/jobs/${encodeURIComponent(id)}/run`, token, {
      method: 'POST',
    });
  },

  // System Ops: Services, Ports, Git, Docker
  getServices(token: string) {
    return requestJson<{
      platform: string;
      canControl: boolean;
      services: ServiceEntry[];
      note?: string;
    }>('/api/ops/services', token);
  },

  controlService(token: string, name: string, action: 'start' | 'stop' | 'restart') {
    return requestJson<{ ok: boolean; message: string }>('/api/ops/services/action', token, {
      method: 'POST',
      body: JSON.stringify({ name, action }),
    });
  },

  getListeningPorts(token: string) {
    return requestJson<{ ports: ListeningPortEntry[]; note?: string }>('/api/ops/ports', token);
  },

  getGitStatus(token: string) {
    return requestJson<GitStatusSummary>('/api/ops/git/status', token);
  },

  getGitDiff(token: string, filePath?: string, staged?: boolean) {
    const params = new URLSearchParams();
    if (filePath) params.set('path', filePath);
    if (staged) params.set('staged', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    return requestJson<{ diff: string }>(`/api/ops/git/diff${qs}`, token);
  },

  runGitAction(
    token: string,
    payload: {
      action: 'stage' | 'unstage' | 'stage-all' | 'commit' | 'checkout' | 'pull' | 'push';
      filePath?: string;
      message?: string;
      branch?: string;
    }
  ) {
    return requestJson<{ ok: boolean; output: string }>('/api/ops/git/action', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  requestGitAiReview(token: string, mode: 'review' | 'commit-message', staged = false) {
    return requestJson<{
      mode: string;
      text: string;
      connectionName: string;
      modelUsed: string;
      latencyMs: number;
    }>('/api/ops/git/ai-review', token, {
      method: 'POST',
      body: JSON.stringify({ mode, staged }),
    });
  },

  getDockerOverview(token: string) {
    return requestJson<DockerOverview>('/api/ops/docker', token);
  },

  getDockerLogs(token: string, container: string, tail = 80) {
    return requestJson<{ ok: boolean; logs: string }>(
      `/api/ops/docker/logs?container=${encodeURIComponent(container)}&tail=${tail}`,
      token
    );
  },

  runDockerAction(token: string, container: string, action: 'start' | 'stop' | 'restart') {
    return requestJson<{ ok: boolean; message: string }>('/api/ops/docker/action', token, {
      method: 'POST',
      body: JSON.stringify({ container, action }),
    });
  },

  getAuditLog(token: string) {
    return requestJson<{ entries: AuditEntry[] }>('/api/audit', token);
  },

  clearAuditLog(token: string) {
    return requestJson<{ ok: boolean }>('/api/audit', token, {
      method: 'DELETE',
    });
  },

  async downloadAuditExport(token: string, format: 'csv' | 'json'): Promise<Blob> {
    const res = await fetch(`/api/audit/export?format=${format}`, {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    if (!res.ok) {
      throw new ApiError('Failed to export audit log.', res.status);
    }
    return res.blob();
  },

  async downloadInstallBundle(token: string): Promise<Blob> {
    const res = await fetch('/api/export/install-bundle', {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    if (!res.ok) {
      throw new ApiError('Failed to download clean install ZIP.', res.status);
    }
    return res.blob();
  },

  // Local AI Runtime Manager & Model Arena
  getLocalAiRuntime(token: string) {
    return requestJson<LocalRuntimeOverview>('/api/local-ai/runtime', token);
  },

  ollamaAction(token: string, action: 'pull' | 'load' | 'unload' | 'delete', model: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/local-ai/ollama/action', token, {
      method: 'POST',
      body: JSON.stringify({ action, model }),
    });
  },

  createOllamaModel(
    token: string,
    payload: {
      modelName: string;
      baseModel: string;
      systemPrompt: string;
      numCtx: number;
      temperature: number;
      numGpu?: number;
    }
  ) {
    return requestJson<{ ok: boolean; modelfile: string; message: string }>(
      '/api/local-ai/ollama/create',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  runModelArena(
    token: string,
    payload: {
      prompt: string;
      targets: Array<{ connectionId: string; model: string }>;
    }
  ) {
    return requestJson<{ results: ArenaModelResult[] }>('/api/local-ai/arena', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Multi-Agent Pipelines
  getPipelines(token: string) {
    return requestJson<{ pipelines: AgentPipeline[] }>('/api/pipelines', token);
  },

  createPipeline(
    token: string,
    payload: {
      name: string;
      description: string;
      steps: Array<{ agentId: string; instruction: string }>;
    }
  ) {
    return requestJson<{ pipeline: AgentPipeline }>('/api/pipelines', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deletePipeline(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/pipelines/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  runPipeline(token: string, id: string, goal: string) {
    return requestJson<{ pipelineId: string; stages: AgentPipelineRunStage[] }>(
      `/api/pipelines/${encodeURIComponent(id)}/run`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ goal }),
      }
    );
  },

  // Workspace RAG & Persistent Agent Memory
  getRagStatus(token: string) {
    return requestJson<RagIndexStatus>('/api/rag/status', token);
  },

  indexRagWorkspace(token: string, folders?: string[]) {
    return requestJson<RagIndexStatus>('/api/rag/index', token, {
      method: 'POST',
      body: JSON.stringify({ folders }),
    });
  },

  searchRag(token: string, query: string) {
    return requestJson<{ matches: RagChunkSummary[] }>('/api/rag/search', token, {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
  },

  updateRagSettings(token: string, autoGroundWorkbench: boolean) {
    return requestJson<RagIndexStatus>('/api/rag/settings', token, {
      method: 'PATCH',
      body: JSON.stringify({ autoGroundWorkbench }),
    });
  },

  getMemoryFacts(token: string) {
    return requestJson<{ facts: AgentMemoryFact[] }>('/api/memory', token);
  },

  createMemoryFact(token: string, payload: { agentId: string; key: string; value: string }) {
    return requestJson<{ fact: AgentMemoryFact }>('/api/memory', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteMemoryFact(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/memory/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  // MCP Tool Server Hub
  getMcpServers(token: string) {
    return requestJson<{ servers: McpToolServer[] }>('/api/mcp', token);
  },

  createMcpServer(
    token: string,
    payload: {
      name: string;
      transport: McpToolServer['transport'];
      commandOrUrl: string;
      args: string[];
      description: string;
      allowedAgentIds: string[];
    }
  ) {
    return requestJson<{ server: McpToolServer }>('/api/mcp', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateMcpServer(
    token: string,
    id: string,
    payload: { enabled?: boolean; allowedAgentIds?: string[] }
  ) {
    return requestJson<{ server: McpToolServer }>(`/api/mcp/${encodeURIComponent(id)}`, token, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteMcpServer(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/mcp/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  // Prompt Templates & Execution Traces
  getPromptTemplates(token: string) {
    return requestJson<{ templates: PromptTemplate[] }>('/api/prompts', token);
  },

  createPromptTemplate(
    token: string,
    payload: {
      name: string;
      category: PromptTemplate['category'];
      body: string;
      recommendedAgentId?: string;
    }
  ) {
    return requestJson<{ template: PromptTemplate }>('/api/prompts', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deletePromptTemplate(token: string, id: string) {
    return requestJson<{ ok: boolean }>(`/api/prompts/${encodeURIComponent(id)}`, token, {
      method: 'DELETE',
    });
  },

  getAgentTraces(token: string) {
    return requestJson<{ traces: AgentTraceEntry[] }>('/api/traces', token);
  },

  clearAgentTraces(token: string) {
    return requestJson<{ ok: boolean }>('/api/traces', token, {
      method: 'DELETE',
    });
  },

  // Virtualization: WSL2, Hyper-V / VirtualBox VMs, Snapshots, Sandbox
  getWslOverview(token: string) {
    return requestJson<WslOverview>('/api/virt/wsl', token);
  },

  controlWsl(token: string, distro: string, action: 'start' | 'terminate' | 'shutdown-all') {
    return requestJson<{ ok: boolean; message: string }>('/api/virt/wsl/action', token, {
      method: 'POST',
      body: JSON.stringify({ distro, action }),
    });
  },

  installWslDistro(token: string, payload: { distro: string; webDownload?: boolean }) {
    return requestJson<WslInstallResult>('/api/virt/wsl/install', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getVmOverview(token: string) {
    return requestJson<VmOverview>('/api/virt/vms', token);
  },

  getHyperVStatus(token: string) {
    return requestJson<{ status: HyperVHostStatus }>('/api/virt/hyperv/status', token);
  },

  setupHyperV(token: string, payload: HyperVSetupPayload) {
    return requestJson<HyperVSetupResult>('/api/virt/hyperv/setup', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  provisionVm(token: string, payload: VmProvisionPayload) {
    return requestJson<VmProvisionResult>('/api/virt/vms/provision', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  controlVm(
    token: string,
    payload: {
      hypervisor: LocalVmInfo['hypervisor'];
      name: string;
      action: 'start' | 'stop' | 'pause' | 'save' | 'reset';
    }
  ) {
    return requestJson<{ ok: boolean; message: string }>('/api/virt/vms/action', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  manageVmSnapshot(
    token: string,
    payload: {
      hypervisor: LocalVmInfo['hypervisor'];
      vmName: string;
      action: 'create' | 'restore';
      snapshotName: string;
    }
  ) {
    return requestJson<{ ok: boolean; message: string }>('/api/virt/vms/snapshot', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  runSandbox(
    token: string,
    payload: {
      runtime: 'docker-pwsh' | 'docker-bash' | 'windows-sandbox-wsb';
      script: string;
      readOnlyMount: boolean;
      networking: boolean;
      vGpu?: boolean;
    }
  ) {
    return requestJson<SandboxExecutionResult>('/api/virt/sandbox/run', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Zero-Trust Security Center, TOTP 2FA, DLP, FIM, Windows Posture & Panic Kill-Switch
  getSecurityOverview(token: string) {
    return requestJson<{
      config: SecurityConfig;
      totpEnrolled: boolean;
      auditChain: AuditChainVerification;
      fim: FimVerificationResult;
      executionMode: ExecutionMode;
    }>('/api/security/overview', token);
  },

  updateSecurityConfig(token: string, payload: Partial<SecurityConfig>) {
    return requestJson<{ config: SecurityConfig }>('/api/security/config', token, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  setupTotp2fa(token: string) {
    return requestJson<{ secret: string; otpauthUri: string }>('/api/security/totp/setup', token, {
      method: 'POST',
    });
  },

  enableTotp2fa(token: string, code: string) {
    return requestJson<{ ok: boolean; config: SecurityConfig }>('/api/security/totp/enable', token, {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  disableTotp2fa(token: string) {
    return requestJson<{ ok: boolean; config: SecurityConfig }>(
      '/api/security/totp/disable',
      token,
      {
        method: 'POST',
      }
    );
  },

  setJitElevation(token: string, minutes: 0 | 5 | 10 | 15 | 30) {
    return requestJson<{ executionMode: ExecutionMode; config: SecurityConfig }>(
      '/api/security/jit-elevate',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ minutes }),
      }
    );
  },

  captureFimBaseline(token: string) {
    return requestJson<FimVerificationResult>('/api/security/fim/baseline', token, {
      method: 'POST',
    });
  },

  verifyFimBaseline(token: string) {
    return requestJson<FimVerificationResult>('/api/security/fim/verify', token);
  },

  verifyAuditLedgerChain(token: string) {
    return requestJson<AuditChainVerification>('/api/security/audit/verify', token);
  },

  scanTextAndCommandSecurity(token: string, text: string) {
    return requestJson<{
      exfiltration: ExfiltrationScanResult;
      dlp: DlpScrubResult;
    }>('/api/security/scan', token, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },

  getHostSecurityPosture(token: string) {
    return requestJson<WindowsSecurityPosture>('/api/security/posture', token);
  },

  triggerPanicLockdown(token: string) {
    return requestJson<{
      ok: boolean;
      killedJobsCount: number;
      executionMode: ExecutionMode;
    }>('/api/security/panic', token, {
      method: 'POST',
    });
  },

  // Android ADB Terminal, Wireless Pairing, Logcat & AI Copilot
  getAdbOverview(token: string) {
    return requestJson<AdbOverview>('/api/adb/overview', token);
  },

  connectWirelessAdb(
    token: string,
    hostPort: string,
    pairingCode?: string,
    pairHostPort?: string
  ) {
    return requestJson<{
      result: { ok: boolean; executedOnHost: boolean; serial: string; message: string };
      overview: AdbOverview;
    }>('/api/adb/connect', token, {
      method: 'POST',
      body: JSON.stringify({ hostPort, pairingCode, pairHostPort }),
    });
  },

  discoverAdbMdns(token: string) {
    return requestJson<{
      ok: boolean;
      endpoints: Array<{ name: string; serviceType: string; hostPort: string }>;
      message: string;
    }>('/api/adb/mdns', token);
  },

  disconnectWirelessAdb(token: string, serial: string) {
    return requestJson<{
      result: { ok: boolean; message: string };
      overview: AdbOverview;
    }>('/api/adb/disconnect', token, {
      method: 'POST',
      body: JSON.stringify({ serial }),
    });
  },

  executeAdbCommand(
    token: string,
    payload: { command: string; serial?: string; approvedByUser?: boolean }
  ) {
    return requestJson<{
      result?: AdbCommandResult;
      requiresApproval?: boolean;
      evaluation: PolicyEvaluation;
    }>('/api/adb/execute', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getAdbLogcat(token: string, serial: string, level: 'ALL' | 'W' | 'E' = 'ALL') {
    return requestJson<{
      executedOnHost: boolean;
      entries: AdbLogcatEntry[];
      rawText: string;
    }>(
      `/api/adb/logcat?serial=${encodeURIComponent(serial)}&level=${encodeURIComponent(level)}`,
      token
    );
  },

  getAdbPackages(token: string, serial: string, includeSystem = false) {
    return requestJson<{
      executedOnHost: boolean;
      packages: AdbPackageInfo[];
    }>(
      `/api/adb/packages?serial=${encodeURIComponent(serial)}&system=${includeSystem ? 'true' : 'false'}`,
      token
    );
  },

  installAdbPlatformTools(token: string) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      script: string;
      message: string;
    }>('/api/adb/install-tools', token, {
      method: 'POST',
    });
  },

  askAdbAiCopilot(
    token: string,
    payload: {
      serial: string;
      mode: 'generate-command' | 'diagnose-logcat';
      prompt: string;
      logcatText?: string;
    }
  ) {
    return requestJson<{
      reply: string;
      suggestedCommand: string | null;
      modelUsed: string;
      connectionName: string;
      latencyMs: number;
    }>('/api/adb/ai-assist', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Multi-Workspace Manager
  getWorkspaces(token: string) {
    return requestJson<{
      activeWorkspaceId: string;
      activeWorkspaceRoot: string;
      workspaces: WorkspaceProfile[];
    }>('/api/workspaces', token);
  },

  createWorkspace(
    token: string,
    payload: { name: string; rootPath: string; description?: string; activate?: boolean }
  ) {
    return requestJson<{
      activeWorkspaceId: string;
      activeWorkspaceRoot: string;
      workspace: WorkspaceProfile;
      workspaces: WorkspaceProfile[];
    }>('/api/workspaces', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  switchWorkspace(token: string, workspaceId: string) {
    return requestJson<{
      activeWorkspaceId: string;
      activeWorkspaceRoot: string;
      workspaces: WorkspaceProfile[];
    }>('/api/workspaces/switch', token, {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    });
  },

  deleteWorkspace(token: string, workspaceId: string) {
    return requestJson<{
      activeWorkspaceId: string;
      activeWorkspaceRoot: string;
      workspaces: WorkspaceProfile[];
    }>(`/api/workspaces/${encodeURIComponent(workspaceId)}`, token, {
      method: 'DELETE',
    });
  },

  // Wi-Fi Spectrum, LAN Device Discovery & Network Socket Listener
  getNetworkRadarOverview(token: string) {
    return requestJson<NetworkRadarOverview>('/api/network-radar/overview', token);
  },

  probeLanDevice(token: string, ipAddress: string) {
    return requestJson<{
      ipAddress: string;
      reachable: boolean;
      latencyMs: number;
      openPorts: number[];
    }>('/api/network-radar/probe', token, {
      method: 'POST',
      body: JSON.stringify({ ipAddress }),
    });
  },

  runNetworkAiAudit(token: string) {
    return requestJson<{
      report: string;
      suggestedCommand: string | null;
      modelUsed: string;
      connectionName: string;
      latencyMs: number;
    }>('/api/network-radar/ai-audit', token, {
      method: 'POST',
    });
  },

  // [4] AI Studio SSE Pull, LM Studio Control & Arena History
  async streamOllamaPull(
    token: string,
    model: string,
    callbacks: {
      onProgress?: (data: { status: string; completed?: number; total?: number; pct?: number }) => void;
      onDone?: (data: { ok: boolean; message: string }) => void;
      onError?: (message: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch('/api/local-ai/ollama/pull-stream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ model }),
      signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as { error?: string }).error || `Pull failed (${res.status})`, res.status);
    }
    await consumeSseStream(res, (event, payload) => {
      if (event === 'progress') callbacks.onProgress?.(payload as { status: string; completed?: number; total?: number; pct?: number });
      else if (event === 'done') callbacks.onDone?.(payload as { ok: boolean; message: string });
      else if (event === 'error') callbacks.onError?.((payload as { error?: string }).error || 'Pull failed');
    });
  },

  lmStudioAction(token: string, action: 'load' | 'unload', model: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/local-ai/lmstudio/action', token, {
      method: 'POST',
      body: JSON.stringify({ action, model }),
    });
  },

  getArenaHistory(token: string) {
    return requestJson<{ history: ArenaBenchmarkRecord[] }>('/api/local-ai/arena/history', token);
  },

  installLocalAiSoftware(
    token: string,
    payload: { target: 'ollama' | 'lmstudio'; initialModel?: string }
  ) {
    return requestJson<LocalAiSoftwareActionResult>('/api/local-ai/software/install', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  startLocalAiServer(token: string, target: 'ollama' | 'lmstudio') {
    return requestJson<LocalAiSoftwareActionResult>('/api/local-ai/software/start-server', token, {
      method: 'POST',
      body: JSON.stringify({ target }),
    });
  },

  downloadLocalAiModel(
    token: string,
    payload: { target: 'ollama' | 'lmstudio'; model: string }
  ) {
    return requestJson<LocalAiSoftwareActionResult>('/api/local-ai/models/download', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // [5] Agent Hub: MCP Probe, SSE Pipeline Stream, Semantic RAG
  probeMcpServer(token: string, id: string) {
    return requestJson<{ server: McpToolServer; ok: boolean; message: string }>(
      `/api/mcp/${encodeURIComponent(id)}/probe`,
      token,
      { method: 'POST' }
    );
  },

  callMcpTool(token: string, id: string, toolName: string, args: Record<string, unknown> = {}) {
    return requestJson<{
      ok: boolean;
      toolName: string;
      output: string;
      durationMs: number;
      error?: string;
    }>(`/api/mcp/${encodeURIComponent(id)}/call`, token, {
      method: 'POST',
      body: JSON.stringify({ toolName, arguments: args }),
    });
  },

  async streamPipeline(
    token: string,
    id: string,
    goal: string,
    callbacks: {
      onStageStart?: (data: { stepIndex: number; totalSteps: number; agentName: string }) => void;
      onStageDone?: (stage: AgentPipelineRunStage) => void;
      onDone?: (data: { stages: AgentPipelineRunStage[] }) => void;
      onError?: (message: string) => void;
    },
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch(`/api/pipelines/${encodeURIComponent(id)}/stream`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ goal }),
      signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as { error?: string }).error || `Pipeline failed (${res.status})`, res.status);
    }
    await consumeSseStream(res, (event, payload) => {
      if (event === 'stage-start') callbacks.onStageStart?.(payload as { stepIndex: number; totalSteps: number; agentName: string });
      else if (event === 'stage-done') callbacks.onStageDone?.(payload as AgentPipelineRunStage);
      else if (event === 'done') callbacks.onDone?.(payload as { stages: AgentPipelineRunStage[] });
      else if (event === 'error') callbacks.onError?.((payload as { error?: string }).error || 'Pipeline error');
    });
  },

  searchRagWithMode(token: string, query: string, mode: 'keyword' | 'semantic') {
    return requestJson<{ matches: RagChunkSummary[]; modeUsed: 'keyword' | 'semantic'; note?: string }>(
      '/api/rag/search',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ query, mode }),
      }
    );
  },

  // [6] & [7] Process Kill, Docker Stats, Compose & SSE Docker Logs
  killHostProcess(token: string, pid: number, approved = false) {
    return requestJson<{ ok: boolean; message: string }>('/api/ops/process/kill', token, {
      method: 'POST',
      body: JSON.stringify({ pid, approved }),
    });
  },

  getDockerStats(token: string) {
    return requestJson<{ stats: DockerContainerStat[]; note?: string }>('/api/ops/docker/stats', token);
  },

  runDockerCompose(token: string, action: 'up' | 'down' | 'restart') {
    return requestJson<{ ok: boolean; output: string }>('/api/ops/docker/compose', token, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  async streamDockerLogs(
    token: string,
    container: string,
    tail: number,
    onLine: (line: string) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch(
      `/api/ops/docker/logs/stream?container=${encodeURIComponent(container)}&tail=${tail}`,
      {
        credentials: 'same-origin',
        headers: buildAuthHeaders(token),
        signal,
      }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as { error?: string }).error || `Stream failed (${res.status})`, res.status);
    }
    await consumeSseStream(res, (event, payload) => {
      if (event === 'log' && typeof (payload as { line?: string }).line === 'string') {
        onLine((payload as { line: string }).line);
      }
    });
  },

  // [8] WSL .wslconfig Tuner
  getWslConfig(token: string) {
    return requestJson<WslConfigSettings>('/api/virt/wsl/config', token);
  },

  saveWslConfig(
    token: string,
    payload: { memory: string; processors: number; swap: string; localhostForwarding: boolean }
  ) {
    return requestJson<{ ok: boolean; config: WslConfigSettings; message: string }>(
      '/api/virt/wsl/config',
      token,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
  },

  // [9] Android ADB Extended Actions & SSE Logcat
  async streamAdbLogcat(
    token: string,
    serial: string,
    level: 'ALL' | 'W' | 'E',
    onEntry: (entry: AdbLogcatEntry) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch(
      `/api/adb/logcat/stream?serial=${encodeURIComponent(serial)}&level=${encodeURIComponent(level)}`,
      {
        credentials: 'same-origin',
        headers: buildAuthHeaders(token),
        signal,
      }
    );
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError((data as { error?: string }).error || `Logcat stream failed (${res.status})`, res.status);
    }
    await consumeSseStream(res, (event, payload) => {
      if (event === 'entry') onEntry(payload as AdbLogcatEntry);
    });
  },

  runAdbPackageAction(
    token: string,
    payload: {
      serial: string;
      packageName: string;
      action: 'force-stop' | 'clear-cache' | 'uninstall' | 'pull-apk';
      approved?: boolean;
    }
  ) {
    return requestJson<{ ok: boolean; message: string; savedPath?: string }>(
      '/api/adb/package/action',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  captureAdbScreenshot(token: string, serial: string) {
    return requestJson<{ ok: boolean; dataUrl?: string; message?: string }>(
      '/api/adb/screenshot',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ serial }),
      }
    );
  },

  launchAdbScrcpy(token: string, serial: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/adb/scrcpy', token, {
      method: 'POST',
      body: JSON.stringify({ serial }),
    });
  },

  installAdbApk(token: string, serial: string, relativeApkPath: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/adb/apk/install', token, {
      method: 'POST',
      body: JSON.stringify({ serial, relativeApkPath }),
    });
  },

  listAdbFiles(token: string, serial: string, devicePath = '/sdcard') {
    return requestJson<{ path: string; entries: AdbDeviceFileEntry[]; note?: string }>(
      `/api/adb/files?serial=${encodeURIComponent(serial)}&path=${encodeURIComponent(devicePath)}`,
      token
    );
  },

  transferAdbFile(
    token: string,
    payload: {
      serial: string;
      direction: 'push' | 'pull';
      localRelPath: string;
      devicePath: string;
    }
  ) {
    return requestJson<{ ok: boolean; message: string }>('/api/adb/files/transfer', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  rebootAdbDevice(token: string, serial: string, mode: 'system' | 'recovery' | 'bootloader') {
    return requestJson<{ ok: boolean; message: string }>('/api/adb/reboot', token, {
      method: 'POST',
      body: JSON.stringify({ serial, mode }),
    });
  },

  // [10] Wi-Fi & LAN Radar: MAC Nicknames, Wake-on-LAN, Ping
  saveKnownLanDevice(
    token: string,
    payload: { macAddress: string; nickname: string; trusted: boolean }
  ) {
    return requestJson<{ knownDevices: KnownLanDevice[] }>('/api/network-radar/devices', token, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  sendWakeOnLan(token: string, macAddress: string) {
    return requestJson<{ ok: boolean; message: string }>('/api/network-radar/wol', token, {
      method: 'POST',
      body: JSON.stringify({ macAddress }),
    });
  },

  pingLanHost(token: string, ipAddress: string) {
    return requestJson<{ ipAddress: string; reachable: boolean; latencyMs: number }>(
      '/api/network-radar/ping',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ ipAddress }),
      }
    );
  },

  // [11], [12] & [13] Policy Dry-Run, Monthly Audit Archives, Stack Readiness, Redacted Logs
  dryRunPolicy(token: string, command: string) {
    return requestJson<{ evaluation: PolicyEvaluation; exfiltration: ExfiltrationScanResult }>(
      '/api/policies/dry-run',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ command }),
      }
    );
  },

  getAuditArchives(token: string) {
    return requestJson<{ archives: AuditArchiveSummary[] }>('/api/audit/archives', token);
  },

  getAuditArchiveEntries(token: string, month: string) {
    return requestJson<{ month: string; entries: AuditEntry[] }>(
      `/api/audit/archives/${encodeURIComponent(month)}`,
      token
    );
  },

  async downloadAuditArchive(token: string, month: string): Promise<Blob> {
    const res = await fetch(`/api/audit/archives/${encodeURIComponent(month)}/download`, {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    if (!res.ok) {
      throw new ApiError('Failed to download monthly audit archive.', res.status);
    }
    return res.blob();
  },

  getSystemReadiness(token: string) {
    return requestJson<{ checks: StackReadinessCheck[]; checkedAt: string }>(
      '/api/system/readiness',
      token
    );
  },

  async downloadRedactedLogsBundle(token: string): Promise<Blob> {
    const res = await fetch('/api/system/logs/bundle', {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    if (!res.ok) {
      throw new ApiError('Failed to download redacted logs bundle.', res.status);
    }
    return res.blob();
  },

  // HuggingFace GGUF Search, Streamed Downloader & 1-Click Ollama Import
  searchHuggingFaceGguf(token: string, query = '', category = 'ALL') {
    return requestJson<{
      repos: HuggingFaceGgufRepo[];
      source: 'huggingface-live' | 'curated-registry';
      hostVramGb: number;
      hostRamGb: number;
      localFiles: LocalGgufFileEntry[];
    }>(
      `/api/local-ai/hf/search?q=${encodeURIComponent(query)}&category=${encodeURIComponent(category)}`,
      token
    );
  },

  getLocalGgufFiles(token: string) {
    return requestJson<{ files: LocalGgufFileEntry[] }>('/api/local-ai/hf/local-files', token);
  },

  async streamHuggingFaceGgufDownload(
    token: string,
    payload: { repoId: string; filename: string; expectedBytes?: number },
    onProgress: (frame: {
      status?: string;
      downloadedBytes?: number;
      totalBytes?: number;
      speedBytesPerSec?: number;
      etaSeconds?: number | null;
      pct?: number;
      done?: boolean;
      ok?: boolean;
      message?: string;
      savedFile?: LocalGgufFileEntry;
      localFiles?: LocalGgufFileEntry[];
    }) => void,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; message: string; localFiles?: LocalGgufFileEntry[] }> {
    const res = await fetch('/api/local-ai/hf/download-stream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok || !res.body) {
      throw new ApiError('Failed to start HuggingFace GGUF stream.', res.status);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let finalOutcome: { ok: boolean; message: string; localFiles?: LocalGgufFileEntry[] } = {
      ok: false,
      message: 'GGUF download stream ended unexpectedly.',
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx = buf.indexOf('\n\n');
      while (idx !== -1) {
        const block = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 2);
        idx = buf.indexOf('\n\n');
        for (const line of block.split('\n')) {
          if (line.startsWith('data:')) {
            try {
              const parsed = JSON.parse(line.slice(5).trim());
              onProgress(parsed);
              if (parsed.done) {
                finalOutcome = {
                  ok: Boolean(parsed.ok),
                  message: String(parsed.message || ''),
                  localFiles: parsed.localFiles,
                };
              }
            } catch {
              // ignore malformed SSE line
            }
          }
        }
      }
    }
    return finalOutcome;
  },

  importLocalGgufToOllama(
    token: string,
    payload: {
      filename: string;
      modelName: string;
      systemPrompt?: string;
      numCtx?: number;
      temperature?: number;
    }
  ) {
    return requestJson<{
      ok: boolean;
      modelfile: string;
      modelfilePath: string;
      message: string;
    }>('/api/local-ai/hf/import-ollama', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Deep RAG Knowledge Vault: Streamed Indexing + Cited Q&A
  async streamRagIndex(
    token: string,
    folders: string[],
    onProgress: (frame: {
      status?: string;
      filesProcessed?: number;
      chunksCreated?: number;
      currentFile?: string;
      pct?: number;
      done?: boolean;
      ragStatus?: RagIndexStatus;
    }) => void
  ): Promise<RagIndexStatus | null> {
    const res = await fetch('/api/rag/index-stream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ folders }),
    });
    if (!res.ok || !res.body) {
      throw new ApiError('Failed to start RAG indexing stream.', res.status);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let finalStatus: RagIndexStatus | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx = buf.indexOf('\n\n');
      while (idx !== -1) {
        const block = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 2);
        idx = buf.indexOf('\n\n');
        for (const line of block.split('\n')) {
          if (line.startsWith('data:')) {
            try {
              const parsed = JSON.parse(line.slice(5).trim());
              onProgress(parsed);
              if (parsed.done && parsed.ragStatus) {
                finalStatus = parsed.ragStatus as RagIndexStatus;
              }
            } catch {
              // ignore
            }
          }
        }
      }
    }
    return finalStatus;
  },

  askRagKnowledgeVault(
    token: string,
    payload: { question: string; mode?: 'keyword' | 'semantic' }
  ) {
    return requestJson<RagCitedQaResponse>('/api/rag/ask', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Autonomous Agent Workflows with Live PowerShell Tool-Use Loop
  runAutonomousAgentWorkflow(
    token: string,
    payload: { goal: string; agentId: string; approveMutating?: boolean }
  ) {
    return requestJson<AutonomousAgentRunResult>('/api/agents/autonomous/run', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Windows System Suite (Updates & Drivers, Tweaker, Registry Backup/Maintenance, Gaming Optimizer)
  getWinSuiteEnv(token: string) {
    return requestJson<{ env: WinSuiteEnvProbe }>('/api/win-suite/env', token);
  },

  scanWinSuiteUpdates(token: string, query = '') {
    return requestJson<DriversUpdatesScanResult>(
      `/api/win-suite/updates?q=${encodeURIComponent(query)}`,
      token
    );
  },

  upgradeWinGetPackage(
    token: string,
    packageId: string,
    source: 'winget' | 'choco' | 'scoop' = 'winget'
  ) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      message: string;
      output: string;
    }>('/api/win-suite/updates/upgrade', token, {
      method: 'POST',
      body: JSON.stringify({ packageId, source }),
    });
  },

  backupWinSuiteDrivers(token: string) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      backupDir: string;
      exportedCount: number;
      message: string;
      script: string;
    }>('/api/win-suite/drivers/backup', token, {
      method: 'POST',
    });
  },

  getWinSuiteTweaks(token: string) {
    return requestJson<{ env: WinSuiteEnvProbe; tweaks: WinTweakItem[] }>(
      '/api/win-suite/tweaks',
      token
    );
  },

  applyWinSuiteTweak(
    token: string,
    payload: { tweakId: string; action: 'apply' | 'undo'; createRestorePoint?: boolean }
  ) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      snapshot: RegistryBackupSnapshot;
      message: string;
      script: string;
    }>('/api/win-suite/tweaks/apply', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getRegistryBackups(token: string) {
    return requestJson<{ snapshots: RegistryBackupSnapshot[] }>(
      '/api/win-suite/registry/backups',
      token
    );
  },

  createRegistryBackup(
    token: string,
    payload: { label: string; hives: string[]; createRestorePoint?: boolean }
  ) {
    return requestJson<{ snapshot: RegistryBackupSnapshot }>(
      '/api/win-suite/registry/backups',
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  restoreRegistryBackup(token: string, snapshotId: string) {
    return requestJson<{ ok: boolean; executedOnHost: boolean; message: string }>(
      '/api/win-suite/registry/restore',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ snapshotId }),
      }
    );
  },

  scanRegistryAudit(token: string) {
    return requestJson<{
      platform: string;
      findings: RegistryAuditFinding[];
      totalReclaimBytes: number;
      note?: string;
    }>('/api/win-suite/registry/audit', token);
  },

  cleanRegistryAudit(
    token: string,
    payload: { title: string; cleanScript: string; createRestorePoint?: boolean }
  ) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      snapshot: RegistryBackupSnapshot;
      message: string;
    }>('/api/win-suite/registry/clean', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getGamingOptimizerOverview(token: string) {
    return requestJson<GamingOptimizerOverview>('/api/win-suite/gaming', token);
  },

  applyGamingOptimizer(
    token: string,
    payload: {
      mode?: GamingProfileMode;
      settingId?: string;
      targetMode?: GamingProfileMode;
      createRestorePoint?: boolean;
    }
  ) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      snapshot: RegistryBackupSnapshot;
      message: string;
      script: string;
    }>('/api/win-suite/gaming/apply', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async downloadNvidiaNipProfile(token: string, mode: GamingProfileMode): Promise<Blob> {
    const res = await fetch(`/api/win-suite/gaming/nip?mode=${encodeURIComponent(mode)}`, {
      credentials: 'same-origin',
      headers: buildAuthHeaders(token),
    });
    if (!res.ok) {
      throw new ApiError('Failed to download .nip profile.', res.status);
    }
    return res.blob();
  },

  // Expanded PC Security & RDP Hardening Manager
  getPcHardeningPosture(token: string) {
    return requestJson<PcHardeningPosture>('/api/security/hardening', token);
  },

  applyPcHardening(
    token: string,
    payload: {
      rdpEnabled: boolean;
      nlaRequired: boolean;
      port: number;
      syncFirewall: boolean;
      disableSmbv1: boolean;
      disableLlmnr: boolean;
      enableDefenderRealtime: boolean;
      enableAsrRuleIds?: string[];
      createRestorePoint?: boolean;
    }
  ) {
    return requestJson<{
      ok: boolean;
      executedOnHost: boolean;
      snapshot: RegistryBackupSnapshot;
      message: string;
      script: string;
    }>('/api/security/hardening', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  logoffRdpSession(token: string, sessionId: number) {
    return requestJson<{ ok: boolean; executedOnHost: boolean; message: string }>(
      '/api/security/rdp/logoff',
      token,
      {
        method: 'POST',
        body: JSON.stringify({ sessionId }),
      }
    );
  },

  async downloadRegistryBackupScript(token: string, snapshotId: string): Promise<Blob> {
    const res = await fetch(
      `/api/win-suite/registry/backups/${encodeURIComponent(snapshotId)}/download`,
      {
        credentials: 'same-origin',
        headers: buildAuthHeaders(token),
      }
    );
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({})) as { error?: string };
      throw new ApiError(
        errBody.error || 'Failed to download registry rollback script.',
        res.status
      );
    }
    return res.blob();
  },

  // Unified Advanced AI Audit across all panels
  runPanelAiAudit(
    token: string,
    payload: {
      sectionId: string;
      sectionLabel: string;
      lens: PanelAiAuditLens;
      reasoningPreset?: ReasoningPreset;
      connectionId?: string;
      model?: string;
      focusPrompt?: string;
    }
  ) {
    return requestJson<PanelAiAuditResult>('/api/ai/panel-audit', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Network Server Fleet Management & Installable Client Agent
  getFleetServers(token: string) {
    return requestJson<{ servers: ManagedServerSummary[]; suggestedControllerUrl: string }>(
      '/api/fleet/servers',
      token
    );
  },

  createFleetServer(
    token: string,
    payload: { name: string; host: string; os?: ManagedServerOs; role?: string; tags?: string[] }
  ) {
    return requestJson<{ summary: ManagedServerSummary }>('/api/fleet/servers', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteFleetServer(token: string, serverId: string) {
    return requestJson<{ ok: boolean }>(`/api/fleet/servers/${encodeURIComponent(serverId)}`, token, {
      method: 'DELETE',
    });
  },

  rotateFleetServerToken(token: string, serverId: string) {
    return requestJson<{ summary: ManagedServerSummary }>(
      `/api/fleet/servers/${encodeURIComponent(serverId)}/rotate-token`,
      token,
      { method: 'POST' }
    );
  },

  getFleetServerInstaller(token: string, serverId: string, controllerUrl?: string) {
    const qs = controllerUrl ? `?controllerUrl=${encodeURIComponent(controllerUrl)}` : '';
    return requestJson<ServerInstallerBundleInfo>(
      `/api/fleet/servers/${encodeURIComponent(serverId)}/installer${qs}`,
      token
    );
  },

  async downloadFleetServerZip(
    token: string,
    serverId: string,
    controllerUrl?: string
  ): Promise<Blob> {
    const params = new URLSearchParams({ format: 'zip' });
    if (controllerUrl) params.set('controllerUrl', controllerUrl);
    const res = await fetch(
      `/api/fleet/servers/${encodeURIComponent(serverId)}/installer?${params.toString()}`,
      {
        credentials: 'same-origin',
        headers: buildAuthHeaders(token),
      }
    );
    if (!res.ok) {
      throw new ApiError('Failed to download client agent ZIP bundle.', res.status);
    }
    return res.blob();
  },

  queueFleetServerTask(
    token: string,
    serverId: string,
    payload: { command: string; label?: string }
  ) {
    return requestJson<{ task: ServerAgentTask; summary: ManagedServerSummary }>(
      `/api/fleet/servers/${encodeURIComponent(serverId)}/tasks`,
      token,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
};

