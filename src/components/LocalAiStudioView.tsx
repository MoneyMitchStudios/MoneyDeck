import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  Flame,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sliders,
  Trash2,
  Zap,
  X,
  History,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import type {
  ApiConnectionConfig,
  ArenaBenchmarkRecord,
  ArenaModelResult,
  LocalRuntimeOverview,
} from '../types/moneydeck';

interface LocalAiStudioViewProps {
  token: string;
  connections: ApiConnectionConfig[];
  onSendCommandToWorkbench: (command: string, label?: string) => void;
  onRefreshAudit: () => void;
}

type StudioTab = 'runtime' | 'arena' | 'modelfile';

const ARENA_PRESETS = [
  'Write a read-only PowerShell command to list the top 5 processes by memory usage and explain each column.',
  'Give me a safe PowerShell one-liner to check local listening TCP ports 3000, 443, and 11434 with owning process names.',
  'How should I size Ollama num_ctx and GPU layers for a 16 GB VRAM Windows workstation running qwen2.5-coder:14b?',
];

function formatBytesGb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0 GB';
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function LocalAiStudioView({
  token,
  connections,
  onSendCommandToWorkbench,
  onRefreshAudit,
}: LocalAiStudioViewProps) {
  const { mUrl } = usePrivacy();
  const { pushToast } = useToast();

  const [activeTab, setActiveTab] = useState<StudioTab>('runtime');

  // Local runtime state
  const [runtime, setRuntime] = useState<LocalRuntimeOverview | null>(null);
  const [loadingRuntime, setLoadingRuntime] = useState(false);
  const [pullName, setPullName] = useState('qwen2.5-coder:14b');
  const [pullProgress, setPullProgress] = useState<{
    model: string;
    status: string;
    pct: number;
  } | null>(null);
  const pullAbortRef = React.useRef<AbortController | null>(null);
  const [lmModelInput, setLmModelInput] = useState('');
  const [busyModel, setBusyModel] = useState<string | null>(null);
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<string | null>(null);
  const [runtimeNotice, setRuntimeNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Arena state
  const enabledConns = useMemo(
    () => connections.filter((c) => c.enabled && c.models.length > 0),
    [connections]
  );
  const defaultTargets = useMemo(() => {
    const picked: Array<{ connectionId: string; model: string }> = [];
    for (const c of enabledConns) {
      if (picked.length < 2) {
        picked.push({ connectionId: c.id, model: c.defaultModel || c.models[0] });
      }
    }
    if (picked.length === 1 && enabledConns[0]?.models.length > 1) {
      picked.push({ connectionId: enabledConns[0].id, model: enabledConns[0].models[1] });
    }
    return picked;
  }, [enabledConns]);

  const [arenaTargets, setArenaTargets] = useState<Array<{ connectionId: string; model: string }>>(
    []
  );
  const [arenaPrompt, setArenaPrompt] = useState(ARENA_PRESETS[0]);
  const [runningArena, setRunningArena] = useState(false);
  const [arenaResults, setArenaResults] = useState<ArenaModelResult[]>([]);
  const [arenaHistory, setArenaHistory] = useState<ArenaBenchmarkRecord[]>([]);
  const [arenaError, setArenaError] = useState<string | null>(null);

  // Modelfile builder state
  const [mfName, setMfName] = useState('moneydeck-sysops:latest');
  const [mfBase, setMfBase] = useState('qwen2.5-coder:14b');
  const [mfNumCtx, setMfNumCtx] = useState(16384);
  const [mfTemp, setMfTemp] = useState(0.2);
  const [mfNumGpu, setMfNumGpu] = useState('99');
  const [mfSystem, setMfSystem] = useState(
    'You are MoneyDeck Local SysOps Specialist running on a Windows 11 workstation. Always prefer safe, read-only PowerShell 7 inspection commands first and keep output concise.'
  );
  const [buildingMf, setBuildingMf] = useState(false);
  const [mfResult, setMfResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (arenaTargets.length === 0 && defaultTargets.length > 0) {
      setArenaTargets(defaultTargets);
    }
  }, [arenaTargets.length, defaultTargets]);

  const loadRuntime = useCallback(async () => {
    setLoadingRuntime(true);
    try {
      const data = await api.getLocalAiRuntime(token);
      setRuntime(data);
    } catch (err) {
      setRuntimeNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Unable to probe local AI runtimes.',
      });
    } finally {
      setLoadingRuntime(false);
    }
  }, [token]);

  const loadArenaHistory = useCallback(async () => {
    try {
      const res = await api.getArenaHistory(token);
      setArenaHistory(res.history);
    } catch {
      // Ignore
    }
  }, [token]);

  useEffect(() => {
    loadRuntime();
    loadArenaHistory();
  }, [loadRuntime, loadArenaHistory]);

  async function handleStreamPullModel() {
    const trimmed = pullName.trim();
    if (!trimmed || pullProgress) return;
    const controller = new AbortController();
    pullAbortRef.current = controller;
    setPullProgress({ model: trimmed, status: 'Connecting to local Ollama daemon...', pct: 0 });
    setRuntimeNotice(null);
    try {
      await api.streamOllamaPull(
        token,
        trimmed,
        {
          onProgress: (p) => {
            setPullProgress({
              model: trimmed,
              status: p.status || 'Downloading...',
              pct: p.pct ?? 0,
            });
          },
          onDone: (d) => {
            setRuntimeNotice({ ok: d.ok, text: d.message });
            if (d.ok) pushToast(`Pulled ${trimmed}`, 'success');
          },
          onError: (msg) => {
            setRuntimeNotice({ ok: false, text: msg });
          },
        },
        controller.signal
      );
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setRuntimeNotice({
          ok: false,
          text: err instanceof ApiError ? err.message : 'Ollama pull stream failed.',
        });
      }
    } finally {
      pullAbortRef.current = null;
      setPullProgress(null);
    }
  }

  function handleCancelPull() {
    pullAbortRef.current?.abort();
    pullAbortRef.current = null;
    setPullProgress(null);
    setRuntimeNotice({ ok: false, text: 'Model pull cancelled.' });
  }

  async function handleLmStudioAction(action: 'load' | 'unload', model?: string) {
    setBusyModel(`lms:${action}`);
    setRuntimeNotice(null);
    try {
      const res = await api.lmStudioAction(token, action, model?.trim() || '');
      setRuntimeNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      setRuntimeNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : `LM Studio ${action} failed.`,
      });
    } finally {
      setBusyModel(null);
    }
  }

  async function handleOllamaAction(
    action: 'pull' | 'load' | 'unload' | 'delete',
    model: string
  ) {
    const trimmed = model.trim();
    if (!trimmed || busyModel) return;
    setBusyModel(`${action}:${trimmed}`);
    setRuntimeNotice(null);
    setConfirmDeleteModel(null);
    try {
      const res = await api.ollamaAction(token, action, trimmed);
      setRuntimeNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      setRuntimeNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : `Ollama ${action} failed.`,
      });
    } finally {
      setBusyModel(null);
    }
  }

  async function handleRunArena(e: React.FormEvent) {
    e.preventDefault();
    if (!arenaPrompt.trim() || arenaTargets.length === 0 || runningArena) return;
    setRunningArena(true);
    setArenaError(null);
    setArenaResults([]);
    try {
      const res = await api.runModelArena(token, {
        prompt: arenaPrompt.trim(),
        targets: arenaTargets,
      });
      setArenaResults(res.results);
      onRefreshAudit();
      await loadArenaHistory();
    } catch (err) {
      setArenaError(err instanceof ApiError ? err.message : 'Model Arena run failed.');
    } finally {
      setRunningArena(false);
    }
  }

  const liveModelfilePreview = useMemo(() => {
    const ctx = Math.max(1024, Math.min(131072, Math.round(mfNumCtx || 8192)));
    const temp = Math.max(0, Math.min(2, Number(mfTemp || 0.2)));
    const lines = [
      `FROM ${mfBase.trim() || 'qwen2.5-coder:14b'}`,
      `PARAMETER num_ctx ${ctx}`,
      `PARAMETER temperature ${temp.toFixed(2)}`,
    ];
    const gpuNum = Number(mfNumGpu);
    if (mfNumGpu.trim() !== '' && Number.isFinite(gpuNum) && gpuNum >= 0) {
      lines.push(`PARAMETER num_gpu ${Math.min(128, Math.round(gpuNum))}`);
    }
    if (mfSystem.trim()) {
      lines.push(`SYSTEM """${mfSystem.trim().replace(/"""/g, "'''")}"""`);
    }
    return lines.join('\n') + '\n';
  }, [mfBase, mfNumCtx, mfTemp, mfNumGpu, mfSystem]);

  async function handleBuildModelfile(e: React.FormEvent) {
    e.preventDefault();
    if (!mfName.trim() || !mfBase.trim() || buildingMf) return;
    setBuildingMf(true);
    setMfResult(null);
    try {
      const res = await api.createOllamaModel(token, {
        modelName: mfName.trim(),
        baseModel: mfBase.trim(),
        systemPrompt: mfSystem,
        numCtx: mfNumCtx,
        temperature: mfTemp,
        numGpu: mfNumGpu.trim() !== '' ? Number(mfNumGpu) : undefined,
      });
      setMfResult({ ok: res.ok, message: res.message });
      onRefreshAudit();
      if (res.ok) await loadRuntime();
    } catch (err) {
      setMfResult({
        ok: false,
        message: err instanceof ApiError ? err.message : 'Failed to build custom Ollama model.',
      });
    } finally {
      setBuildingMf(false);
    }
  }

  function copyText(key: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Sub-tab Switcher */}
      <div
        role="tablist"
        aria-label="AI Studio and Models sections"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'runtime', label: 'Local Runtime & VRAM', icon: Cpu },
              { id: 'arena', label: 'Model Arena & Benchmark', icon: Flame },
              { id: 'modelfile', label: 'Modelfile Builder', icon: Sliders },
            ] as Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }> }>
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

        <button
          type="button"
          onClick={loadRuntime}
          disabled={loadingRuntime}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] text-[#111820] dark:text-[#E6EDF3] hover:border-[#3FB950] whitespace-nowrap"
        >
          <RefreshCw className={`w-3 h-3 ${loadingRuntime ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Probe Local Runtimes</span>
        </button>
      </div>

      {/* TAB 1: LOCAL RUNTIME & VRAM */}
      {activeTab === 'runtime' && (
        <div className="space-y-4">
          {/* Status Strip */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Ollama Daemon (Loopback)
                </h2>
                <span
                  className={`text-[11px] font-semibold ${
                    runtime?.ollamaAvailable
                      ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                      : 'text-[#B45309] dark:text-[#D29922]'
                  }`}
                >
                  {runtime?.ollamaAvailable ? 'ONLINE' : 'STANDBY'}
                </span>
              </div>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                Endpoint: {mUrl(runtime?.ollamaBaseUrl ?? 'http://127.0.0.1:11434')} ·{' '}
                {runtime?.installedModels.length ?? 0} installed · {runtime?.runningModels.length ?? 0} in VRAM
              </p>
            </div>

            <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  LM Studio Local Server
                </h2>
                <span
                  className={`text-[11px] font-semibold ${
                    runtime?.lmStudioAvailable
                      ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                      : 'text-[#64748B] dark:text-[#8B98A5]'
                  }`}
                >
                  {runtime?.lmStudioAvailable ? 'ONLINE' : 'NOT RUNNING'}
                </span>
              </div>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                Endpoint: {mUrl(runtime?.lmStudioBaseUrl ?? 'http://127.0.0.1:1234')} ·{' '}
                {runtime?.lmStudioModels.length ?? 0} loaded models
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={lmModelInput}
                  onChange={(e) => setLmModelInput(e.target.value)}
                  placeholder="Model key (optional for unload)"
                  className="flex-1 min-w-[140px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2 py-1 text-[11px]"
                />
                <button
                  type="button"
                  disabled={Boolean(busyModel) || !lmModelInput.trim()}
                  onClick={() => handleLmStudioAction('load', lmModelInput)}
                  className="px-2 py-1 text-[10px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] disabled:opacity-45"
                >
                  Load (lms)
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyModel)}
                  onClick={() => handleLmStudioAction('unload', lmModelInput)}
                  className="px-2 py-1 text-[10px] font-semibold tui-pane border border-[#D29922] text-[#B45309] dark:text-[#D29922] disabled:opacity-45"
                >
                  Unload All
                </button>
              </div>
            </div>
          </div>

          {runtimeNotice && (
            <div
              role="status"
              className={`px-3.5 py-2.5 text-xs tui-pane border ${
                runtimeNotice.ok
                  ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#A7F3D0] dark:border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                  : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#FECACA] dark:border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
              }`}
            >
              {runtimeNotice.text}
            </div>
          )}

          {runtime?.note && (
            <div className="px-4 py-3 text-xs tui-pane border border-[#D29922]/50 bg-[#FFFBEB] dark:bg-[#221A0B] text-[#92400E] dark:text-[#E6C574]">
              {runtime.note}
            </div>
          )}

          {/* Pull New Model Bar with Live SSE Progress */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Pull Local Model into Ollama (Live SSE Stream)
              </h3>
              <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                Loopback-only SSRF protected
              </span>
            </div>
            <div className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="ollama-pull-input" className="sr-only">
                  Ollama model tag to pull
                </label>
                <input
                  id="ollama-pull-input"
                  type="text"
                  value={pullName}
                  onChange={(e) => setPullName(e.target.value)}
                  placeholder="e.g. qwen2.5-coder:14b, deepseek-r1:14b, llama3.2:latest"
                  className="flex-1 min-w-[220px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                />
                {pullProgress ? (
                  <button
                    type="button"
                    onClick={handleCancelPull}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Cancel Pull</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(busyModel) || !pullName.trim()}
                    onClick={handleStreamPullModel}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Pull Model</span>
                  </button>
                )}
              </div>
              {pullProgress && (
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-center justify-between text-[#111820] dark:text-[#E6EDF3]">
                    <span>
                      {pullProgress.model}: {pullProgress.status}
                    </span>
                    <span className="tabular-nums font-semibold">{pullProgress.pct}%</span>
                  </div>
                  <div className="h-2 bg-[#E2E8F0] dark:bg-[#1E262E] overflow-hidden">
                    <div
                      className="h-2 bg-[#0284C7] dark:bg-[#3FB950] transition-all"
                      style={{ width: `${Math.max(4, pullProgress.pct)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="px-4 pb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[#64748B] dark:text-[#8B98A5]">Popular:</span>
              {['qwen2.5-coder:14b', 'deepseek-r1:14b', 'llama3.2:latest', 'phi4:14b', 'mistral:7b'].map(
                (preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPullName(preset)}
                    className="px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#3FB950] hover:text-[#3FB950]"
                  >
                    {preset}
                  </button>
                )
              )}
            </div>
          </section>

          {/* Active VRAM Loaded Models */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Active GPU / VRAM Residency (ollama ps)
              </h3>
              <span className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                {runtime?.runningModels.length ?? 0} loaded
              </span>
            </div>
            <div className="p-4">
              {!runtime || runtime.runningModels.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#8B98A5]">
                  No local models are currently pinned in GPU VRAM. Click Load VRAM on any installed model below to warm it up, or unload idle models to reclaim GPU memory.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {runtime.runningModels.map((rm) => (
                    <div
                      key={rm.name}
                      className="p-3 tui-pane border border-[#3FB950]/40 bg-[#FAFBF9] dark:bg-[#0D1115] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#111820] dark:text-[#3FB950] truncate">
                          {rm.name}
                        </p>
                        <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums mt-0.5">
                          VRAM: {formatBytesGb(rm.sizeVramBytes)} / Total: {formatBytesGb(rm.sizeBytes)} ·{' '}
                          {rm.processorSummary}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(busyModel)}
                        onClick={() => handleOllamaAction('unload', rm.name)}
                        className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#D29922] text-[#B45309] dark:text-[#D29922] hover:bg-[#D29922]/10 whitespace-nowrap"
                      >
                        Unload VRAM
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Installed Ollama Models Table */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Installed Local Ollama Weights
              </h3>
              <span className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                {runtime?.installedModels.length ?? 0} models
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <th className="py-2 px-4">Model Tag</th>
                    <th className="py-2 px-3">Params / Quant</th>
                    <th className="py-2 px-3">Disk Size</th>
                    <th className="py-2 px-4 text-right">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                  {!runtime || runtime.installedModels.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                        No installed Ollama models detected on loopback yet.
                      </td>
                    </tr>
                  ) : (
                    runtime.installedModels.map((m) => (
                      <tr key={m.name} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                        <td className="py-2.5 px-4 font-semibold text-[#111820] dark:text-[#E6EDF3]">
                          {m.name}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-[#475569] dark:text-[#8B98A5]">
                          {[m.family, m.parameterSize, m.quantization].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] tabular-nums text-[#475569] dark:text-[#8B98A5]">
                          <span>{formatBytesGb(m.sizeBytes)}</span>
                          <span className="ml-2 px-1.5 py-0.5 text-[10px] border border-[#0284C7]/40 text-[#0369A1] dark:border-[#FF8A00]/40 dark:text-[#FF8A00]">
                            ~{((m.sizeBytes * 1.18) / (1024 * 1024 * 1024)).toFixed(1)} GB VRAM
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={Boolean(busyModel)}
                              onClick={() => handleOllamaAction('load', m.name)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] hover:bg-[#3FB950]/10"
                            >
                              <Zap className="w-3 h-3" aria-hidden="true" />
                              <span>Load VRAM</span>
                            </button>
                            {confirmDeleteModel === m.name ? (
                              <button
                                type="button"
                                disabled={Boolean(busyModel)}
                                onClick={() => handleOllamaAction('delete', m.name)}
                                className="px-2 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                              >
                                Confirm Delete
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteModel(m.name)}
                                aria-label={`Delete model ${m.name}`}
                                className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] hover:border-[#F85149] hover:text-[#F85149]"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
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

      {/* TAB 2: MODEL ARENA & BENCHMARK */}
      {activeTab === 'arena' && (
        <div className="space-y-4">
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Model Arena · Side-by-Side Local vs Cloud Benchmark
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Compare up to 3 models across Gemini, Local Ollama, LM Studio, OpenAI, Claude, or OpenRouter on the exact same prompt.
                </p>
              </div>
              {arenaTargets.length < 3 && enabledConns.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setArenaTargets((prev) => [
                      ...prev,
                      {
                        connectionId: enabledConns[0].id,
                        model: enabledConns[0].defaultModel || enabledConns[0].models[0],
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0D1115] hover:border-[#3FB950]"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  <span>Add Competitor ({arenaTargets.length}/3)</span>
                </button>
              )}
            </div>

            <form onSubmit={handleRunArena} className="p-4 space-y-3">
              {/* Competitor Selectors */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {arenaTargets.map((target, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[#1D4ED8] dark:text-[#58A6FF]">
                        Slot #{idx + 1}
                      </span>
                      {arenaTargets.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setArenaTargets((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-[#64748B] hover:text-[#F85149]"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <select
                      aria-label={`Arena slot ${idx + 1} model`}
                      value={`${target.connectionId}::${target.model}`}
                      onChange={(e) => {
                        const [connId, mod] = e.target.value.split('::');
                        if (!connId || !mod) return;
                        setArenaTargets((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { connectionId: connId, model: mod } : item
                          )
                        );
                      }}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2 py-1.5 text-[11px]"
                    >
                      {enabledConns.map((c) => (
                        <optgroup key={c.id} label={c.name}>
                          {c.models.map((m) => (
                            <option key={`${c.id}::${m}`} value={`${c.id}::${m}`}>
                              {m}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {/* Prompt Box */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="arena-prompt" className="text-[11px] font-semibold">
                    Benchmark Prompt
                  </label>
                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                    {ARENA_PRESETS.map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setArenaPrompt(p)}
                        className="px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#58A6FF]"
                      >
                        Preset #{i + 1}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  id="arena-prompt"
                  rows={3}
                  value={arenaPrompt}
                  onChange={(e) => setArenaPrompt(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs"
                />
              </div>

              {arenaError && (
                <div role="alert" className="px-3 py-2 text-xs tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]">
                  {arenaError}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={runningArena || !arenaPrompt.trim() || arenaTargets.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{runningArena ? 'Benchmarking Models...' : 'Run Side-by-Side Comparison'}</span>
                </button>
              </div>
            </form>
          </section>

          {arenaResults.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3">
              {arenaResults.map((res, idx) => (
                <article
                  key={`${res.connectionId}-${res.model}-${idx}`}
                  className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-col justify-between overflow-hidden"
                >
                  <div className="px-3.5 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate text-[#111820] dark:text-[#E6EDF3]">
                        {res.model}
                      </span>
                      <span
                        className={`text-[10px] font-semibold ${
                          res.ok ? 'text-[#1E6F3C] dark:text-[#3FB950]' : 'text-[#F85149]'
                        }`}
                      >
                        {res.ok ? `${res.latencyMs} ms · ${res.tokensPerSec} tok/s` : 'ERROR'}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate">
                      {res.connectionName} · ~{res.estTokens} est tokens
                    </p>
                  </div>

                  <div className="p-3.5 space-y-2.5 flex-1">
                    {res.ok ? (
                      <>
                        <p className="text-xs text-[#111820] dark:text-[#C9D1D9] whitespace-pre-wrap leading-relaxed">
                          {res.answer}
                        </p>
                        {res.proposedCommand && (
                          <div className="tui-pane border border-[#263038] bg-[#07090B] p-2.5 space-y-2">
                            <code className="block text-[11px] text-[#3FB950] break-all">
                              {res.proposedCommand}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                onSendCommandToWorkbench(
                                  res.proposedCommand!,
                                  `Arena (${res.model})`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#3FB950] text-[#3FB950] hover:bg-[#3FB950]/10"
                            >
                              <Send className="w-3 h-3" aria-hidden="true" />
                              <span>Load in Workbench</span>
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-[#B91C1C] dark:text-[#F85149]">{res.error}</p>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
          {/* Persistent Arena Benchmark History */}
          {arenaHistory.length > 0 && (
            <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
                  <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Saved Benchmark History ({arenaHistory.length})
                  </h3>
                </div>
              </div>
              <div className="divide-y divide-[#CBD2D9] dark:divide-[#263038] max-h-64 overflow-y-auto console-scroll text-xs">
                {arenaHistory.map((rec) => (
                  <div key={rec.id} className="p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-[#111820] dark:text-[#E6EDF3] truncate max-w-xl">
                        {rec.promptPreview}
                      </span>
                      <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums shrink-0">
                        {new Date(rec.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2 text-[10px]">
                      {rec.results.map((r, i) => (
                        <span
                          key={i}
                          className={`px-2 py-0.5 tui-pane border tabular-nums ${
                            r.ok
                              ? 'border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                              : 'border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
                          }`}
                        >
                          {r.model}: {r.ok ? `${r.latencyMs}ms · ${r.tokensPerSec} tok/s` : 'ERR'}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 3: MODELFILE BUILDER */}
      {activeTab === 'modelfile' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleBuildModelfile}
            className="lg:col-span-7 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24]">
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Custom Ollama Modelfile Builder
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Bake custom context window, GPU offload layers, temperature, and specialist system instructions into a reusable local model.
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="mf-name" className="block text-[11px] font-semibold">
                    Custom Model Name
                  </label>
                  <input
                    id="mf-name"
                    type="text"
                    required
                    value={mfName}
                    onChange={(e) => setMfName(e.target.value)}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="mf-base" className="block text-[11px] font-semibold">
                    Base Ollama Model (FROM)
                  </label>
                  <input
                    id="mf-base"
                    type="text"
                    required
                    value={mfBase}
                    onChange={(e) => setMfBase(e.target.value)}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="mf-ctx" className="block text-[11px] font-semibold">
                    Context Window (num_ctx)
                  </label>
                  <select
                    id="mf-ctx"
                    value={mfNumCtx}
                    onChange={(e) => setMfNumCtx(Number(e.target.value))}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    {[4096, 8192, 16384, 32768, 65536, 131072].map((v) => (
                      <option key={v} value={v}>
                        {v.toLocaleString()} tokens
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="mf-temp" className="block text-[11px] font-semibold">
                    Temperature ({mfTemp.toFixed(2)})
                  </label>
                  <input
                    id="mf-temp"
                    type="number"
                    min={0}
                    max={2}
                    step={0.05}
                    value={mfTemp}
                    onChange={(e) => setMfTemp(Number(e.target.value))}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="mf-gpu" className="block text-[11px] font-semibold">
                    GPU Layers (num_gpu)
                  </label>
                  <input
                    id="mf-gpu"
                    type="number"
                    min={0}
                    max={128}
                    value={mfNumGpu}
                    onChange={(e) => setMfNumGpu(e.target.value)}
                    placeholder="99 = full GPU"
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="mf-system" className="block text-[11px] font-semibold">
                  SYSTEM Prompt
                </label>
                <textarea
                  id="mf-system"
                  rows={5}
                  value={mfSystem}
                  onChange={(e) => setMfSystem(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs"
                />
              </div>

              {mfResult && (
                <div
                  role="status"
                  className={`px-3 py-2 text-xs tui-pane border ${
                    mfResult.ok
                      ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                      : 'bg-[#FFFBEB] dark:bg-[#221A0B] border-[#D29922]/50 text-[#92400E] dark:text-[#E6C574]'
                  }`}
                >
                  {mfResult.message}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={buildingMf}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{buildingMf ? 'Building in Ollama...' : 'Build in Local Ollama'}</span>
                </button>
              </div>
            </div>
          </form>

          <section className="lg:col-span-5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Live Modelfile Preview
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onSendCommandToWorkbench(
                      `ollama run ${mfName.trim() || 'moneydeck-sysops:latest'} "Verify system readiness"`,
                      'Modelfile Test'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]"
                >
                  <Send className="w-3 h-3" aria-hidden="true" />
                  <span>Test in Workbench</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyText('modelfile', liveModelfilePreview)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                >
                  {copiedKey === 'modelfile' ? (
                    <Check className="w-3 h-3 text-[#3FB950]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                  <span>{copiedKey === 'modelfile' ? 'Copied' : 'Copy Modelfile'}</span>
                </button>
              </div>
            </div>
            <pre className="flex-1 bg-[#07090B] text-[#3FB950] text-[11px] p-4 overflow-auto console-scroll leading-relaxed whitespace-pre-wrap">
              {liveModelfilePreview}
            </pre>
            <div className="px-4 py-2 border-t border-[#CBD2D9] dark:border-[#263038] text-[11px] text-[#64748B] dark:text-[#8B98A5]">
              CLI equivalent: <code>ollama create {mfName || 'custom'} -f Modelfile</code>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
