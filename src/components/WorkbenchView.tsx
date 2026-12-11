import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Send,
  ShieldAlert,
  Check,
  X,
  Trash2,
  CornerDownLeft,
  Copy,
  AlertTriangle,
  BookmarkPlus,
  Download,
  RefreshCw,
  Wifi,
  FileCode2,
  Plus,
  Square,
  ListChecks,
  MessageSquare,
  Search,
  Lock,
  Unlock,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatGeminiModelLabel, isConnectionVisibleInPickers } from '../lib/geminiModels';
import { evaluateCommandPolicy } from '../lib/policyEngine';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { parseAnsiSegments, stripAnsi, ansiTokenToClassName } from '../lib/ansiParser';
import type {
  AgentConfig,
  AiTaskPlan,
  ApiConnectionConfig,
  AppPermission,
  AttachedFileContext,
  DeckSettings,
  ExecutionMode,
  GeminiDiagnosticResult,
  GeminiMessage,
  GeminiModelId,
  PolicyEvaluation,
  SavedScript,
  ShellExecutionResult,
  SystemInfo,
  SystemMetrics,
} from '../types/moneydeck';

interface WorkbenchViewProps {
  token: string;
  systemInfo: SystemInfo | null;
  systemMetrics: SystemMetrics | null;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  agents: AgentConfig[];
  scripts: SavedScript[];
  connections: ApiConnectionConfig[];
  settings: DeckSettings;
  selectedAgentId: string;
  selectedConnectionId: string;
  selectedModel: GeminiModelId;
  activeCwd: string;
  attachedFile: AttachedFileContext | null;
  pendingMacro: SavedScript | null;
  pendingCommandDraft?: { command: string; label?: string } | null;
  pendingPromptText?: string | null;
  pendingWslTab?: { distro?: string; nonce: number } | null;
  history: ShellExecutionResult[];
  messages: GeminiMessage[];
  onHistoryChange: React.Dispatch<React.SetStateAction<ShellExecutionResult[]>>;
  onMessagesChange: React.Dispatch<React.SetStateAction<GeminiMessage[]>>;
  onSelectAgent: (id: string) => void;
  onSelectConnectionModel: (connectionId: string, model: GeminiModelId) => void;
  onResetCwd: () => void;
  onClearAttachedFile: () => void;
  onPendingMacroConsumed: () => void;
  onPendingCommandDraftConsumed?: () => void;
  onPendingPromptConsumed?: () => void;
  onPendingWslTabConsumed?: () => void;
  onModeChange: (mode: ExecutionMode) => Promise<void>;
  onSaveMacro: (command: string, suggestedName?: string) => Promise<void>;
  onRefreshMetrics: () => void;
  onAuditUpdated: () => void;
}

const FALLBACK_QUICK_COMMANDS: Array<{ id: string; label: string; command: string }> = [
  { id: 'q-sys', label: 'System Info', command: 'Get-ComputerInfo' },
  { id: 'q-ls', label: 'List Files', command: 'Get-ChildItem' },
  { id: 'q-ps', label: 'Processes', command: 'Get-Process' },
  { id: 'q-git', label: 'Git Status', command: 'git status' },
  { id: 'q-vol', label: 'Disk Volumes', command: 'Get-Volume' },
];

const RISK_STYLES: Record<string, string> = {
  'read-only': 'text-[#1E6F3C] dark:text-[#3FB950]',
  standard: 'text-[#1D4ED8] dark:text-[#58A6FF]',
  elevated: 'text-[#B45309] dark:text-[#D29922]',
  destructive: 'text-[#B91C1C] dark:text-[#F85149]',
};

const MODE_LABELS: Record<ExecutionMode, string> = {
  'safe-allowlist': 'Safe Allowlist',
  'approval-required': 'Approval Gate',
  'full-access': 'Full Access',
};

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function WorkbenchView({
  token,
  systemInfo,
  systemMetrics,
  executionMode,
  apps,
  agents,
  scripts,
  connections,
  settings,
  selectedAgentId,
  selectedConnectionId,
  selectedModel,
  activeCwd,
  attachedFile,
  pendingMacro,
  pendingCommandDraft,
  pendingPromptText,
  pendingWslTab,
  history,
  messages,
  onHistoryChange,
  onMessagesChange,
  onSelectAgent,
  onSelectConnectionModel,
  onResetCwd,
  onClearAttachedFile,
  onPendingMacroConsumed,
  onPendingCommandDraftConsumed,
  onPendingPromptConsumed,
  onPendingWslTabConsumed,
  onModeChange,
  onSaveMacro,
  onRefreshMetrics,
  onAuditUpdated,
}: WorkbenchViewProps) {
  const { mText, mPath } = usePrivacy();
  const { pushToast } = useToast();

  // Multi-tab terminals (PowerShell & WSL2 Bash) persisted in localStorage (tab labels only, never auth tokens)
  const [tabs, setTabs] = useState<
    Array<{ id: string; title: string; shellType: 'powershell' | 'wsl'; wslDistro?: string }>
  >(() => {
    try {
      const raw = window.localStorage.getItem('moneydeck_terminal_tabs');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.id === 'tab-1') {
          return parsed.slice(0, 6);
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [{ id: 'tab-1', title: 'PS #1', shellType: 'powershell' }];
  });
  const [activeTabId, setActiveTabId] = useState<string>('tab-1');
  const [extraTabHistories, setExtraTabHistories] = useState<
    Record<string, ShellExecutionResult[]>
  >({});

  // Persistent command history strings for Up/Down recall across refreshes
  const [savedCmdHistory, setSavedCmdHistory] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('moneydeck_cmd_history');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((c): c is string => typeof c === 'string').slice(-100);
        }
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });

  // Output search filter & auto-scroll lock
  const [outputSearch, setOutputSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    try {
      window.localStorage.setItem('moneydeck_terminal_tabs', JSON.stringify(tabs));
    } catch {
      // Ignore
    }
  }, [tabs]);

  useEffect(() => {
    try {
      window.localStorage.setItem('moneydeck_cmd_history', JSON.stringify(savedCmdHistory.slice(-100)));
    } catch {
      // Ignore
    }
  }, [savedCmdHistory]);

  // Active SSE live streaming state
  const [activeStream, setActiveStream] = useState<{
    tabId: string;
    jobId: string;
    command: string;
    stdout: string;
    stderr: string;
  } | null>(null);

  const [commandInput, setCommandInput] = useState('');
  const [commandHistoryIndex, setCommandHistoryIndex] = useState<number>(-1);
  const [running, setRunning] = useState(false);
  const [shellError, setShellError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    command: string;
    evaluation: PolicyEvaluation;
    actor: string;
  } | null>(null);

  // AI Copilot Chat vs Multi-Step Task Runner mode
  const [copilotMode, setCopilotMode] = useState<'chat' | 'planner'>('chat');
  const [planGoal, setPlanGoal] = useState('');
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [activePlan, setActivePlan] = useState<AiTaskPlan | null>(null);
  const [planStepStatus, setPlanStepStatus] = useState<
    Record<string, 'idle' | 'running' | 'done' | 'error'>
  >({});
  const [planError, setPlanError] = useState<string | null>(null);

  const [promptInput, setPromptInput] = useState('');
  const [includeTerminalContext, setIncludeTerminalContext] = useState(true);
  const [askingGemini, setAskingGemini] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Live API test & metrics polling state
  const [testingApi, setTestingApi] = useState(false);
  const [apiDiag, setApiDiag] = useState<GeminiDiagnosticResult | null>(null);
  const [autoPollMetrics, setAutoPollMetrics] = useState(false);

  const consoleEndRef = useRef<HTMLDivElement>(null);

  const activeHistory =
    activeTabId === 'tab-1' ? history : (extraTabHistories[activeTabId] ?? []);

  const filteredHistory = useMemo(() => {
    const q = outputSearch.trim().toLowerCase();
    if (!q) return activeHistory;
    return activeHistory.filter((entry) => {
      const cmd = entry.command.toLowerCase();
      const out = stripAnsi(entry.stdout || '').toLowerCase();
      const err = stripAnsi(entry.stderr || '').toLowerCase();
      return cmd.includes(q) || out.includes(q) || err.includes(q);
    });
  }, [activeHistory, outputSearch]);

  const recallList = useMemo(() => {
    const fromSession = activeHistory.map((h) => h.command);
    const merged = [...savedCmdHistory];
    for (const c of fromSession) {
      if (merged[merged.length - 1] !== c) merged.push(c);
    }
    return merged.slice(-100);
  }, [savedCmdHistory, activeHistory]);

  function renderAnsiLines(rawText: string) {
    const masked = mText(rawText);
    const segments = parseAnsiSegments(masked);
    return segments.map((seg, idx) => {
      const cls = ansiTokenToClassName(seg);
      return cls ? (
        <span key={idx} className={cls}>
          {seg.text}
        </span>
      ) : (
        <React.Fragment key={idx}>{seg.text}</React.Fragment>
      );
    });
  }

  const appendToTabHistory = (tabId: string, entry: ShellExecutionResult) => {
    if (tabId === 'tab-1') {
      onHistoryChange((prev) => [...prev, entry]);
    } else {
      setExtraTabHistories((prev) => ({
        ...prev,
        [tabId]: [...(prev[tabId] ?? []), entry],
      }));
    }
  };

  const clearActiveTabHistory = () => {
    if (activeTabId === 'tab-1') {
      onHistoryChange([]);
    } else {
      setExtraTabHistories((prev) => ({ ...prev, [activeTabId]: [] }));
    }
  };

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  function handleAddTab(shellType: 'powershell' | 'wsl' = 'powershell', wslDistro?: string) {
    if (tabs.length >= 6) return;
    const nextNum = tabs.length + 1;
    const newId = `tab-${Date.now()}-${nextNum}`;
    const title =
      shellType === 'wsl'
        ? wslDistro
          ? `WSL:${wslDistro}`
          : `WSL #${nextNum}`
        : `PS #${nextNum}`;
    setTabs((prev) => [...prev, { id: newId, title, shellType, wslDistro }]);
    setExtraTabHistories((prev) => ({ ...prev, [newId]: [] }));
    setActiveTabId(newId);
  }

  function handleCloseTab(id: string) {
    if (id === 'tab-1' || tabs.length <= 1) return;
    setTabs((prev) => prev.filter((t) => t.id !== id));
    setExtraTabHistories((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (activeTabId === id) setActiveTabId('tab-1');
  }

  const activeAgents = useMemo(() => agents.filter((a) => a.active), [agents]);
  const selectedAgent =
    activeAgents.find((a) => a.id === selectedAgentId) ?? activeAgents[0] ?? agents[0];

  const enabledConnections = useMemo(
    () => connections.filter(isConnectionVisibleInPickers),
    [connections]
  );

  const activeConnection =
    enabledConnections.find((c) => c.id === selectedConnectionId) ?? enabledConnections[0];

  const quickButtons = useMemo(() => {
    const pinned = scripts.filter((s) => s.pinned);
    if (pinned.length > 0) {
      return pinned.slice(0, 8).map((s) => ({
        id: s.id,
        label: s.name,
        command: s.command,
      }));
    }
    return FALLBACK_QUICK_COMMANDS;
  }, [scripts]);

  const liveEvaluation = useMemo(() => {
    if (!commandInput.trim()) return null;
    return evaluateCommandPolicy(commandInput, executionMode, apps, {
      customDenylist: settings.customDenylist,
      customAllowlist: settings.customAllowlist,
    });
  }, [commandInput, executionMode, apps, settings.customDenylist, settings.customAllowlist]);

  // Optional 10-second live metrics auto-refresh
  useEffect(() => {
    if (!autoPollMetrics) return;
    const timer = window.setInterval(() => {
      onRefreshMetrics();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [autoPollMetrics, onRefreshMetrics]);

  // Auto-run a macro sent from the Macros view
  useEffect(() => {
    if (!pendingMacro) return;
    const cmd = pendingMacro.command;
    const macroName = pendingMacro.name;
    onPendingMacroConsumed();
    runCommand(cmd, false, `Macro: ${macroName}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMacro]);

  // Load a command draft sent from Model Arena or Multi-Agent Pipelines into the prompt input (operator reviews before running)
  useEffect(() => {
    if (!pendingCommandDraft) return;
    setCommandInput(pendingCommandDraft.command);
    if (pendingCommandDraft.label) {
      setSavedNotice(`Loaded command from ${pendingCommandDraft.label} — review and click Run.`);
      setTimeout(() => setSavedNotice(null), 3500);
    }
    onPendingCommandDraftConsumed?.();
  }, [pendingCommandDraft, onPendingCommandDraftConsumed]);

  // Pre-fill a prompt sent from Prompt Templates in Agent Hub
  useEffect(() => {
    if (!pendingPromptText) return;
    setCopilotMode('chat');
    setPromptInput(pendingPromptText);
    onPendingPromptConsumed?.();
  }, [pendingPromptText, onPendingPromptConsumed]);

  // Open a WSL2 Bash tab requested from Virtualization view
  useEffect(() => {
    if (!pendingWslTab) return;
    handleAddTab('wsl', pendingWslTab.distro);
    onPendingWslTabConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingWslTab]);

  async function runCommand(
    cmd: string,
    approved = false,
    actor = 'Local Operator'
  ): Promise<ShellExecutionResult | null> {
    const trimmed = cmd.trim();
    if (!trimmed) return null;

    const targetTabId = activeTabId;
    const tabMeta = tabs.find((t) => t.id === targetTabId) ?? tabs[0];
    setShellError(null);
    setRunning(true);
    try {
      const res = await api.streamCommand(
        token,
        {
          command: trimmed,
          cwd: activeCwd || undefined,
          approved,
          actor,
          shellType: tabMeta?.shellType ?? 'powershell',
          wslDistro: tabMeta?.wslDistro,
        },
        {
          onStart: ({ jobId }) => {
            setPendingApproval(null);
            setActiveStream({
              tabId: targetTabId,
              jobId,
              command: trimmed,
              stdout: '',
              stderr: '',
            });
          },
          onChunk: ({ stream, text }) => {
            setActiveStream((prev) =>
              prev
                ? {
                    ...prev,
                    stdout: stream === 'stdout' ? prev.stdout + text : prev.stdout,
                    stderr: stream === 'stderr' ? prev.stderr + text : prev.stderr,
                  }
                : prev
            );
            if (autoScroll) {
              consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
            }
          },
          onDone: () => {
            setActiveStream(null);
          },
        }
      );

      if (res.requiresApproval && res.evaluation) {
        setPendingApproval({
          command: trimmed,
          evaluation: res.evaluation,
          actor,
        });
        return null;
      }

      if (res.result) {
        setPendingApproval(null);
        setActiveStream(null);
        appendToTabHistory(targetTabId, res.result);
        setSavedCmdHistory((prev) =>
          prev[prev.length - 1] === trimmed ? prev : [...prev.slice(-99), trimmed]
        );
        setCommandInput('');
        setCommandHistoryIndex(-1);
        onAuditUpdated();
        if (autoScroll) {
          setTimeout(() => {
            consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
          }, 40);
        }
        return res.result;
      }
      return null;
    } catch (err) {
      setPendingApproval(null);
      setActiveStream(null);
      if (err instanceof ApiError) {
        setShellError(err.message);
        onAuditUpdated();
      } else {
        setShellError('Command execution request failed.');
      }
      return null;
    } finally {
      setRunning(false);
    }
  }

  async function handleKillActiveStream() {
    if (!activeStream) return;
    try {
      await api.killStreamJob(token, activeStream.jobId);
    } catch {
      // Ignore if already completed
    }
  }

  async function handleGeneratePlan(e?: React.FormEvent) {
    e?.preventDefault();
    if (!planGoal.trim() || !selectedAgent || generatingPlan) return;
    setGeneratingPlan(true);
    setPlanError(null);
    setActivePlan(null);
    setPlanStepStatus({});
    try {
      const res = await api.generateAiPlan(token, {
        goal: planGoal.trim(),
        agentId: selectedAgent.id,
        connectionId: activeConnection?.id,
        model: selectedModel,
      });
      setActivePlan(res.plan);
      onAuditUpdated();
    } catch (err) {
      setPlanError(err instanceof ApiError ? err.message : 'Unable to generate runbook.');
    } finally {
      setGeneratingPlan(false);
    }
  }

  async function handleRunPlanStep(stepId: string, command: string) {
    setPlanStepStatus((prev) => ({ ...prev, [stepId]: 'running' }));
    const result = await runCommand(command, true, `Task Runner (${selectedAgent?.name ?? 'AI'})`);
    setPlanStepStatus((prev) => ({
      ...prev,
      [stepId]: result && result.exitCode === 0 ? 'done' : 'error',
    }));
  }

  async function handleCommandSubmit(e: React.FormEvent) {
    e.preventDefault();
    await runCommand(commandInput, false, 'Local Operator');
  }

  function handleCommandKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const isMultiLine = commandInput.includes('\n');

    // Submit on Ctrl/Cmd+Enter always, or plain Enter when single-line
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (!e.shiftKey && !isMultiLine))) {
      e.preventDefault();
      if (!running && commandInput.trim()) {
        void runCommand(commandInput, false, 'Local Operator');
      }
      return;
    }

    // Recall command history with Up/Down only when single-line
    if (isMultiLine || recallList.length === 0) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx =
        commandHistoryIndex === -1
          ? recallList.length - 1
          : Math.max(0, commandHistoryIndex - 1);
      setCommandHistoryIndex(nextIdx);
      setCommandInput(recallList[nextIdx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (commandHistoryIndex === -1) return;
      if (commandHistoryIndex >= recallList.length - 1) {
        setCommandHistoryIndex(-1);
        setCommandInput('');
      } else {
        const nextIdx = commandHistoryIndex + 1;
        setCommandHistoryIndex(nextIdx);
        setCommandInput(recallList[nextIdx] ?? '');
      }
    }
  }

  async function handleQuickSaveMacro(cmd: string, suggestedName?: string) {
    try {
      await onSaveMacro(cmd, suggestedName);
      setSavedNotice(`Saved macro: ${suggestedName || cmd.slice(0, 32)}`);
      setTimeout(() => setSavedNotice(null), 2200);
    } catch {
      setShellError('Unable to save command as a macro.');
    }
  }

  async function handleTestGeminiApi() {
    if (testingApi) return;
    setTestingApi(true);
    try {
      const diag = await api.testGeminiConnection(token, selectedModel, activeConnection?.id);
      setApiDiag(diag);
    } catch (err) {
      setApiDiag({
        ok: false,
        model: selectedModel,
        latencyMs: 0,
        statusCode: 500,
        message: err instanceof ApiError ? err.message : 'Diagnostics request failed.',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setTestingApi(false);
    }
  }

  async function handleAskGemini(customPrompt?: string) {
    const text = (customPrompt ?? promptInput).trim();
    if (!text || !selectedAgent || askingGemini) return;

    const userMsg: GeminiMessage = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      agentId: selectedAgent.id,
      agentName: selectedAgent.name,
      content: text,
      timestamp: new Date().toISOString(),
    };
    onMessagesChange((prev) => [...prev, userMsg]);
    if (!customPrompt) setPromptInput('');
    setAskingGemini(true);

    const lastResult = activeHistory[activeHistory.length - 1];
    const terminalContext =
      includeTerminalContext && lastResult
        ? `Command: ${lastResult.command}\nExit Code: ${lastResult.exitCode}\nStdout:\n${lastResult.stdout.slice(0, 1800)}\nStderr:\n${lastResult.stderr.slice(0, 600)}`
        : undefined;

    const fileContext = attachedFile
      ? `File: ${attachedFile.relativePath}\n---\n${attachedFile.content.slice(0, 5500)}`
      : undefined;

    try {
      const res = await api.askGemini(token, {
        prompt: text,
        agentId: selectedAgent.id,
        connectionId: activeConnection?.id,
        model: selectedModel,
        terminalContext,
        fileContext,
      });
      const assistantMsg: GeminiMessage = {
        id: `msg-${Date.now()}-a`,
        role: 'assistant',
        agentId: res.agentId,
        agentName: res.agentName,
        connectionName: res.connectionName,
        modelUsed: res.modelUsed,
        content: res.answer,
        proposedCommand: res.proposedCommand,
        commandRationale: res.commandRationale,
        riskHint: res.riskHint,
        timestamp: new Date().toISOString(),
      };
      onMessagesChange((prev) => [...prev, assistantMsg]);
      onAuditUpdated();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : 'Unable to reach the Gemini server route.';
      onMessagesChange((prev) => [
        ...prev,
        {
          id: `msg-${Date.now()}-err`,
          role: 'assistant',
          agentId: selectedAgent.id,
          agentName: selectedAgent.name,
          content: message,
          timestamp: new Date().toISOString(),
          error: true,
        },
      ]);
    } finally {
      setAskingGemini(false);
    }
  }

  function handleExportChatMarkdown() {
    if (messages.length === 0) return;
    const lines = [
      '# MoneyDeck Gemini Session Transcript',
      `Exported: ${new Date().toISOString()}`,
      '',
      ...messages.flatMap((m) => [
        `## ${m.role === 'user' ? 'Operator' : m.agentName} (${new Date(m.timestamp).toLocaleTimeString()})`,
        m.content,
        ...(m.proposedCommand ? ['', '```powershell', m.proposedCommand, '```'] : []),
        '',
      ]),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'moneydeck-copilot-chat.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function handleCopyText(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Compact Live Host & Workspace Health Strip */}
      <section
        aria-label="Local host health metrics"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px]"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#475569] dark:text-[#8B98A5] tabular-nums">
          <span>
            Host:{' '}
            <strong className="text-[#111820] dark:text-[#E6EDF3]">
              {systemMetrics?.hostname ?? systemInfo?.hostname ?? 'local'}
            </strong>
          </span>
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span>
            RAM:{' '}
            <strong className="text-[#111820] dark:text-[#E6EDF3]">
              {systemMetrics
                ? `${systemMetrics.usedMemoryPct}% (${systemMetrics.freeMemoryGb} GB free / ${systemMetrics.totalMemoryGb} GB)`
                : 'loading'}
            </strong>
          </span>
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span>
            CPU:{' '}
            <strong className="text-[#111820] dark:text-[#E6EDF3]">
              {systemMetrics ? `${systemMetrics.cpuCount} cores` : '—'}
            </strong>
          </span>
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span>
            Service Uptime:{' '}
            <strong className="text-[#1E6F3C] dark:text-[#3FB950]">
              {systemMetrics ? formatUptime(systemMetrics.processUptimeSeconds) : '—'}
            </strong>
          </span>
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span>
            Node RSS:{' '}
            <strong className="text-[#111820] dark:text-[#E6EDF3]">
              {systemMetrics ? `${systemMetrics.processRssMb} MB` : '—'}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#475569] dark:text-[#8B98A5] whitespace-nowrap">
            <input
              type="checkbox"
              checked={autoPollMetrics}
              onChange={(e) => setAutoPollMetrics(e.target.checked)}
              className="accent-[#1E6F3C] dark:accent-[#3FB950]"
            />
            <span>Auto 10s</span>
          </label>
          <button
            type="button"
            onClick={onRefreshMetrics}
            aria-label="Refresh live host metrics"
            className="inline-flex items-center gap-1 px-2 py-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 xl:items-stretch">
        {/* Left 7 cols: Linux TUI PowerShell Pane */}
        <section className="xl:col-span-7 flex flex-col bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          {/* Pane Titlebar */}
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                PowerShell Console
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-[#475569] dark:text-[#8B98A5] truncate">
                <span className="truncate">
                  {mPath(
                    `${systemInfo?.workspaceRoot ?? 'workspace'}${
                      activeCwd ? `\\${activeCwd.replace(/\//g, '\\')}` : ''
                    }`
                  )}
                </span>
                {activeCwd && (
                  <button
                    type="button"
                    onClick={onResetCwd}
                    className="text-[#1D4ED8] dark:text-[#58A6FF] hover:underline shrink-0"
                  >
                    (reset root)
                  </button>
                )}
                <span aria-hidden="true">·</span>
                <span className="shrink-0">
                  {systemInfo?.isWindowsHost && systemInfo?.localPowerShellEnabled
                    ? 'native pwsh.exe'
                    : 'windows bridge'}
                </span>
              </div>
            </div>

            <div
              className="flex items-center border border-[#CBD2D9] dark:border-[#263038] bg-[#F4F5F2] dark:bg-[#0A0D0F] tui-pane shrink-0"
              role="group"
              aria-label="Execution security mode"
            >
              {(['safe-allowlist', 'approval-required', 'full-access'] as ExecutionMode[]).map(
                (mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onModeChange(mode)}
                    className={`px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 border-r last:border-r-0 border-[#CBD2D9] dark:border-[#263038] ${
                      executionMode === mode
                        ? mode === 'full-access'
                          ? 'bg-[#B45309] dark:bg-[#D29922] text-white dark:text-[#0A0D0F] font-semibold'
                          : 'bg-[#0284C7] text-white dark:bg-[#238636] dark:text-white font-semibold'
                        : 'text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]'
                    }`}
                  >
                    {MODE_LABELS[mode]}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Multi-Tab PowerShell Bar */}
          <div className="px-4 py-1.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F1F3EF] dark:bg-[#0B0F13] flex items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] tui-pane border shrink-0 ${
                    isActive
                      ? 'border-[#38BDF8] bg-[#E0F2FE] text-[#0369A1] dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                      : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]'
                  }`}
                >
                  <button type="button" onClick={() => setActiveTabId(tab.id)}>
                    {tab.title}
                  </button>
                  {tab.id !== 'tab-1' && (
                    <button
                      type="button"
                      onClick={() => handleCloseTab(tab.id)}
                      aria-label={`Close ${tab.title}`}
                      className="opacity-70 hover:opacity-100"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              );
            })}
            {tabs.length < 6 && (
              <>
                <button
                  type="button"
                  onClick={() => handleAddTab('powershell')}
                  aria-label="Open new PowerShell tab"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-dashed border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#3FB950] hover:text-[#3FB950] shrink-0"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  <span>PS Tab</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAddTab('wsl')}
                  aria-label="Open new WSL2 Bash tab"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-dashed border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#58A6FF] hover:text-[#58A6FF] shrink-0"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  <span>WSL Tab</span>
                </button>
              </>
            )}
          </div>

          {/* Quick Run / Pinned Macros Strip */}
          <div className="px-4 py-2 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1">
              <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5] whitespace-nowrap shrink-0 mr-1">
                Quick:
              </span>
              {quickButtons.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => runCommand(item.command)}
                  disabled={running}
                  className="px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#C9D1D9] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] hover:text-[#1E6F3C] dark:hover:text-[#3FB950] transition-colors whitespace-nowrap shrink-0"
                >
                  {item.label}
                </button>
              ))}
            </div>
            {activeHistory.length > 0 && (
              <button
                type="button"
                onClick={clearActiveTabHistory}
                aria-label="Clear active console tab history"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#64748B] dark:text-[#8B98A5] hover:text-[#B91C1C] dark:hover:text-[#F85149] whitespace-nowrap shrink-0 border-l border-[#CBD2D9] dark:border-[#263038] pl-2.5"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {savedNotice && (
            <div className="px-4 py-1.5 bg-[#ECFDF5] dark:bg-[#0F2417] border-b border-[#A7F3D0] dark:border-[#3FB950]/50 text-[11px] text-[#1E6F3C] dark:text-[#3FB950] flex items-center gap-1.5">
              <Check className="w-3 h-3" aria-hidden="true" />
              <span>{savedNotice}</span>
            </div>
          )}

          {/* Terminal Output Search & Auto-Scroll Controls */}
          <div className="px-4 py-1.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F1F3EF] dark:bg-[#0B0F13] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="relative flex-1 min-w-[160px] max-w-xs">
              <Search
                className="w-3 h-3 text-[#64748B] absolute left-2 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <label htmlFor="workbench-output-search" className="sr-only">
                Search terminal output
              </label>
              <input
                id="workbench-output-search"
                type="text"
                value={outputSearch}
                onChange={(e) => setOutputSearch(e.target.value)}
                placeholder="Search console output..."
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] pl-7 pr-6 py-0.5 text-[11px] text-[#111820] dark:text-[#E6EDF3]"
              />
              {outputSearch && (
                <button
                  type="button"
                  onClick={() => setOutputSearch('')}
                  aria-label="Clear console output search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#111820] dark:hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {outputSearch && (
                <span className="text-[10px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                  {filteredHistory.length}/{activeHistory.length} matches
                </span>
              )}
              <button
                type="button"
                onClick={() => setAutoScroll((s) => !s)}
                aria-pressed={!autoScroll}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] tui-pane border whitespace-nowrap ${
                  !autoScroll
                    ? 'border-[#B45309] bg-[#FFFBEB] text-[#B45309] dark:border-[#FF8A00] dark:bg-[#1E140A] dark:text-[#FF8A00] font-semibold'
                    : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                }`}
              >
                {autoScroll ? (
                  <Unlock className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <Lock className="w-3 h-3" aria-hidden="true" />
                )}
                <span>{autoScroll ? 'Auto-Scroll: ON' : 'Scroll Locked'}</span>
              </button>
            </div>
          </div>

          {/* Terminal Output Well (honors terminal fontSizePx, lineWrap, and ANSI SGR colors) */}
          <div
            style={{ fontSize: `${settings.terminal.fontSizePx}px` }}
            className="bg-[#07090B] text-[#E6EDF3] font-mono leading-relaxed p-4 flex-1 min-h-[420px] max-h-[550px] overflow-y-auto console-scroll"
            aria-live="polite"
            data-testid="powershell-output"
          >
            {activeHistory.length === 0 && !(activeStream && activeStream.tabId === activeTabId) ? (
              <div className="h-full flex flex-col justify-center text-[#8B98A5] space-y-2.5 max-w-lg">
                <p className="text-[#3FB950] font-semibold">
                  MoneyDeck PowerShell TTY Ready · Live SSE Streaming &amp; ANSI Colors
                </p>
                <p>
                  Run a pinned macro above, open parallel tabs, or type a PowerShell command below. Use Up/Down arrow keys to recall persistent command history.
                </p>
                <p className="text-[#6E7B88]">
                  Try: <span className="text-[#E6EDF3]">Get-Volume</span>,{' '}
                  <span className="text-[#E6EDF3]">Get-ChildItem</span>, or{' '}
                  <span className="text-[#E6EDF3]">npm run lint</span> to test the Approval Gate.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {filteredHistory.length === 0 && outputSearch && (
                  <p className="text-xs text-[#8B98A5] py-4">
                    No command blocks match &ldquo;{outputSearch}&rdquo;.
                  </p>
                )}
                {filteredHistory.map((entry) => (
                  <div
                    key={entry.id}
                    className="border-b border-[#1E262E] pb-3.5 last:border-b-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[#3FB950] select-none font-semibold">PS&gt;</span>
                        <span className="text-[#E6EDF3] font-medium break-all">{mText(entry.command)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#8B98A5] tabular-nums">
                        <span>{entry.actor}</span>
                        <span aria-hidden="true">·</span>
                        <span className={entry.exitCode === 0 ? 'text-[#3FB950]' : 'text-[#F85149]'}>
                          exit {entry.exitCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{entry.durationMs} ms</span>
                        {entry.stdout && (
                          <button
                            type="button"
                            onClick={() => {
                              handleCopyText(`stdout-${entry.id}`, stripAnsi(entry.stdout));
                              pushToast('Copied clean stdout (ANSI stripped).', 'success');
                            }}
                            className="inline-flex items-center gap-1 text-[#C9D1D9] hover:text-white"
                          >
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            <span>{copiedId === `stdout-${entry.id}` ? 'Copied' : 'Copy stdout'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleQuickSaveMacro(entry.command)}
                          className="text-[#3FB950] hover:underline"
                        >
                          Save Macro
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCopilotMode('chat');
                            handleAskGemini(
                              `Explain this PowerShell output and suggest the best next step:\nCommand: ${entry.command}\nExit Code: ${entry.exitCode}`
                            );
                          }}
                          className="text-[#58A6FF] hover:underline"
                        >
                          Explain
                        </button>
                      </div>
                    </div>

                    {entry.stdout && (
                      <pre
                        className={`${
                          settings.terminal.lineWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        } text-[#C9D1D9] mt-1 overflow-x-auto`}
                      >
                        {renderAnsiLines(entry.stdout)}
                      </pre>
                    )}
                    {entry.stderr && (
                      <pre
                        className={`${
                          settings.terminal.lineWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        } text-[#F85149] mt-1 overflow-x-auto`}
                      >
                        {renderAnsiLines(entry.stderr)}
                      </pre>
                    )}
                  </div>
                ))}

                {activeStream && activeStream.tabId === activeTabId && (
                  <div className="border-t border-[#1E262E] pt-3 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#3FB950] font-semibold">
                        PS&gt; {mText(activeStream.command)}
                      </span>
                      <span className="text-[#D29922]">streaming live...</span>
                    </div>
                    {activeStream.stdout && (
                      <pre
                        className={`${
                          settings.terminal.lineWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        } text-[#C9D1D9] overflow-x-auto`}
                      >
                        {renderAnsiLines(activeStream.stdout)}
                      </pre>
                    )}
                    {activeStream.stderr && (
                      <pre
                        className={`${
                          settings.terminal.lineWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        } text-[#F85149] overflow-x-auto`}
                      >
                        {renderAnsiLines(activeStream.stderr)}
                      </pre>
                    )}
                  </div>
                )}

                <div ref={consoleEndRef} />
              </div>
            )}
          </div>

          {/* Inline Approval Gate */}
          {pendingApproval && (
            <div
              role="region"
              aria-label="Command approval gate"
              className="p-4 bg-[#FFFBEB] dark:bg-[#221A0B] border-t border-[#F59E0B] dark:border-[#D29922] space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  className="w-4 h-4 text-[#B45309] dark:text-[#D29922] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Approval Required · {pendingApproval.evaluation.riskTier}
                    {pendingApproval.evaluation.matchedAppName
                      ? ` · ${pendingApproval.evaluation.matchedAppName}`
                      : ''}
                  </p>
                  <p className="text-xs text-[#111820] dark:text-[#E6EDF3] bg-white dark:bg-[#07090B] border border-[#F59E0B]/60 dark:border-[#D29922]/60 tui-pane px-2.5 py-1.5 break-all">
                    {pendingApproval.command}
                  </p>
                  <ul className="text-[11px] text-[#475569] dark:text-[#C9D1D9] space-y-0.5 list-disc pl-4">
                    {pendingApproval.evaluation.reasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingApproval(null)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() =>
                    runCommand(pendingApproval.command, true, pendingApproval.actor)
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#B45309] dark:border-[#D29922] bg-[#B45309] dark:bg-[#D29922] text-white dark:text-[#0A0D0F] whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Approve &amp; Run</span>
                </button>
              </div>
            </div>
          )}

          {/* Blocked / Error banner */}
          {shellError && (
            <div
              role="alert"
              className="px-4 py-2.5 bg-[#FEF2F2] dark:bg-[#2A1215] border-t border-[#FECACA] dark:border-[#F85149]/60 flex items-center justify-between gap-3 text-xs text-[#B91C1C] dark:text-[#F85149]"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{shellError}</span>
              </div>
              <button
                type="button"
                onClick={() => setShellError(null)}
                aria-label="Dismiss command error"
                className="underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Command Input Prompt */}
          <form
            onSubmit={handleCommandSubmit}
            className="p-3.5 border-t border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] space-y-2"
          >
            <div className="flex items-start gap-2">
              <label htmlFor="powershell-command-input" className="sr-only">
                PowerShell command
              </label>
              <div className="relative flex-1">
                <span
                  aria-hidden="true"
                  className={`absolute left-3 top-2.5 z-10 pointer-events-none text-xs font-bold select-none ${
                    activeTab?.shellType === 'wsl'
                      ? 'text-[#0284C7] dark:text-[#58A6FF]'
                      : 'text-[#0284C7] dark:text-[#3FB950]'
                  }`}
                >
                  {activeTab?.shellType === 'wsl' ? 'wsl$' : 'PS>'}
                </span>
                <textarea
                  id="powershell-command-input"
                  rows={Math.min(8, Math.max(1, commandInput.split('\n').length))}
                  value={commandInput}
                  onChange={(e) => {
                    setCommandInput(e.target.value);
                    setCommandHistoryIndex(-1);
                  }}
                  onKeyDown={handleCommandKeyDown}
                  placeholder={
                    activeTab?.shellType === 'wsl'
                      ? 'WSL2 Bash command (e.g. uname -a, ls -la)...'
                      : 'PowerShell command or script (Ctrl+Enter to run)...'
                  }
                  className="w-full tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] pl-12 pr-3 py-2 text-xs leading-relaxed text-[#0F172A] dark:text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#0284C7] dark:focus:border-[#3FB950] resize-y console-scroll"
                />
              </div>
              {activeStream ? (
                <button
                  type="button"
                  onClick={handleKillActiveStream}
                  className="inline-flex items-center gap-1.5 tui-pane border border-[#F85149] bg-[#B91C1C] dark:bg-[#DA3633] text-white text-xs font-semibold px-3.5 py-2 whitespace-nowrap shrink-0"
                >
                  <Square className="w-3 h-3" aria-hidden="true" />
                  <span>Stop / Kill</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={running || !commandInput.trim()}
                  className="inline-flex items-center gap-1.5 tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] hover:opacity-90 disabled:opacity-45 text-white text-xs font-semibold px-3.5 py-2 transition-opacity whitespace-nowrap shrink-0"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>{running ? 'Running' : 'Run Command'}</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#8B98A5] min-h-[16px]">
              {liveEvaluation ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`font-semibold ${RISK_STYLES[liveEvaluation.riskTier]}`}>
                    risk: {liveEvaluation.riskTier}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    policy:{' '}
                    {liveEvaluation.decision === 'allow'
                      ? 'permitted'
                      : liveEvaluation.decision === 'require-approval'
                        ? 'approval required'
                        : 'blocked'}
                  </span>
                  {liveEvaluation.matchedAppName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>app: {liveEvaluation.matchedAppName}</span>
                    </>
                  )}
                </div>
              ) : (
                <span>
                  mode: {MODE_LABELS[executionMode]} · Up/Down recalls command history · logged to audit ledger
                </span>
              )}
            </div>
          </form>
        </section>

        {/* Right 5 cols: Linux TUI Gemini Copilot Pane */}
        <section className="xl:col-span-5 flex flex-col bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  AI Copilot
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate">
                  {activeConnection ? `${activeConnection.name} · server-side` : 'server-side'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestGeminiApi}
                disabled={testingApi}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Wifi className="w-3 h-3" aria-hidden="true" />
                <span>{testingApi ? 'Testing...' : 'Test API'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <label htmlFor="workbench-model-select" className="sr-only">
                AI provider and model
              </label>
              <select
                id="workbench-model-select"
                value={`${activeConnection?.id ?? 'conn-gemini'}::${selectedModel}`}
                onChange={(e) => {
                  const [connId, mod] = e.target.value.split('::');
                  if (connId && mod) {
                    onSelectConnectionModel(connId, mod);
                  }
                }}
                className="w-full min-w-0 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] px-2 py-1 text-[11px] font-medium text-[#111820] dark:text-[#E6EDF3] focus:outline-none focus:border-[#58A6FF]"
              >
                {enabledConnections.length > 0 ? (
                  enabledConnections.map((conn) => (
                    <optgroup key={conn.id} label={conn.name}>
                      {conn.models.map((modelId) => (
                        <option key={`${conn.id}::${modelId}`} value={`${conn.id}::${modelId}`}>
                          {conn.provider === 'gemini' ? formatGeminiModelLabel(modelId) : modelId}
                        </option>
                      ))}
                    </optgroup>
                  ))
                ) : (
                  <option value="">No active AI provider (configure setup or enable Ollama)</option>
                )}
              </select>

              <label htmlFor="workbench-agent-select" className="sr-only">
                Active agent
              </label>
              <select
                id="workbench-agent-select"
                value={selectedAgent?.id ?? ''}
                onChange={(e) => onSelectAgent(e.target.value)}
                className="w-full min-w-0 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] px-2 py-1 text-[11px] font-medium text-[#111820] dark:text-[#E6EDF3] focus:outline-none focus:border-[#58A6FF]"
              >
                {activeAgents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live API Test Result Banner */}
          {apiDiag && (
            <div
              role="status"
              className={`px-4 py-2 border-b text-[11px] flex items-center justify-between gap-2 ${
                apiDiag.ok
                  ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#A7F3D0] dark:border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                  : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#FECACA] dark:border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
              }`}
            >
              <span className="min-w-0 break-words">
                [{apiDiag.ok ? 'OK' : `HTTP ${apiDiag.statusCode}`}] {apiDiag.message}
              </span>
              <button
                type="button"
                onClick={() => setApiDiag(null)}
                aria-label="Dismiss API test result"
                className="underline shrink-0"
              >
                Close
              </button>
            </div>
          )}

          {/* Copilot Mode Switcher (Chat | Multi-Step Task Runner) */}
          <div className="px-4 py-1.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F1F3EF] dark:bg-[#0B0F13] flex items-center justify-between gap-2 text-[11px]">
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCopilotMode('chat')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 tui-pane border ${
                  copilotMode === 'chat'
                    ? 'border-[#38BDF8] bg-[#E0F2FE] text-[#0369A1] dark:border-[#58A6FF] dark:bg-[#161D24] dark:text-[#58A6FF] font-semibold'
                    : 'border-transparent text-[#475569] dark:text-[#8B98A5]'
                }`}
              >
                <MessageSquare className="w-3 h-3" aria-hidden="true" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setCopilotMode('planner')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 tui-pane border ${
                  copilotMode === 'planner'
                    ? 'border-[#38BDF8] bg-[#E0F2FE] text-[#0369A1] dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                    : 'border-transparent text-[#475569] dark:text-[#8B98A5]'
                }`}
              >
                <ListChecks className="w-3 h-3" aria-hidden="true" />
                <span>Task Runner</span>
              </button>
            </div>
            <span className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
              Depth: {settings.ai.reasoningPreset}
            </span>
          </div>

          {copilotMode === 'planner' ? (
            <>
              <div className="p-4 flex-1 min-h-[400px] max-h-[550px] overflow-y-auto console-scroll space-y-3 bg-[#FAFBF9] dark:bg-[#0B0F13]">
                {planError && (
                  <div
                    role="alert"
                    className="p-3 tui-pane border border-[#F85149]/60 bg-[#FEF2F2] dark:bg-[#2A1215] text-xs text-[#B91C1C] dark:text-[#F85149]"
                  >
                    {planError}
                  </div>
                )}

                {!activePlan ? (
                  <div className="space-y-3 text-xs text-[#475569] dark:text-[#8B98A5]">
                    <p className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      AI Multi-Step Task Runner (Plan → Approve → Execute)
                    </p>
                    <p className="text-[11px] leading-relaxed">
                      Describe an operational goal below. Your active AI agent will build a numbered PowerShell runbook that you can inspect and approve step-by-step in the live console.
                    </p>
                    <div className="space-y-1.5">
                      {[
                        'Audit drive X: space, Node runtime, and Git workspace health',
                        'Verify IIS site bindings, local port 3000 listener, and MoneyDeck health',
                      ].map((sampleGoal) => (
                        <button
                          key={sampleGoal}
                          type="button"
                          onClick={() => setPlanGoal(sampleGoal)}
                          className="w-full text-left px-3 py-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] hover:border-[#3FB950] text-[11px] text-[#111820] dark:text-[#C9D1D9]"
                        >
                          {sampleGoal}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold text-[#1E6F3C] dark:text-[#3FB950]">
                          Runbook Ready ({activePlan.steps.length} steps)
                        </span>
                        <span className="text-[#64748B] tabular-nums">
                          {activePlan.connectionName} · {activePlan.latencyMs} ms
                        </span>
                      </div>
                      <p className="text-xs text-[#111820] dark:text-[#E6EDF3]">
                        {activePlan.summary}
                      </p>
                    </div>

                    {activePlan.steps.map((step, idx) => {
                      const st = planStepStatus[step.id] ?? 'idle';
                      return (
                        <div
                          key={step.id}
                          className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-[#111820] dark:text-[#E6EDF3]">
                              {idx + 1}. {step.title}
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                st === 'done'
                                  ? 'text-[#3FB950]'
                                  : st === 'error'
                                    ? 'text-[#F85149]'
                                    : RISK_STYLES[step.riskHint]
                              }`}
                            >
                              {st === 'done'
                                ? 'Completed'
                                : st === 'running'
                                  ? 'Running...'
                                  : st === 'error'
                                    ? 'Error'
                                    : step.riskHint}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                            {step.rationale}
                          </p>
                          <code className="block tui-pane border border-[#263038] bg-[#07090B] px-2.5 py-1.5 text-[11px] text-[#3FB950] break-all">
                            {step.command}
                          </code>
                          <div className="flex items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setCommandInput(step.command)}
                              className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
                            >
                              Load
                            </button>
                            <button
                              type="button"
                              disabled={running || st === 'running'}
                              onClick={() => handleRunPlanStep(step.id, step.command)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                            >
                              <Play className="w-3 h-3" aria-hidden="true" />
                              <span>{st === 'done' ? 'Re-Run Step' : 'Approve & Run Step'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <form
                onSubmit={handleGeneratePlan}
                className="p-3.5 border-t border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
              >
                <div className="flex items-center gap-2">
                  <label htmlFor="task-goal-input" className="sr-only">
                    Multi-step task goal
                  </label>
                  <input
                    id="task-goal-input"
                    type="text"
                    value={planGoal}
                    onChange={(e) => setPlanGoal(e.target.value)}
                    placeholder="Describe multi-step goal to generate PowerShell runbook..."
                    className="flex-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs text-[#111820] dark:text-[#E6EDF3]"
                  />
                  <button
                    type="submit"
                    disabled={generatingPlan || !planGoal.trim()}
                    className="inline-flex items-center gap-1.5 tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white text-xs font-semibold px-3.5 py-2 disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{generatingPlan ? 'Planning...' : 'Plan'}</span>
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
          {/* Agent Context & Chat Tools Strip */}
          {selectedAgent && (
            <div className="px-4 py-2 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] text-[11px] text-[#475569] dark:text-[#8B98A5] flex items-center justify-between gap-2">
              <span className="truncate">{selectedAgent.role}</span>
              <div className="flex items-center gap-2.5 shrink-0">
                <label className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer text-[#111820] dark:text-[#C9D1D9]">
                  <input
                    type="checkbox"
                    checked={includeTerminalContext}
                    onChange={(e) => setIncludeTerminalContext(e.target.checked)}
                    className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <span>Share output</span>
                </label>
                {messages.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportChatMarkdown}
                      aria-label="Export Copilot conversation as Markdown"
                      className="inline-flex items-center gap-1 text-[#1D4ED8] dark:text-[#58A6FF] hover:underline whitespace-nowrap"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      <span>Export</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onMessagesChange([])}
                      aria-label="Clear Copilot conversation"
                      className="text-[#64748B] dark:text-[#8B98A5] hover:text-[#B91C1C] dark:hover:text-[#F85149] whitespace-nowrap"
                    >
                      Clear
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Attached Workspace File Context Banner */}
          {attachedFile && (
            <div className="px-4 py-1.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#FFFBEB] dark:bg-[#140F0A] text-[11px] text-[#B45309] dark:text-[#FF8A00] flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 truncate">
                <FileCode2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Attached file: {attachedFile.relativePath}</span>
              </span>
              <button
                type="button"
                onClick={onClearAttachedFile}
                aria-label="Remove attached workspace file"
                className="underline shrink-0"
              >
                Remove
              </button>
            </div>
          )}

          {/* Conversation Feed */}
          <div className="p-4 flex-1 min-h-[400px] max-h-[550px] overflow-y-auto console-scroll space-y-4 bg-[#FAFBF9] dark:bg-[#0B0F13]">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col justify-center space-y-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#111820] dark:text-[#E6EDF3]">
                    Ask Gemini for PowerShell scripts, code debugging, or system checks
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] leading-relaxed">
                    Proposed commands appear as inspectable snippets—load into the console, save as a reusable macro, or run through the security gate.
                  </p>
                </div>
                <div className="space-y-2">
                  {[
                    'Write a PowerShell command to check free space on drive X:',
                    'Check my Git repository status and explain uncommitted files',
                    'Show how to find which process is listening on port 3000 on Windows',
                  ].map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => handleAskGemini(starter)}
                      className="w-full text-left px-3 py-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] hover:border-[#1D4ED8] dark:hover:border-[#58A6FF] text-xs text-[#111820] dark:text-[#C9D1D9] transition-colors"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                    <span
                      className={`font-semibold ${
                        msg.role === 'user'
                          ? 'text-[#1D4ED8] dark:text-[#58A6FF]'
                          : 'text-[#1E6F3C] dark:text-[#3FB950]'
                      }`}
                    >
                      {msg.role === 'user' ? 'operator' : msg.agentName}
                      {msg.connectionName ? ` · ${msg.connectionName}` : ''}
                      {msg.modelUsed ? ` · ${msg.modelUsed}` : ''}
                    </span>
                    <span className="tabular-nums">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <div
                    className={`tui-pane px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap border ${
                      msg.role === 'user'
                        ? 'bg-white dark:bg-[#161D24] border-[#CBD2D9] dark:border-[#303B46] text-[#111820] dark:text-[#E6EDF3]'
                        : msg.error
                          ? 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#FECACA] dark:border-[#F85149]/60 text-[#B91C1C] dark:text-[#F85149]'
                          : 'bg-white dark:bg-[#101418] border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#C9D1D9]'
                    }`}
                  >
                    {msg.content}
                  </div>

                  {msg.proposedCommand && (
                    <div className="tui-pane border border-[#263038] bg-[#07090B] text-[#E6EDF3] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#8B98A5]">
                        <span>proposed · {msg.riskHint ?? 'standard'}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyText(msg.id, msg.proposedCommand!)}
                          aria-label="Copy proposed command"
                          className="inline-flex items-center gap-1 text-[#C9D1D9] hover:text-white"
                        >
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                      <code className="block text-xs text-[#3FB950] break-all">
                        {msg.proposedCommand}
                      </code>
                      {msg.commandRationale && (
                        <p className="text-[11px] text-[#8B98A5]">{msg.commandRationale}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setCommandInput(msg.proposedCommand!)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#303B46] text-[#E6EDF3] hover:bg-[#161D24] whitespace-nowrap"
                        >
                          <CornerDownLeft className="w-3 h-3" aria-hidden="true" />
                          <span>Load</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickSaveMacro(
                              msg.proposedCommand!,
                              msg.commandRationale?.slice(0, 40)
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#303B46] text-[#C9D1D9] hover:border-[#3FB950] hover:text-[#3FB950] whitespace-nowrap"
                        >
                          <BookmarkPlus className="w-3 h-3" aria-hidden="true" />
                          <span>Save Macro</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            runCommand(msg.proposedCommand!, false, msg.agentName)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] bg-[#238636] text-white hover:opacity-90 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>Run via Gate</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
            {askingGemini && (
              <div className="text-xs text-[#1E6F3C] dark:text-[#3FB950]">
                {selectedAgent?.name ?? 'Gemini'} ({selectedModel}) is drafting response...
              </div>
            )}
          </div>

          {/* Prompt Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAskGemini();
            }}
            className="p-3.5 border-t border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
          >
            <div className="flex items-center gap-2">
              <label htmlFor="gemini-prompt-input" className="sr-only">
                Ask Gemini
              </label>
              <input
                id="gemini-prompt-input"
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder={`Ask ${selectedAgent?.name ?? 'Gemini'} for code or PowerShell help...`}
                className="flex-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs text-[#111820] dark:text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#1D4ED8] dark:focus:border-[#58A6FF]"
              />
              <button
                type="submit"
                disabled={askingGemini || !promptInput.trim()}
                aria-label="Send prompt to Gemini"
                className="inline-flex items-center gap-1.5 tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] disabled:opacity-45 text-[#FFF7ED] text-xs font-semibold px-3.5 py-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3 h-3" aria-hidden="true" />
                <span>Send</span>
              </button>
            </div>
          </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
