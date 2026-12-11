import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Bot,
  CheckCircle2,
  Database,
  Download,
  FileCode,
  GitBranch,
  Play,
  Plug,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { InlineProgressBar, useTransferProgress } from '../lib/TransferProgressContext';
import { AgentsView } from './AgentsView';
import type {
  AgentConfig,
  AgentMemoryFact,
  AgentPipeline,
  AgentPipelineRunStage,
  AgentTraceEntry,
  ApiConnectionConfig,
  AppPermission,
  AutonomousAgentRunResult,
  McpToolServer,
  PromptTemplate,
  RagChunkSummary,
  RagCitedQaResponse,
  RagIndexStatus,
} from '../types/moneydeck';

interface AgentHubViewProps {
  token: string;
  agents: AgentConfig[];
  apps: AppPermission[];
  connections: ApiConnectionConfig[];
  onAgentsUpdated: (agents: AgentConfig[]) => void;
  onLaunchAgentInWorkbench: (agentId: string) => void;
  onLaunchPromptInWorkbench: (prompt: string, agentId?: string) => void;
  onSendCommandToWorkbench: (command: string, label?: string) => void;
  onRefreshAudit: () => void;
}

type HubTab = 'autonomous' | 'agents' | 'pipelines' | 'rag-memory' | 'mcp-traces';

const AUTONOMOUS_GOAL_PRESETS = [
  'Audit local listening ports 3000, 11434, and 443, inspect the top CPU/RAM processes, and search the workspace RAG for port configuration.',
  'Diagnose disk free space across all local volumes, check top memory consumers, and propose a safe temp-cache cleanup remediation command.',
  'Inspect local Ollama / LM Studio runtime readiness, check running processes, and verify MoneyDeck security guardrails in the workspace.',
];

export function AgentHubView({
  token,
  agents,
  apps,
  connections,
  onAgentsUpdated,
  onLaunchAgentInWorkbench,
  onLaunchPromptInWorkbench,
  onSendCommandToWorkbench,
  onRefreshAudit,
}: AgentHubViewProps) {
  const { mUrl, mPath, mText } = usePrivacy();
  const { pushToast } = useToast();
  const transfer = useTransferProgress();

  const [activeTab, setActiveTab] = useState<HubTab>('autonomous');

  // Autonomous Tool-Use Loop state
  const [autoGoal, setAutoGoal] = useState(AUTONOMOUS_GOAL_PRESETS[0]);
  const [autoAgentId, setAutoAgentId] = useState<string>(agents[0]?.id ?? 'agent-sysops');
  const [runningAuto, setRunningAuto] = useState(false);
  const [autoResult, setAutoResult] = useState<AutonomousAgentRunResult | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);

  // Pipelines state
  const [pipelines, setPipelines] = useState<AgentPipeline[]>([]);
  const [selectedPipeId, setSelectedPipeId] = useState<string>('');
  const [pipeGoal, setPipeGoal] = useState(
    'Audit disk free space on X:, verify local MoneyDeck service on port 3000, and give me one safe read-only PowerShell verification command.'
  );
  const [runningPipe, setRunningPipe] = useState(false);
  const [pipeStatusMsg, setPipeStatusMsg] = useState<string | null>(null);
  const [pipePct, setPipePct] = useState<number>(0);
  const [pipeStages, setPipeStages] = useState<AgentPipelineRunStage[]>([]);
  const [pipeError, setPipeError] = useState<string | null>(null);
  const [newPipeOpen, setNewPipeOpen] = useState(false);
  const [newPipeName, setNewPipeName] = useState('');
  const [newPipeDesc, setNewPipeDesc] = useState('');
  const [newPipeSteps, setNewPipeSteps] = useState<Array<{ agentId: string; instruction: string }>>([
    { agentId: 'agent-architect', instruction: 'Draft the solution and command.' },
    { agentId: 'agent-auditor', instruction: 'Audit the draft for safety and least privilege.' },
  ]);

  // RAG & Memory state
  const [ragStatus, setRagStatus] = useState<RagIndexStatus | null>(null);
  const [ragFoldersInput, setRagFoldersInput] = useState('');
  const [indexingRag, setIndexingRag] = useState(false);
  const [ragIndexProgress, setRagIndexProgress] = useState<{
    pct: number;
    filesProcessed: number;
    chunksCreated: number;
    currentFile: string;
  } | null>(null);
  const [ragQuery, setRagQuery] = useState('');
  const [ragMode, setRagMode] = useState<'keyword' | 'semantic'>('keyword');
  const [ragModeUsed, setRagModeUsed] = useState<string | null>(null);
  const [ragMatches, setRagMatches] = useState<RagChunkSummary[]>([]);
  const [searchingRag, setSearchingRag] = useState(false);

  // Deep RAG Knowledge Vault Cited Q&A state
  const [ragQuestion, setRagQuestion] = useState(
    'How does the zero-latency telemetry daemon pre-warm the 45-sample ring buffer and broadcast SSE frames?'
  );
  const [askingRag, setAskingRag] = useState(false);
  const [ragQaResult, setRagQaResult] = useState<RagCitedQaResponse | null>(null);
  const [ragQaError, setRagQaError] = useState<string | null>(null);

  const [facts, setFacts] = useState<AgentMemoryFact[]>([]);
  const [factAgentId, setFactAgentId] = useState('global');
  const [factKey, setFactKey] = useState('');
  const [factValue, setFactValue] = useState('');

  // MCP state
  const [mcpServers, setMcpServers] = useState<McpToolServer[]>([]);
  const [probingMcpId, setProbingMcpId] = useState<string | null>(null);
  const [activeMcpCall, setActiveMcpCall] = useState<{
    serverId: string;
    toolName: string;
  } | null>(null);
  const [mcpArgsText, setMcpArgsText] = useState('{}');
  const [callingMcpTool, setCallingMcpTool] = useState(false);
  const [mcpCallOutput, setMcpCallOutput] = useState<{
    serverId: string;
    toolName: string;
    ok: boolean;
    output: string;
    durationMs: number;
  } | null>(null);
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<McpToolServer['transport']>('stdio');
  const [mcpTarget, setMcpTarget] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpDesc, setMcpDesc] = useState('');
  const [mcpError, setMcpError] = useState<string | null>(null);

  // Prompts & Traces state
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [tplCategory, setTplCategory] = useState<'All' | PromptTemplate['category']>('All');
  const [tplValues, setTplValues] = useState<Record<string, Record<string, string>>>({});
  const [tplFormOpen, setTplFormOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplCat, setTplCat] = useState<PromptTemplate['category']>('PowerShell');
  const [tplBody, setTplBody] = useState('');
  const [tplAgentId, setTplAgentId] = useState('agent-architect');

  const [traces, setTraces] = useState<AgentTraceEntry[]>([]);

  const loadHubData = useCallback(async () => {
    try {
      const [pipeRes, ragRes, memRes, mcpRes, tplRes, traceRes] = await Promise.all([
        api.getPipelines(token),
        api.getRagStatus(token),
        api.getMemoryFacts(token),
        api.getMcpServers(token),
        api.getPromptTemplates(token),
        api.getAgentTraces(token),
      ]);
      setPipelines(pipeRes.pipelines);
      if (!selectedPipeId && pipeRes.pipelines[0]) {
        setSelectedPipeId(pipeRes.pipelines[0].id);
      }
      setRagStatus(ragRes);
      setRagFoldersInput(ragRes.indexedFolders.filter(Boolean).join(', '));
      setFacts(memRes.facts);
      setMcpServers(mcpRes.servers);
      setTemplates(tplRes.templates);
      setTraces(traceRes.traces);
    } catch {
      // Ignore transient errors
    }
  }, [token, selectedPipeId]);

  useEffect(() => {
    loadHubData();
  }, [loadHubData]);

  const activePipeline = useMemo(
    () => pipelines.find((p) => p.id === selectedPipeId) ?? pipelines[0] ?? null,
    [pipelines, selectedPipeId]
  );

  async function handleRunAutonomousLoop(approveMutating = false) {
    if (!autoGoal.trim() || runningAuto) return;
    const taskId = `auto-loop-${Date.now()}`;
    setRunningAuto(true);
    setAutoError(null);
    transfer.startTask({
      id: taskId,
      category: 'agent-workflow',
      title: 'Autonomous Agent Tool-Use Loop',
      subtitle: approveMutating
        ? 'Executing approved remediation & final synthesis...'
        : 'Running read-only PowerShell probes + RAG grounding...',
      pct: 45,
    });
    try {
      const res = await api.runAutonomousAgentWorkflow(token, {
        goal: autoGoal.trim(),
        agentId: autoAgentId,
        approveMutating,
      });
      setAutoResult(res);
      transfer.completeTask(
        taskId,
        `Completed ${res.steps.length} tool steps (${res.totalDurationMs} ms)`
      );
      onRefreshAudit();
      const t = await api.getAgentTraces(token);
      setTraces(t.traces);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Autonomous agent run failed.';
      transfer.failTask(taskId, msg);
      setAutoError(msg);
    } finally {
      setRunningAuto(false);
    }
  }

  async function handleRunPipeline(e: React.FormEvent) {
    e.preventDefault();
    if (!activePipeline || !pipeGoal.trim() || runningPipe) return;
    const taskId = `crew-pipe-${activePipeline.id}`;
    setRunningPipe(true);
    setPipeError(null);
    setPipeStages([]);
    setPipePct(10);
    setPipeStatusMsg('Starting live SSE crew pipeline...');
    transfer.startTask({
      id: taskId,
      category: 'agent-workflow',
      title: `Crew: ${activePipeline.name}`,
      subtitle: 'Starting sequential multi-agent handoffs...',
      pct: 10,
    });
    try {
      await api.streamPipeline(token, activePipeline.id, pipeGoal.trim(), {
        onStageStart: ({ stepIndex, totalSteps, agentName }) => {
          const pct = Math.round(((stepIndex + 0.4) / Math.max(1, totalSteps)) * 100);
          const msg = `Running stage ${stepIndex + 1}/${totalSteps}: ${agentName}...`;
          setPipePct(pct);
          setPipeStatusMsg(msg);
          transfer.updateTask(taskId, { subtitle: msg, pct });
        },
        onStageDone: (stage) => {
          setPipeStages((prev) => [...prev, stage]);
        },
        onDone: () => {
          setPipePct(100);
          setPipeStatusMsg(null);
          transfer.completeTask(taskId, `Completed ${activePipeline.name}`);
        },
        onError: (msg) => {
          setPipeError(msg);
          setPipeStatusMsg(null);
          transfer.failTask(taskId, msg);
        },
      });
      onRefreshAudit();
      const t = await api.getAgentTraces(token);
      setTraces(t.traces);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Pipeline execution failed.';
      setPipeError(msg);
      transfer.failTask(taskId, msg);
    } finally {
      setRunningPipe(false);
      setPipeStatusMsg(null);
    }
  }

  async function handleCreatePipeline(e: React.FormEvent) {
    e.preventDefault();
    if (!newPipeName.trim() || newPipeSteps.length < 2) return;
    setPipeError(null);
    try {
      const res = await api.createPipeline(token, {
        name: newPipeName.trim(),
        description: newPipeDesc.trim() || 'Custom sequential multi-agent crew.',
        steps: newPipeSteps,
      });
      setPipelines((prev) => [res.pipeline, ...prev]);
      setSelectedPipeId(res.pipeline.id);
      setNewPipeName('');
      setNewPipeDesc('');
      setNewPipeOpen(false);
    } catch (err) {
      setPipeError(err instanceof ApiError ? err.message : 'Unable to save pipeline.');
    }
  }

  async function handleDeletePipeline(id: string) {
    try {
      await api.deletePipeline(token, id);
      setPipelines((prev) => prev.filter((p) => p.id !== id));
    } catch {
      // Ignore
    }
  }

  async function handleIndexRag() {
    if (indexingRag) return;
    const taskId = `rag-index-${Date.now()}`;
    setIndexingRag(true);
    setRagIndexProgress({
      pct: 5,
      filesProcessed: 0,
      chunksCreated: 0,
      currentFile: 'Scanning workspace...',
    });
    transfer.startTask({
      id: taskId,
      category: 'rag-index',
      title: 'Deep RAG Workspace Indexer',
      subtitle: 'Scanning workspace & computing line-numbered code chunks...',
      pct: 5,
    });
    try {
      const folders = ragFoldersInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const finalStatus = await api.streamRagIndex(
        token,
        folders.length > 0 ? folders : [''],
        (p) => {
          if (p.done) return;
          const pct = p.pct ?? 50;
          const filesProcessed = p.filesProcessed ?? 0;
          const chunksCreated = p.chunksCreated ?? 0;
          const currentFile = p.currentFile || 'Indexing...';
          setRagIndexProgress({ pct, filesProcessed, chunksCreated, currentFile });
          transfer.updateTask(taskId, {
            subtitle: `${filesProcessed} files (${chunksCreated} chunks) · ${currentFile}`,
            pct,
          });
        }
      );
      if (finalStatus) {
        setRagStatus(finalStatus);
        transfer.completeTask(
          taskId,
          `Indexed ${finalStatus.fileCount} files (${finalStatus.chunkCount} line-numbered chunks)`
        );
        pushToast(
          `Indexed ${finalStatus.fileCount} files (${finalStatus.chunkCount} line-numbered chunks).`,
          'success'
        );
      } else {
        const fallbackSt = await api.getRagStatus(token);
        setRagStatus(fallbackSt);
        transfer.completeTask(
          taskId,
          `Indexed ${fallbackSt.fileCount} files (${fallbackSt.chunkCount} chunks)`
        );
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Workspace RAG indexing failed.';
      transfer.failTask(taskId, msg);
      pushToast(msg, 'error');
    } finally {
      setIndexingRag(false);
      setRagIndexProgress(null);
    }
  }

  async function handleAskRagVault(e: React.FormEvent) {
    e.preventDefault();
    if (!ragQuestion.trim() || askingRag) return;
    const taskId = `rag-qa-${Date.now()}`;
    setAskingRag(true);
    setRagQaError(null);
    transfer.startTask({
      id: taskId,
      category: 'rag-index',
      title: 'Knowledge Vault Cited Q&A',
      subtitle: 'Retrieving line-numbered chunks & synthesizing answer...',
      pct: 50,
    });
    try {
      const res = await api.askRagKnowledgeVault(token, {
        question: ragQuestion.trim(),
        mode: ragMode,
      });
      setRagQaResult(res);
      const st = await api.getRagStatus(token);
      setRagStatus(st);
      transfer.completeTask(
        taskId,
        `Synthesized answer with ${res.citations.length} citations (${res.latencyMs} ms)`
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Knowledge Vault Q&A failed.';
      transfer.failTask(taskId, msg);
      setRagQaError(msg);
    } finally {
      setAskingRag(false);
    }
  }

  async function handleSearchRag(e: React.FormEvent) {
    e.preventDefault();
    if (!ragQuery.trim() || searchingRag) return;
    setSearchingRag(true);
    try {
      const res = await api.searchRagWithMode(token, ragQuery.trim(), ragMode);
      setRagMatches(res.matches);
      setRagModeUsed(res.modeUsed);
      const st = await api.getRagStatus(token);
      setRagStatus(st);
    } finally {
      setSearchingRag(false);
    }
  }

  async function handleToggleAutoGround() {
    if (!ragStatus) return;
    const next = await api.updateRagSettings(token, !ragStatus.autoGroundWorkbench);
    setRagStatus(next);
  }

  async function handleAddFact(e: React.FormEvent) {
    e.preventDefault();
    if (!factKey.trim() || !factValue.trim()) return;
    const res = await api.createMemoryFact(token, {
      agentId: factAgentId,
      key: factKey.trim(),
      value: factValue.trim(),
    });
    setFacts((prev) => [res.fact, ...prev]);
    setFactKey('');
    setFactValue('');
  }

  async function handleDeleteFact(id: string) {
    await api.deleteMemoryFact(token, id);
    setFacts((prev) => prev.filter((f) => f.id !== id));
  }

  async function handleCreateMcp(e: React.FormEvent) {
    e.preventDefault();
    setMcpError(null);
    try {
      const res = await api.createMcpServer(token, {
        name: mcpName.trim(),
        transport: mcpTransport,
        commandOrUrl: mcpTarget.trim(),
        args: mcpArgs.split(/\s+/).filter(Boolean),
        description: mcpDesc.trim() || 'Local MCP tool integration.',
        allowedAgentIds: agents.slice(0, 3).map((a) => a.id),
      });
      setMcpServers((prev) => [res.server, ...prev]);
      setMcpName('');
      setMcpTarget('');
      setMcpArgs('');
      setMcpDesc('');
      setMcpFormOpen(false);
    } catch (err) {
      setMcpError(err instanceof ApiError ? err.message : 'Unable to register MCP server.');
    }
  }

  async function handleProbeMcp(srv: McpToolServer) {
    if (probingMcpId) return;
    const taskId = `mcp-probe-${srv.id}`;
    setProbingMcpId(srv.id);
    setMcpError(null);
    transfer.startTask({
      id: taskId,
      category: 'benchmark-scan',
      title: `MCP Probe: ${srv.name}`,
      subtitle: `Handshaking via ${srv.transport}...`,
      pct: 50,
    });
    try {
      const res = await api.probeMcpServer(token, srv.id);
      setMcpServers((prev) => prev.map((s) => (s.id === srv.id ? res.server : s)));
      transfer.completeTask(
        taskId,
        res.ok
          ? `Discovered ${res.server.discoveredTools?.length ?? 0} tool(s)`
          : res.message
      );
      pushToast(
        res.ok
          ? `${srv.name}: discovered ${res.server.discoveredTools?.length ?? 0} tool(s).`
          : `${srv.name}: ${res.message}`,
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'MCP probe failed.';
      transfer.failTask(taskId, msg);
      setMcpError(msg);
    } finally {
      setProbingMcpId(null);
    }
  }

  async function handleToggleMcp(srv: McpToolServer) {
    const res = await api.updateMcpServer(token, srv.id, { enabled: !srv.enabled });
    setMcpServers((prev) => prev.map((s) => (s.id === srv.id ? res.server : s)));
  }

  async function handleToggleMcpAgent(srv: McpToolServer, agentId: string) {
    const exists = srv.allowedAgentIds.includes(agentId);
    const nextIds = exists
      ? srv.allowedAgentIds.filter((id) => id !== agentId)
      : [...srv.allowedAgentIds, agentId];
    const res = await api.updateMcpServer(token, srv.id, { allowedAgentIds: nextIds });
    setMcpServers((prev) => prev.map((s) => (s.id === srv.id ? res.server : s)));
  }

  function handleExportTracesJson() {
    if (traces.length === 0) return;
    const blob = new Blob([JSON.stringify(traces, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moneydeck-agent-traces-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast(`Exported ${traces.length} agent trace(s) to JSON.`, 'success');
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!tplName.trim() || !tplBody.trim()) return;
    const res = await api.createPromptTemplate(token, {
      name: tplName.trim(),
      category: tplCat,
      body: tplBody.trim(),
      recommendedAgentId: tplAgentId,
    });
    setTemplates((prev) => [res.template, ...prev]);
    setTplName('');
    setTplBody('');
    setTplFormOpen(false);
  }

  function fillTemplateBody(tpl: PromptTemplate): string {
    const vals = tplValues[tpl.id] ?? {};
    return tpl.body.replace(/\{\{\s*([A-Za-z0-9_.-]{1,40})\s*\}\}/g, (_full, key: string) => {
      const v = vals[key];
      return v && v.trim() ? v.trim() : `{{${key}}}`;
    });
  }

  const filteredTemplates = useMemo(
    () =>
      templates.filter((t) => tplCategory === 'All' || t.category === tplCategory),
    [templates, tplCategory]
  );

  return (
    <div className="space-y-4 font-mono">
      {/* Agent Hub 5-Tab Bar */}
      <div
        role="tablist"
        aria-label="Agent Hub sections"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center gap-1.5"
      >
        {(
          [
            {
              id: 'autonomous',
              label: 'Autonomous Tool-Use Loop',
              icon: Sparkles,
            },
            { id: 'agents', label: `Specialist Agents (${agents.length})`, icon: Bot },
            { id: 'pipelines', label: `Multi-Agent Crews (${pipelines.length})`, icon: GitBranch },
            {
              id: 'rag-memory',
              label: `Deep RAG Vault & Memory (${ragStatus?.fileCount ?? 0} files)`,
              icon: Database,
            },
            {
              id: 'mcp-traces',
              label: `MCP Tools, Prompts & Traces (${traces.length})`,
              icon: Plug,
            },
          ] as Array<{ id: HubTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                  : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: AUTONOMOUS AGENT WORKFLOWS WITH LIVE POWERSHELL + RAG TOOL-USE LOOP */}
      {activeTab === 'autonomous' && (
        <div className="space-y-4">
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Autonomous Agent Tool-Use Loop (PowerShell Probes + Workspace RAG + Zero-Trust Gate)
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Executes multi-step read-only PowerShell diagnostics and RAG knowledge searches automatically, then pauses for explicit operator approval if a mutating remediation command is proposed.
                </p>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]">
                ZERO-TRUST GUARDED
              </span>
            </div>

            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-4 space-y-1">
                  <label htmlFor="auto-agent-select" className="block text-[11px] font-semibold">
                    Lead Autonomous Agent
                  </label>
                  <select
                    id="auto-agent-select"
                    value={autoAgentId}
                    onChange={(e) => setAutoAgentId(e.target.value)}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.role})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-8 space-y-1">
                  <span className="block text-[11px] font-semibold">
                    1-Click Diagnostic &amp; Remediation Presets
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {AUTONOMOUS_GOAL_PRESETS.map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setAutoGoal(preset)}
                        className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#3FB950] text-[#111820] dark:text-[#E6EDF3]"
                      >
                        Preset #{idx + 1}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="auto-goal-input" className="block text-[11px] font-semibold">
                  Autonomous Mission Goal
                </label>
                <textarea
                  id="auto-goal-input"
                  rows={3}
                  value={autoGoal}
                  onChange={(e) => setAutoGoal(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs"
                />
              </div>

              {runningAuto && (
                <InlineProgressBar
                  title="Running Autonomous Tool-Use Loop"
                  subtitle="Executing read-only PowerShell probes, querying RAG chunks, and synthesizing diagnosis..."
                  pct={60}
                  status="running"
                />
              )}

              {autoError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]"
                >
                  {autoError}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={runningAuto || !autoGoal.trim()}
                  onClick={() => handleRunAutonomousLoop(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {runningAuto
                      ? 'Executing Autonomous Loop...'
                      : 'Launch Autonomous Tool-Use Loop'}
                  </span>
                </button>
              </div>
            </div>
          </section>

          {autoResult && (
            <div className="space-y-3">
              {/* Step-by-Step Tool Execution Cards */}
              <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-[#3FB950]" aria-hidden="true" />
                    <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                      Live Tool-Use Execution Trace ({autoResult.steps.length} steps ·{' '}
                      {autoResult.agentName})
                    </h3>
                    {autoResult.planningEngine && (
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-bold uppercase border ${
                          autoResult.planningEngine === 'gemini-function-calling'
                            ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                            : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                        }`}
                      >
                        {autoResult.planningEngine === 'gemini-function-calling'
                          ? 'Gemini Function Calling'
                          : 'Deterministic Plan'}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                    {autoResult.connectionName} · {autoResult.modelUsed} ·{' '}
                    {autoResult.totalDurationMs} ms
                  </span>
                </div>

                <div className="p-4 space-y-3">
                  {autoResult.steps.map((step) => (
                    <article
                      key={step.stepNumber}
                      className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0B0F13] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 text-[10px] font-bold tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]">
                            STEP #{step.stepNumber}
                          </span>
                          <span className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#0284C7]/50 text-[#0369A1] dark:border-[#58A6FF]/50 dark:text-[#58A6FF]">
                            {step.tool}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-semibold tui-pane border ${
                              step.riskTier === 'read-only'
                                ? 'border-[#3FB950]/40 text-[#1E6F3C] dark:text-[#3FB950]'
                                : 'border-[#D29922]/60 text-[#B45309] dark:text-[#D29922]'
                            }`}
                          >
                            {step.riskTier.toUpperCase()}
                          </span>
                        </div>
                        <span className="text-[10px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                          {step.status.toUpperCase()} · {step.durationMs} ms
                        </span>
                      </div>

                      <p className="text-xs text-[#111820] dark:text-[#E6EDF3]">
                        <strong>Thought:</strong> {step.thought}
                      </p>

                      <div className="tui-pane border border-[#263038] bg-[#07090B] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <code className="text-[11px] text-[#58A6FF] break-all">
                          {step.toolInput}
                        </code>
                        {step.tool !== 'search_workspace_rag' && (
                          <button
                            type="button"
                            onClick={() =>
                              onSendCommandToWorkbench(
                                step.toolInput,
                                `Step #${step.stepNumber} (${autoResult.agentName})`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950] text-[#3FB950]"
                          >
                            <Send className="w-3 h-3" aria-hidden="true" />
                            <span>Send to Workbench</span>
                          </button>
                        )}
                      </div>

                      <pre className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[11px] text-[#475569] dark:text-[#C9D1D9] max-h-40 overflow-auto console-scroll whitespace-pre-wrap">
                        {mText(step.observation)}
                      </pre>

                      {step.status === 'paused-for-approval' && (
                        <div className="p-2.5 tui-pane border border-[#D29922] bg-[#FFFBEB] dark:bg-[#221A0B] flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs text-[#92400E] dark:text-[#E6C574]">
                            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>
                              Zero-Trust Guardrail paused this mutating remediation command for explicit operator approval.
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={runningAuto}
                            onClick={() => handleRunAutonomousLoop(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Approve &amp; Execute Remediation</span>
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>

              {/* Final Grounded Synthesis Card */}
              <section className="bg-white dark:bg-[#101418] border border-[#3FB950]/50 tui-pane overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Autonomous Root-Cause Synthesis &amp; Recommended Action
                  </h3>
                  {autoResult.proposedMutatingCommand && (
                    <button
                      type="button"
                      onClick={() =>
                        onSendCommandToWorkbench(
                          autoResult.proposedMutatingCommand!,
                          `Autonomous: ${autoResult.agentName}`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                    >
                      <Send className="w-3 h-3" aria-hidden="true" />
                      <span>Load Command in Workbench</span>
                    </button>
                  )}
                </div>
                <div className="p-4 space-y-3">
                  <p className="text-xs text-[#111820] dark:text-[#E6EDF3] whitespace-pre-wrap leading-relaxed">
                    {autoResult.finalReport}
                  </p>
                  {autoResult.proposedMutatingCommand && (
                    <div className="tui-pane border border-[#263038] bg-[#07090B] p-3">
                      <code className="text-xs text-[#3FB950] break-all">
                        {autoResult.proposedMutatingCommand}
                      </code>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: EXISTING AGENTS & GUARDRAILS */}
      {activeTab === 'agents' && (
        <AgentsView
          token={token}
          agents={agents}
          apps={apps}
          connections={connections}
          onAgentsUpdated={onAgentsUpdated}
          onLaunchAgentInWorkbench={onLaunchAgentInWorkbench}
        />
      )}

      {/* TAB 3: MULTI-AGENT PIPELINES / CREWS */}
      {activeTab === 'pipelines' && (
        <div className="space-y-4">
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Multi-Agent Crew Orchestrator
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Chain specialist agents sequentially so each agent audits and refines the prior stage before generating a command.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewPipeOpen((o) => !o)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{newPipeOpen ? 'Close Builder' : 'New Crew'}</span>
              </button>
            </div>

            {newPipeOpen && (
              <form
                onSubmit={handleCreatePipeline}
                className="p-4 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={newPipeName}
                    onChange={(e) => setNewPipeName(e.target.value)}
                    placeholder="Crew Name (e.g. Docker Hardening Trio)"
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={newPipeDesc}
                    onChange={(e) => setNewPipeDesc(e.target.value)}
                    placeholder="Short description of this crew's workflow"
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-2">
                  {newPipeSteps.map((step, idx) => (
                    <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                      <select
                        value={step.agentId}
                        onChange={(e) =>
                          setNewPipeSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, agentId: e.target.value } : s))
                          )
                        }
                        className="md:col-span-4 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                      >
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            Stage {idx + 1}: {a.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={step.instruction}
                        onChange={(e) =>
                          setNewPipeSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx ? { ...s, instruction: e.target.value } : s
                            )
                          )
                        }
                        placeholder="Stage objective..."
                        className="md:col-span-7 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                      />
                      <div className="md:col-span-1 flex justify-end">
                        {newPipeSteps.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setNewPipeSteps((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove stage"
                            className="p-1.5 text-[#64748B] hover:text-[#F85149]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2">
                  {newPipeSteps.length < 4 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setNewPipeSteps((prev) => [
                          ...prev,
                          {
                            agentId: agents[0]?.id ?? 'agent-sysops',
                            instruction: 'Review and finalize the command.',
                          },
                        ])
                      }
                      className="text-xs text-[#1D4ED8] dark:text-[#58A6FF] hover:underline"
                    >
                      + Add Stage
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                  >
                    Save Crew
                  </button>
                </div>
              </form>
            )}

            <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Crew List */}
              <div className="lg:col-span-5 space-y-2">
                {pipelines.map((p) => {
                  const selected = activePipeline?.id === p.id;
                  return (
                    <div
                      key={p.id}
                      onClick={() => setSelectedPipeId(p.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setSelectedPipeId(p.id);
                      }}
                      className={`p-3 tui-pane border cursor-pointer space-y-1.5 transition-colors ${
                        selected
                          ? 'border-[#111820] bg-[#F1F5F9] dark:border-[#3FB950] dark:bg-[#161D24]'
                          : 'border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                          {p.name}
                        </span>
                        {!p.isBuiltIn && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeletePipeline(p.id);
                            }}
                            aria-label={`Delete ${p.name}`}
                            className="p-1 text-[#64748B] hover:text-[#F85149]"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] leading-relaxed">
                        {p.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        {p.steps.map((s, idx) => {
                          const ag = agents.find((a) => a.id === s.agentId);
                          return (
                            <span
                              key={s.id}
                              className="text-[10px] px-1.5 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#1D4ED8] dark:text-[#58A6FF]"
                            >
                              {idx + 1}. {ag?.name ?? s.agentId}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Crew Runner */}
              <div className="lg:col-span-7 space-y-3">
                <form onSubmit={handleRunPipeline} className="space-y-2.5">
                  <label htmlFor="crew-goal-input" className="block text-[11px] font-semibold">
                    Task Goal for &quot;{activePipeline?.name ?? 'Crew'}&quot;
                  </label>
                  <textarea
                    id="crew-goal-input"
                    rows={3}
                    value={pipeGoal}
                    onChange={(e) => setPipeGoal(e.target.value)}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs"
                  />
                  {runningPipe && (
                    <InlineProgressBar
                      title={`Crew Pipeline: ${activePipeline?.name ?? 'Running'}`}
                      subtitle={pipeStatusMsg || 'Streaming sequential agent handoffs...'}
                      pct={pipePct}
                      status="running"
                    />
                  )}
                  {pipeError && (
                    <div
                      role="alert"
                      className="px-3 py-2 text-xs tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]"
                    >
                      {pipeError}
                    </div>
                  )}
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="submit"
                      disabled={runningPipe || !activePipeline || !pipeGoal.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{runningPipe ? 'Streaming Handoffs...' : 'Run Crew Pipeline (Live)'}</span>
                    </button>
                  </div>
                </form>

                {pipeStages.length > 0 && (
                  <div className="space-y-2.5 pt-2">
                    {pipeStages.map((stage, idx) => (
                      <article
                        key={`${stage.stepId}-${idx}`}
                        className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-[#1E6F3C] dark:text-[#3FB950]">
                            Stage {idx + 1} · {stage.agentName}
                          </span>
                          <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                            {stage.connectionName} · {stage.modelUsed} · {stage.latencyMs} ms
                          </span>
                        </div>
                        <p className="text-xs text-[#111820] dark:text-[#C9D1D9] whitespace-pre-wrap">
                          {stage.answer}
                        </p>
                        {stage.proposedCommand && (
                          <div className="tui-pane border border-[#263038] bg-[#07090B] p-2.5 flex flex-wrap items-center justify-between gap-2">
                            <code className="text-[11px] text-[#3FB950] break-all">
                              {stage.proposedCommand}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                onSendCommandToWorkbench(
                                  stage.proposedCommand!,
                                  `Crew: ${stage.agentName}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#3FB950] text-[#3FB950]"
                            >
                              <Send className="w-3 h-3" aria-hidden="true" />
                              <span>Load in Workbench</span>
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: DEEP RAG KNOWLEDGE VAULT & PERSISTENT AGENT MEMORY */}
      {activeTab === 'rag-memory' && (
        <div className="space-y-4">
          {/* Deep RAG Cited Q&A Synthesizer */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Ask Knowledge Vault · Cited Workspace Q&amp;A Synthesizer
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Ask natural-language questions over your indexed codebase and documentation with exact line-numbered citations (<code>[file:Lstart-Lend]</code>).
                </p>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#0284C7]/50 text-[#0369A1] dark:border-[#58A6FF]/50 dark:text-[#58A6FF]">
                LINE-NUMBERED CITATIONS
              </span>
            </div>

            <div className="p-4 space-y-3">
              <form onSubmit={handleAskRagVault} className="flex flex-wrap items-center gap-2">
                <label htmlFor="rag-qa-input" className="sr-only">
                  Ask the workspace Knowledge Vault
                </label>
                <input
                  id="rag-qa-input"
                  type="text"
                  value={ragQuestion}
                  onChange={(e) => setRagQuestion(e.target.value)}
                  placeholder="Ask any architectural, code, or configuration question about this workspace..."
                  className="flex-1 min-w-[240px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={askingRag || !ragQuestion.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{askingRag ? 'Synthesizing...' : 'Ask Knowledge Vault'}</span>
                </button>
              </form>

              {askingRag && (
                <InlineProgressBar
                  title="Synthesizing Cited Knowledge Vault Answer"
                  subtitle="Retrieving top line-numbered chunks and generating grounded response..."
                  pct={65}
                  status="running"
                />
              )}

              {ragQaError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs tui-pane border border-[#F85149] text-[#F85149]"
                >
                  {ragQaError}
                </div>
              )}

              {ragQaResult && (
                <div className="p-3.5 tui-pane border border-[#3FB950]/40 bg-[#FAFBF9] dark:bg-[#0B0F13] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[#1E6F3C] dark:text-[#3FB950]">
                      Grounded Answer ({ragQaResult.citations.length} source citations)
                    </span>
                    <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                      {ragQaResult.connectionName} · {ragQaResult.modelUsed} ·{' '}
                      {ragQaResult.latencyMs} ms
                    </span>
                  </div>
                  <p className="text-xs text-[#111820] dark:text-[#E6EDF3] whitespace-pre-wrap leading-relaxed">
                    {ragQaResult.answer}
                  </p>
                  {ragQaResult.citations.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-[#CBD2D9] dark:border-[#263038]">
                      <p className="text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                        Verified Source Citations:
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {ragQaResult.citations.map((cit) => (
                          <div
                            key={cit.chunkId}
                            className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] dark:text-[#58A6FF]">
                                <FileCode className="w-3 h-3" aria-hidden="true" />
                                <code>
                                  [{mPath(cit.relativePath)}:L{cit.startLine ?? 1}-L
                                  {cit.endLine ?? 1}]
                                </code>
                              </span>
                              <span className="text-[10px] text-[#1E6F3C] dark:text-[#3FB950] tabular-nums">
                                score {cit.score}
                              </span>
                            </div>
                            <pre className="text-[10px] text-[#475569] dark:text-[#C9D1D9] whitespace-pre-wrap break-words max-h-24 overflow-auto console-scroll">
                              {mText(cit.excerpt)}
                            </pre>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Local Workspace RAG Indexer & Search */}
            <section className="lg:col-span-7 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Deep Workspace RAG Indexer &amp; Chunk Inspector
                  </h2>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                    {ragStatus?.fileCount ?? 0} files · {ragStatus?.chunkCount ?? 0} line-numbered chunks · skips .env &amp; secrets automatically
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(ragStatus?.autoGroundWorkbench)}
                    onChange={handleToggleAutoGround}
                    className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <span>Auto-Ground Workbench</span>
                </label>
              </div>

              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="rag-folders-input" className="sr-only">
                    Workspace subfolders to index
                  </label>
                  <input
                    id="rag-folders-input"
                    type="text"
                    value={ragFoldersInput}
                    onChange={(e) => setRagFoldersInput(e.target.value)}
                    placeholder="Subfolders (comma-separated, blank = entire Workspace Root)"
                    className="flex-1 min-w-[200px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleIndexRag}
                    disabled={indexingRag}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45 whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${indexingRag ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{indexingRag ? 'Streaming Index...' : 'Index Workspace Now'}</span>
                  </button>
                </div>

                {ragIndexProgress && (
                  <InlineProgressBar
                    title="Indexing Workspace Code & Documentation"
                    subtitle={`${ragIndexProgress.filesProcessed} files · ${ragIndexProgress.chunksCreated} chunks · ${ragIndexProgress.currentFile}`}
                    pct={ragIndexProgress.pct}
                    status="running"
                  />
                )}

                <form onSubmit={handleSearchRag} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search
                        className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <label htmlFor="rag-search-input" className="sr-only">
                        Test workspace RAG search
                      </label>
                      <input
                        id="rag-search-input"
                        type="text"
                        value={ragQuery}
                        onChange={(e) => setRagQuery(e.target.value)}
                        placeholder="Inspect raw chunks (e.g. TelemetryDaemon, PowerShell, IIS)..."
                        className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] pl-8 pr-3 py-1.5 text-xs"
                      />
                    </div>
                    <select
                      aria-label="RAG search ranking mode"
                      value={ragMode}
                      onChange={(e) => setRagMode(e.target.value as 'keyword' | 'semantic')}
                      className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    >
                      <option value="keyword">Keyword Ranking</option>
                      <option value="semantic">Semantic Embeddings (Ollama)</option>
                    </select>
                    <button
                      type="submit"
                      disabled={searchingRag || !ragQuery.trim()}
                      className="px-3 py-1.5 text-xs font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#58A6FF] whitespace-nowrap"
                    >
                      {searchingRag ? 'Searching...' : 'Search Chunks'}
                    </button>
                  </div>
                  {ragModeUsed && (
                    <p className="text-[10px] text-[#475569] dark:text-[#8B98A5]">
                      Last search engine used:{' '}
                      <strong className="text-[#0284C7] dark:text-[#FF8A00]">{ragModeUsed}</strong>
                    </p>
                  )}
                </form>

                {ragMatches.length > 0 && (
                  <div className="space-y-2 max-h-[340px] overflow-y-auto console-scroll">
                    {ragMatches.map((m) => (
                      <div
                        key={m.id}
                        className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0B0F13] space-y-1"
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[#1D4ED8] dark:text-[#58A6FF]">
                            {mPath(m.relativePath)}:L{m.startLine ?? 1}-L{m.endLine ?? 1}
                          </span>
                          <span className="text-[#1E6F3C] dark:text-[#3FB950] tabular-nums">
                            {m.language ?? 'text'} · score {m.score}
                          </span>
                        </div>
                        <pre className="text-[11px] text-[#475569] dark:text-[#C9D1D9] whitespace-pre-wrap break-words max-h-24 overflow-hidden">
                          {mText(m.excerpt)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Persistent Agent Memory */}
            <section className="lg:col-span-5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24]">
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Persistent Agent Memory ({facts.length})
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Injected automatically into Workbench prompts for global or agent-specific recall.
                </p>
              </div>

              <div className="p-4 space-y-3">
                <form
                  onSubmit={handleAddFact}
                  className="space-y-2 pb-3 border-b border-[#CBD2D9] dark:border-[#263038]"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      aria-label="Memory scope"
                      value={factAgentId}
                      onChange={(e) => setFactAgentId(e.target.value)}
                      className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    >
                      <option value="global">Global (All Agents)</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={factKey}
                      onChange={(e) => setFactKey(e.target.value)}
                      placeholder="Fact Label (e.g. Prod Port)"
                      className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      value={factValue}
                      onChange={(e) => setFactValue(e.target.value)}
                      placeholder="Fact value remembered across sessions..."
                      className="flex-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-xs font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                    >
                      Save
                    </button>
                  </div>
                </form>

                <div className="space-y-2 max-h-[340px] overflow-y-auto console-scroll">
                  {facts.map((f) => (
                    <div
                      key={f.id}
                      className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#111820] dark:text-[#E6EDF3]">
                          {f.key}{' '}
                          <span className="text-[10px] font-normal text-[#1D4ED8] dark:text-[#58A6FF]">
                            [
                            {f.agentId === 'global'
                              ? 'global'
                              : agents.find((a) => a.id === f.agentId)?.name ?? f.agentId}
                            ]
                          </span>
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] mt-0.5 leading-relaxed">
                          {f.value}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteFact(f.id)}
                        aria-label={`Delete memory fact ${f.key}`}
                        className="p-1 text-[#64748B] hover:text-[#F85149] shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 5: MCP TOOLS, PARAMETERIZED PROMPTS & EXECUTION TRACES */}
      {activeTab === 'mcp-traces' && (
        <div className="space-y-4">
          {/* MCP TOOL SERVER HUB */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  MCP (Model Context Protocol) Tool Server Hub (
                  {mcpServers.filter((s) => s.enabled).length}/{mcpServers.length} enabled)
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Register local stdio or loopback HTTP/SSE MCP servers and control per-agent tool access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMcpFormOpen((o) => !o)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{mcpFormOpen ? 'Close Form' : 'Register MCP Server'}</span>
              </button>
            </div>

            {mcpFormOpen && (
              <form
                onSubmit={handleCreateMcp}
                className="p-4 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] space-y-3"
              >
                {mcpError && (
                  <div
                    role="alert"
                    className="px-3 py-2 text-xs tui-pane border border-[#F85149] text-[#F85149]"
                  >
                    {mcpError}
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="Server Name (e.g. Local Postgres MCP)"
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                  <select
                    value={mcpTransport}
                    onChange={(e) => setMcpTransport(e.target.value as McpToolServer['transport'])}
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    <option value="stdio">stdio (local command)</option>
                    <option value="http-sse">http-sse (loopback / HTTPS URL)</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={mcpTarget}
                    onChange={(e) => setMcpTarget(e.target.value)}
                    placeholder={
                      mcpTransport === 'stdio' ? 'npx or uvx' : 'http://127.0.0.1:8787/sse'
                    }
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={mcpArgs}
                    onChange={(e) => setMcpArgs(e.target.value)}
                    placeholder="Arguments (space-separated, e.g. -y @modelcontextprotocol/server-memory)"
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={mcpDesc}
                    onChange={(e) => setMcpDesc(e.target.value)}
                    placeholder="Short description of tools exposed"
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                  >
                    Add MCP Server
                  </button>
                </div>
              </form>
            )}

            <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
              {mcpServers.map((srv) => (
                <article
                  key={srv.id}
                  className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                        {srv.name}
                      </h3>
                      <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                        {srv.transport} · {srv.enabled ? 'ENABLED' : 'DISABLED'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={probingMcpId === srv.id}
                        onClick={() => handleProbeMcp(srv)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#58A6FF] text-[#0369A1] dark:text-[#58A6FF] hover:bg-[#0284C7]/10 disabled:opacity-45"
                      >
                        <Radar className="w-3 h-3" aria-hidden="true" />
                        <span>{probingMcpId === srv.id ? 'Probing...' : 'Probe & Discover'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleMcp(srv)}
                        className={`px-2.5 py-1 text-[11px] font-semibold tui-pane border ${
                          srv.enabled
                            ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]'
                            : 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B]'
                        }`}
                      >
                        {srv.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                      {!srv.isBuiltIn && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteMcpServer(token, srv.id);
                            setMcpServers((prev) => prev.filter((s) => s.id !== srv.id));
                          }}
                          aria-label={`Delete MCP server ${srv.name}`}
                          className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] hover:text-[#F85149]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">{srv.description}</p>
                  <div className="tui-pane border border-[#263038] bg-[#07090B] px-2.5 py-1.5 text-[11px] text-[#58A6FF] break-all">
                    {mUrl(srv.commandOrUrl)} {srv.args.join(' ')}
                  </div>

                  {srv.lastProbeAt && (
                    <div
                      className={`p-2 text-[11px] tui-pane border space-y-1 ${
                        srv.lastProbeOk
                          ? 'border-[#3FB950]/40 bg-[#ECFDF5] dark:bg-[#0F2417] text-[#1E6F3C] dark:text-[#3FB950]'
                          : 'border-[#F59E0B]/40 bg-[#FFFBEB] dark:bg-[#221A0B] text-[#B45309] dark:text-[#E6C574]'
                      }`}
                    >
                      <p className="font-semibold">
                        {srv.lastProbeOk ? 'LIVE HANDSHAKE OK' : 'PROBE RESULT'}:{' '}
                        {srv.lastProbeMessage}
                      </p>
                      {srv.discoveredTools && srv.discoveredTools.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          <div className="flex flex-wrap gap-1">
                            {srv.discoveredTools.slice(0, 12).map((t) => {
                              const isSelected =
                                activeMcpCall?.serverId === srv.id &&
                                activeMcpCall?.toolName === t.name;
                              return (
                                <button
                                  key={t.name}
                                  type="button"
                                  title={`${t.description || t.name} (Click to invoke via tools/call)`}
                                  onClick={() => {
                                    setActiveMcpCall(
                                      isSelected ? null : { serverId: srv.id, toolName: t.name }
                                    );
                                    setMcpArgsText('{}');
                                  }}
                                  className={`px-1.5 py-0.5 text-[10px] border transition-colors ${
                                    isSelected
                                      ? 'border-[#0284C7] dark:border-[#FF8A00] bg-[#E0F2FE] dark:bg-[#FF8A00]/20 text-[#0369A1] dark:text-[#FF8A00] font-bold'
                                      : 'border-[#3FB950]/50 bg-white/80 dark:bg-[#07090B] text-[#111820] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#FF8A00]'
                                  }`}
                                >
                                  ▶ {t.name}
                                </button>
                              );
                            })}
                          </div>

                          {activeMcpCall?.serverId === srv.id && (
                            <div className="p-2 border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] space-y-1.5 text-[#111820] dark:text-[#E6EDF3]">
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="font-bold">
                                  Invoke MCP Tool: <code>{activeMcpCall.toolName}</code>
                                </span>
                                <button
                                  type="button"
                                  disabled={callingMcpTool}
                                  onClick={async () => {
                                    if (!activeMcpCall) return;
                                    let parsedArgs: Record<string, unknown> = {};
                                    try {
                                      const raw = JSON.parse(mcpArgsText || '{}');
                                      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                                        parsedArgs = raw as Record<string, unknown>;
                                      }
                                    } catch {
                                      setMcpCallOutput({
                                        serverId: srv.id,
                                        toolName: activeMcpCall.toolName,
                                        ok: false,
                                        output: 'Invalid JSON arguments.',
                                        durationMs: 0,
                                      });
                                      return;
                                    }
                                    setCallingMcpTool(true);
                                    try {
                                      const res = await api.callMcpTool(
                                        token,
                                        srv.id,
                                        activeMcpCall.toolName,
                                        parsedArgs
                                      );
                                      setMcpCallOutput({
                                        serverId: srv.id,
                                        toolName: res.toolName,
                                        ok: res.ok,
                                        output: res.output || res.error || '(empty output)',
                                        durationMs: res.durationMs,
                                      });
                                      onRefreshAudit();
                                    } catch (err) {
                                      setMcpCallOutput({
                                        serverId: srv.id,
                                        toolName: activeMcpCall.toolName,
                                        ok: false,
                                        output:
                                          err instanceof ApiError
                                            ? err.message
                                            : 'MCP tool call failed.',
                                        durationMs: 0,
                                      });
                                    } finally {
                                      setCallingMcpTool(false);
                                    }
                                  }}
                                  className="px-2 py-0.5 font-semibold border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
                                >
                                  {callingMcpTool ? 'Calling...' : 'Run tools/call'}
                                </button>
                              </div>
                              <input
                                type="text"
                                value={mcpArgsText}
                                onChange={(e) => setMcpArgsText(e.target.value)}
                                placeholder='{"path": "."}'
                                aria-label="MCP tool JSON arguments"
                                className="w-full px-2 py-1 text-[10px] border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] font-mono"
                              />
                              {mcpCallOutput?.serverId === srv.id && (
                                <pre className="p-2 text-[10px] max-h-32 overflow-auto console-scroll border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#101418] whitespace-pre-wrap">
                                  [{mcpCallOutput.ok ? 'OK' : 'ERR'} · {mcpCallOutput.durationMs}ms]{' '}
                                  {mcpCallOutput.output}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-1">
                    <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                      Allowed Agents ({srv.allowedAgentIds.length}/{agents.length} · click to toggle):
                    </p>
                    <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto console-scroll pr-1">
                      {agents.map((ag) => {
                        const allowed = srv.allowedAgentIds.includes(ag.id);
                        return (
                          <button
                            key={ag.id}
                            type="button"
                            onClick={() => handleToggleMcpAgent(srv, ag.id)}
                            className={`px-2 py-0.5 text-[10px] tui-pane border transition-colors ${
                              allowed
                                ? 'border-[#3FB950] bg-[#3FB950]/10 text-[#1E6F3C] dark:text-[#3FB950]'
                                : 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B]'
                            }`}
                          >
                            {ag.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Prompt Templates */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen
                  className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]"
                  aria-hidden="true"
                />
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Parameterized Prompt Library ({templates.length})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['All', 'PowerShell', 'SysOps', 'Security', 'Docker & VM', 'Code Review'] as const).map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setTplCategory(cat)}
                      className={`px-2 py-1 text-[10px] tui-pane border ${
                        tplCategory === cat
                          ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950]'
                          : 'border-transparent text-[#64748B]'
                      }`}
                    >
                      {cat}
                    </button>
                  )
                )}
                <button
                  type="button"
                  onClick={() => setTplFormOpen((o) => !o)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  <span>New Template</span>
                </button>
              </div>
            </div>

            {tplFormOpen && (
              <form
                onSubmit={handleCreateTemplate}
                className="p-4 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] space-y-2.5"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    value={tplName}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="Template Name"
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                  <select
                    value={tplCat}
                    onChange={(e) => setTplCat(e.target.value as PromptTemplate['category'])}
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    {(['PowerShell', 'Code Review', 'SysOps', 'Security', 'Docker & VM'] as const).map(
                      (c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      )
                    )}
                  </select>
                  <select
                    value={tplAgentId}
                    onChange={(e) => setTplAgentId(e.target.value)}
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        Agent: {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  rows={2}
                  required
                  value={tplBody}
                  onChange={(e) => setTplBody(e.target.value)}
                  placeholder="Use {{variable}} placeholders, e.g. Check service {{service}} on port {{port}}"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                  >
                    Save Template
                  </button>
                </div>
              </form>
            )}

            <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredTemplates.map((tpl) => {
                const filled = fillTemplateBody(tpl);
                return (
                  <article
                    key={tpl.id}
                    className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                          {tpl.name}
                        </h3>
                        <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                          {tpl.category}
                          {tpl.recommendedAgentId
                            ? ` · ${agents.find((a) => a.id === tpl.recommendedAgentId)?.name ?? tpl.recommendedAgentId}`
                            : ''}
                        </p>
                      </div>
                      {!tpl.isBuiltIn && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deletePromptTemplate(token, tpl.id);
                            setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
                          }}
                          aria-label={`Delete template ${tpl.name}`}
                          className="p-1 text-[#64748B] hover:text-[#F85149]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {tpl.variables.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {tpl.variables.map((v) => (
                          <input
                            key={v}
                            type="text"
                            aria-label={`${tpl.name} ${v}`}
                            value={tplValues[tpl.id]?.[v] ?? ''}
                            onChange={(e) =>
                              setTplValues((prev) => ({
                                ...prev,
                                [tpl.id]: { ...(prev[tpl.id] ?? {}), [v]: e.target.value },
                              }))
                            }
                            placeholder={`{{${v}}}`}
                            className="w-32 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2 py-1 text-[11px]"
                          />
                        ))}
                      </div>
                    )}

                    <p className="text-[11px] text-[#475569] dark:text-[#C9D1D9] leading-relaxed">
                      {filled}
                    </p>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onLaunchPromptInWorkbench(filled, tpl.recommendedAgentId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] hover:bg-[#3FB950]/10"
                      >
                        <Send className="w-3 h-3" aria-hidden="true" />
                        <span>Launch in Workbench</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>

          {/* Live Agent Trace Inspector */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity
                  className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#58A6FF]"
                  aria-hidden="true"
                />
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Agent Execution Trace Inspector ({traces.length})
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={traces.length === 0}
                  onClick={handleExportTracesJson}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#0284C7] dark:border-[#58A6FF] text-[#0369A1] dark:text-[#58A6FF] disabled:opacity-45"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  <span>Export JSON</span>
                </button>
                <button
                  type="button"
                  onClick={loadHubData}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  disabled={traces.length === 0}
                  onClick={async () => {
                    await api.clearAgentTraces(token);
                    setTraces([]);
                  }}
                  className="px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] hover:text-[#F85149] disabled:opacity-45"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">Kind / Agent</th>
                    <th className="py-2 px-3">Provider &amp; Model</th>
                    <th className="py-2 px-3">Prompt Preview</th>
                    <th className="py-2 px-3 text-right">Latency / RAG</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                  {traces.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]"
                      >
                        No AI traces recorded yet. Run an Autonomous Tool-Use Loop, Crew Pipeline, or Model Arena benchmark to inspect traces.
                      </td>
                    </tr>
                  ) : (
                    traces.map((tr) => (
                      <tr key={tr.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                        <td className="py-2 px-3 text-[11px] tabular-nums text-[#64748B] whitespace-nowrap">
                          {new Date(tr.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </td>
                        <td className="py-2 px-3">
                          <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                            {tr.agentName}
                          </span>
                          <span className="block text-[10px] uppercase text-[#58A6FF]">
                            {tr.kind}
                            {tr.failoverTriggered ? ' · FAILOVER' : ''}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-[11px] text-[#475569] dark:text-[#8B98A5]">
                          {tr.connectionName} · {tr.modelUsed}
                        </td>
                        <td className="py-2 px-3 text-[11px] max-w-xs truncate text-[#111820] dark:text-[#C9D1D9]">
                          {tr.promptPreview}
                        </td>
                        <td className="py-2 px-3 text-right text-[11px] tabular-nums whitespace-nowrap">
                          <span className={tr.status === 'ok' ? 'text-[#3FB950]' : 'text-[#F85149]'}>
                            {tr.latencyMs} ms
                          </span>
                          <span className="block text-[10px] text-[#64748B]">
                            ~{tr.estTokens} tok · {tr.ragHits} RAG
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
