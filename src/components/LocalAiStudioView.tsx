import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  Flame,
  Globe,
  HardDrive,
  History,
  Layers,
  Package,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  Sliders,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import { InlineProgressBar, useTransferProgress } from '../lib/TransferProgressContext';
import { ApiConnectionsPanel } from './ApiConnectionsPanel';
import type {
  ApiConnectionConfig,
  ArenaBenchmarkRecord,
  ArenaModelResult,
  HuggingFaceGgufFile,
  HuggingFaceGgufRepo,
  LocalAiModelCatalogItem,
  LocalAiSoftwareActionResult,
  LocalGgufFileEntry,
  LocalRuntimeOverview,
} from '../types/moneydeck';

interface LocalAiStudioViewProps {
  token: string;
  connections: ApiConnectionConfig[];
  onConnectionsUpdated?: (connections: ApiConnectionConfig[]) => void;
  onSendCommandToWorkbench: (command: string, label?: string) => void;
  onRefreshAudit: () => void;
}

type StudioTab = 'runtime' | 'huggingface' | 'providers' | 'arena' | 'modelfile';

const ARENA_PRESETS = [
  'Write a read-only PowerShell command to list the top 5 processes by memory usage and explain each column.',
  'Give me a safe PowerShell one-liner to check local listening TCP ports 3000, 443, and 11434 with owning process names.',
  'How should I size Ollama num_ctx and GPU layers for a 16 GB VRAM Windows workstation running qwen2.5-coder:14b?',
];

const FALLBACK_CATALOG: LocalAiModelCatalogItem[] = [
  {
    id: 'cat-qwen25-coder-14b',
    title: 'Qwen 2.5 Coder 14B',
    ollamaTag: 'qwen2.5-coder:14b',
    lmStudioKey: 'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
    parameterSize: '14B',
    quantization: 'Q4_K_M',
    approxDiskGb: 9.0,
    approxVramGb: 10.6,
    category: 'Coding & PowerShell',
    description:
      'Flagship local PowerShell, TypeScript, and Windows scripting model for 12–16 GB VRAM GPUs.',
  },
  {
    id: 'cat-qwen25-coder-7b',
    title: 'Qwen 2.5 Coder 7B',
    ollamaTag: 'qwen2.5-coder:7b',
    lmStudioKey: 'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
    parameterSize: '7B',
    quantization: 'Q4_K_M',
    approxDiskGb: 4.7,
    approxVramGb: 5.8,
    category: 'Coding & PowerShell',
    description: 'Fast local coding and command synthesis model sized for 6–8 GB VRAM GPUs.',
  },
  {
    id: 'cat-deepseek-r1-14b',
    title: 'DeepSeek R1 Distill 14B',
    ollamaTag: 'deepseek-r1:14b',
    lmStudioKey: 'lmstudio-community/DeepSeek-R1-Distill-Qwen-14B-GGUF',
    parameterSize: '14B',
    quantization: 'Q4_K_M',
    approxDiskGb: 9.0,
    approxVramGb: 10.8,
    category: 'Reasoning & SysOps',
    description:
      'Chain-of-thought reasoning specialist for root-cause Windows diagnostics, Logcat triage, and security audits.',
  },
  {
    id: 'cat-llama32-3b',
    title: 'Llama 3.2 3B Instruct',
    ollamaTag: 'llama3.2:latest',
    lmStudioKey: 'lmstudio-community/Llama-3.2-3B-Instruct-GGUF',
    parameterSize: '3B',
    quantization: 'Q4_K_M',
    approxDiskGb: 2.0,
    approxVramGb: 2.8,
    category: 'Fast Lightweight',
    description:
      'Ultra-low-latency general assistant that runs at high tokens/sec even on modest GPUs or CPU-only PCs.',
  },
  {
    id: 'cat-phi4-14b',
    title: 'Microsoft Phi-4 14B',
    ollamaTag: 'phi4:14b',
    lmStudioKey: 'lmstudio-community/phi-4-GGUF',
    parameterSize: '14B',
    quantization: 'Q4_K_M',
    approxDiskGb: 9.1,
    approxVramGb: 10.9,
    category: 'Reasoning & SysOps',
    description:
      'Dense reasoning, structured JSON output, and Windows engineering knowledge from Microsoft Research.',
  },
  {
    id: 'cat-gemma3-12b',
    title: 'Google Gemma 3 12B',
    ollamaTag: 'gemma3:12b',
    lmStudioKey: 'lmstudio-community/gemma-3-12b-it-GGUF',
    parameterSize: '12B',
    quantization: 'Q4_K_M',
    approxDiskGb: 8.1,
    approxVramGb: 9.6,
    category: 'Vision & Multimodal',
    description:
      'Multimodal local weights with strong instruction following, long context, and technical summarization.',
  },
];

function formatBytesGb(bytes: number): string {
  if (!bytes || bytes <= 0) return '0.0 GB';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function vramFitBadge(fit: HuggingFaceGgufFile['vramFit']) {
  if (fit === 'fits-vram') {
    return {
      label: 'FITS IN VRAM',
      cls: 'border-[#3FB950]/60 bg-[#3FB950]/10 text-[#1E6F3C] dark:text-[#3FB950]',
    };
  }
  if (fit === 'partial-offload') {
    return {
      label: 'PARTIAL OFFLOAD',
      cls: 'border-[#D29922]/60 bg-[#D29922]/10 text-[#B45309] dark:text-[#D29922]',
    };
  }
  return {
    label: 'CPU ONLY',
    cls: 'border-[#F85149]/60 bg-[#F85149]/10 text-[#B91C1C] dark:text-[#F85149]',
  };
}

export function LocalAiStudioView({
  token,
  connections,
  onConnectionsUpdated,
  onSendCommandToWorkbench,
  onRefreshAudit,
}: LocalAiStudioViewProps) {
  const { mUrl, mPath } = usePrivacy();
  const { pushToast } = useToast();
  const telemetry = useTelemetryStore();
  const transfer = useTransferProgress();

  const [activeTab, setActiveTab] = useState<StudioTab>('runtime');

  // Local runtime state — pre-hydrated from background telemetry store
  const [runtime, setRuntime] = useState<LocalRuntimeOverview | null>(
    () => telemetry.localAiRuntime
  );
  const [loadingRuntime, setLoadingRuntime] = useState(false);
  const [pullName, setPullName] = useState('qwen2.5-coder:14b');
  const [pullProgress, setPullProgress] = useState<{
    model: string;
    status: string;
    pct: number;
    completed?: number;
    total?: number;
    speedBps?: number;
    etaSec?: number;
  } | null>(null);
  const pullAbortRef = React.useRef<AbortController | null>(null);
  const [lmModelInput, setLmModelInput] = useState('');
  const [busyModel, setBusyModel] = useState<string | null>(null);
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<string | null>(null);
  const [runtimeNotice, setRuntimeNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Software installer / service starter / CLI download state
  const [softwareBusy, setSoftwareBusy] = useState<string | null>(null);
  const [softwareProgressTask, setSoftwareProgressTask] = useState<{
    label: string;
    subtitle: string;
    pct: number;
  } | null>(null);
  const [softwareActionResult, setSoftwareActionResult] =
    useState<LocalAiSoftwareActionResult | null>(null);
  const [catalogCategoryFilter, setCatalogCategoryFilter] = useState<string>('ALL');

  // HuggingFace GGUF Downloader state
  const [hfQuery, setHfQuery] = useState('');
  const [hfCategoryFilter, setHfCategoryFilter] = useState<string>('ALL');
  const [hfRepos, setHfRepos] = useState<HuggingFaceGgufRepo[]>([]);
  const [hfVramTotalGb, setHfVramTotalGb] = useState<number>(16);
  const [hfSource, setHfSource] = useState<'huggingface-live' | 'curated-registry'>('curated-registry');
  const [loadingHf, setLoadingHf] = useState(false);
  const [localGgufFiles, setLocalGgufFiles] = useState<LocalGgufFileEntry[]>([]);
  const [localGgufFolder] = useState<string>('models/gguf');
  const [hfDownloadState, setHfDownloadState] = useState<{
    repoId: string;
    fileName: string;
    status: string;
    pct: number;
    completed: number;
    total: number;
    speedBps: number;
    etaSec: number | null;
  } | null>(null);
  const hfAbortRef = React.useRef<AbortController | null>(null);
  const [importingGgufFile, setImportingGgufFile] = useState<string | null>(null);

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

  const detectedGpuVramGb = useMemo(() => {
    const vramMb = telemetry.latestResource?.gpu?.memoryTotalMb ?? 0;
    if (vramMb > 0) {
      return Math.round((vramMb / 1024) * 10) / 10;
    }
    return 16;
  }, [telemetry.latestResource]);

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

  const loadHfData = useCallback(
    async (queryText = '') => {
      setLoadingHf(true);
      try {
        const [searchRes, localRes] = await Promise.all([
          api.searchHuggingFaceGguf(token, queryText, 'ALL'),
          api.getLocalGgufFiles(token),
        ]);
        setHfRepos(searchRes.repos);
        setHfVramTotalGb(searchRes.hostVramGb || detectedGpuVramGb);
        setHfSource(searchRes.source);
        setLocalGgufFiles(localRes.files);
      } catch {
        // Ignore transient search errors
      } finally {
        setLoadingHf(false);
      }
    },
    [token, detectedGpuVramGb]
  );

  useEffect(() => {
    if (telemetry.localAiRuntime) {
      setRuntime(telemetry.localAiRuntime);
    }
  }, [telemetry.localAiRuntime]);

  useEffect(() => {
    if (!telemetry.localAiRuntime) {
      loadRuntime();
    }
    loadArenaHistory();
    loadHfData('');
  }, [loadRuntime, loadArenaHistory, loadHfData, telemetry.localAiRuntime]);

  async function handleInstallSoftware(target: 'ollama' | 'lmstudio') {
    if (softwareBusy) return;
    const taskId = `sw-install-${target}`;
    const title = target === 'ollama' ? 'Installing Ollama Runtime' : 'Installing LM Studio';
    setSoftwareBusy(`install:${target}`);
    setSoftwareProgressTask({
      label: title,
      subtitle: 'Running Windows Winget / setup script...',
      pct: 35,
    });
    setRuntimeNotice(null);
    transfer.startTask({
      id: taskId,
      category: 'software-install',
      title,
      subtitle: 'Preparing local Windows setup script...',
      pct: 35,
    });
    try {
      const res = await api.installLocalAiSoftware(token, {
        target,
        initialModel: pullName.trim() || 'qwen2.5-coder:14b',
      });
      setSoftwareActionResult(res);
      setRuntimeNotice({ ok: res.ok, text: res.message });
      transfer.completeTask(taskId, res.message);
      pushToast(
        res.executedOnHost
          ? `Installed ${target === 'ollama' ? 'Ollama' : 'LM Studio'} on host`
          : `Prepared 1-Click ${target === 'ollama' ? 'Ollama' : 'LM Studio'} installer script`,
        res.ok ? 'success' : 'warning'
      );
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : `Failed to run ${target} installer action.`;
      transfer.failTask(taskId, msg);
      setRuntimeNotice({ ok: false, text: msg });
    } finally {
      setSoftwareBusy(null);
      setSoftwareProgressTask(null);
    }
  }

  async function handleStartServer(target: 'ollama' | 'lmstudio') {
    if (softwareBusy) return;
    const taskId = `sw-start-${target}`;
    const title =
      target === 'ollama'
        ? 'Starting Ollama Loopback Daemon (:11434)'
        : 'Starting LM Studio Server (:1234)';
    setSoftwareBusy(`start:${target}`);
    setSoftwareProgressTask({
      label: title,
      subtitle: 'Booting local inference listener...',
      pct: 50,
    });
    setRuntimeNotice(null);
    transfer.startTask({
      id: taskId,
      category: 'software-install',
      title,
      subtitle: 'Booting local inference listener...',
      pct: 50,
    });
    try {
      const res = await api.startLocalAiServer(token, target);
      setSoftwareActionResult(res);
      setRuntimeNotice({ ok: res.ok, text: res.message });
      transfer.completeTask(taskId, res.message);
      pushToast(res.message, res.ok ? 'success' : 'warning');
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : `Failed to start local ${target} server.`;
      transfer.failTask(taskId, msg);
      setRuntimeNotice({ ok: false, text: msg });
    } finally {
      setSoftwareBusy(null);
      setSoftwareProgressTask(null);
    }
  }

  async function handleCatalogDownload(target: 'ollama' | 'lmstudio', modelTag: string) {
    const trimmed = modelTag.trim();
    if (!trimmed) return;

    if (target === 'ollama' && runtime?.ollamaAvailable) {
      setPullName(trimmed);
      await handleStreamPullModelWithTag(trimmed);
      return;
    }

    if (softwareBusy) return;
    const taskId = `model-dl-${target}-${trimmed}`;
    setSoftwareBusy(`dl:${target}:${trimmed}`);
    setSoftwareProgressTask({
      label: `Downloading ${trimmed}`,
      subtitle: `Dispatching ${target.toUpperCase()} model download...`,
      pct: 45,
    });
    setRuntimeNotice(null);
    transfer.startTask({
      id: taskId,
      category: 'model-pull',
      title: `Download ${trimmed} (${target.toUpperCase()})`,
      subtitle: 'Preparing local CLI pull...',
      pct: 45,
    });
    try {
      const res = await api.downloadLocalAiModel(token, {
        target,
        model: trimmed,
      });
      setSoftwareActionResult(res);
      setRuntimeNotice({ ok: res.ok, text: res.message });
      transfer.completeTask(taskId, res.message);
      pushToast(res.message, res.ok ? 'success' : 'warning');
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : `Failed to download ${trimmed} via ${target}.`;
      transfer.failTask(taskId, msg);
      setRuntimeNotice({ ok: false, text: msg });
    } finally {
      setSoftwareBusy(null);
      setSoftwareProgressTask(null);
    }
  }

  async function handleStreamPullModelWithTag(tagToPull: string) {
    const trimmed = tagToPull.trim();
    if (!trimmed || pullProgress) return;
    const controller = new AbortController();
    pullAbortRef.current = controller;
    const taskId = `ollama-pull-${trimmed}`;
    const startedAt = Date.now();
    setPullProgress({
      model: trimmed,
      status: 'Connecting to local Ollama daemon...',
      pct: 0,
    });
    setRuntimeNotice(null);
    transfer.startTask({
      id: taskId,
      category: 'model-pull',
      title: `Ollama Pull: ${trimmed}`,
      subtitle: 'Connecting to local Ollama daemon...',
      pct: 0,
      onCancel: () => handleCancelPull(),
    });
    try {
      await api.streamOllamaPull(
        token,
        trimmed,
        {
          onProgress: (p) => {
            const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
            const completed = p.completed ?? 0;
            const total = p.total ?? 0;
            const speedBps = completed > 0 ? Math.round(completed / elapsedSec) : undefined;
            const etaSec =
              speedBps && total > completed
                ? Math.max(1, Math.round((total - completed) / speedBps))
                : undefined;
            setPullProgress({
              model: trimmed,
              status: p.status || 'Downloading...',
              pct: p.pct ?? 0,
              completed,
              total,
              speedBps,
              etaSec,
            });
            transfer.updateTask(taskId, {
              subtitle: p.status || 'Downloading model layers...',
              pct: p.pct ?? 0,
              completedBytes: completed || undefined,
              totalBytes: total || undefined,
              speedBps,
              etaSec,
            });
          },
          onDone: (d) => {
            setRuntimeNotice({ ok: d.ok, text: d.message });
            if (d.ok) {
              transfer.completeTask(taskId, d.message);
              pushToast(`Pulled ${trimmed}`, 'success');
            } else {
              transfer.failTask(taskId, d.message);
            }
          },
          onError: async (msg) => {
            if (/unreachable|ECONNREFUSED|fetch failed/i.test(msg)) {
              const cliRes = await api
                .downloadLocalAiModel(token, { target: 'ollama', model: trimmed })
                .catch(() => null);
              if (cliRes) {
                setSoftwareActionResult(cliRes);
                setRuntimeNotice({ ok: cliRes.ok, text: cliRes.message });
                transfer.completeTask(taskId, cliRes.message);
                return;
              }
            }
            transfer.failTask(taskId, msg);
            setRuntimeNotice({ ok: false, text: msg });
          },
        },
        controller.signal
      );
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        const msg = err instanceof ApiError ? err.message : 'Ollama pull stream failed.';
        transfer.failTask(taskId, msg);
        setRuntimeNotice({ ok: false, text: msg });
      }
    } finally {
      pullAbortRef.current = null;
      setPullProgress(null);
    }
  }

  async function handleStreamPullModel() {
    await handleStreamPullModelWithTag(pullName);
  }

  function handleCancelPull() {
    pullAbortRef.current?.abort();
    pullAbortRef.current = null;
    setPullProgress(null);
    setRuntimeNotice({ ok: false, text: 'Model pull cancelled.' });
  }

  async function handleHfSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    await loadHfData(hfQuery.trim());
  }

  async function handleStartHfDownload(repoId: string, file: HuggingFaceGgufFile) {
    if (hfDownloadState) return;
    const controller = new AbortController();
    hfAbortRef.current = controller;
    const taskId = `hf-gguf-${repoId}-${file.filename}`;
    setHfDownloadState({
      repoId,
      fileName: file.filename,
      status: 'Opening HTTPS stream to HuggingFace Hub...',
      pct: 1,
      completed: 0,
      total: file.sizeBytes || Math.round(file.sizeGb * 1024 * 1024 * 1024),
      speedBps: 0,
      etaSec: null,
    });
    transfer.startTask({
      id: taskId,
      category: 'gguf-download',
      title: `GGUF: ${file.filename}`,
      subtitle: `${repoId} (${file.quantization})`,
      pct: 1,
      completedBytes: 0,
      totalBytes: file.sizeBytes || Math.round(file.sizeGb * 1024 * 1024 * 1024),
      onCancel: () => handleCancelHfDownload(taskId),
    });

    try {
      const outcome = await api.streamHuggingFaceGgufDownload(
        token,
        {
          repoId,
          filename: file.filename,
          expectedBytes: file.sizeBytes || Math.round(file.sizeGb * 1024 * 1024 * 1024),
        },
        (p) => {
          if (p.done) return;
          const pct = p.pct ?? 2;
          const completed = p.downloadedBytes ?? 0;
          const total = p.totalBytes ?? file.sizeBytes ?? 0;
          const speedBps = p.speedBytesPerSec ?? 0;
          const etaSec = p.etaSeconds ?? null;
          const status = p.status || 'Streaming GGUF weights...';
          setHfDownloadState({
            repoId,
            fileName: file.filename,
            status,
            pct,
            completed,
            total,
            speedBps,
            etaSec,
          });
          transfer.updateTask(taskId, {
            subtitle: status,
            pct,
            completedBytes: completed,
            totalBytes: total,
            speedBps,
            etaSec,
          });
        },
        controller.signal
      );

      if (outcome.ok) {
        transfer.completeTask(taskId, outcome.message);
        pushToast(outcome.message, 'success');
        if (outcome.localFiles) {
          setLocalGgufFiles(outcome.localFiles);
        } else {
          const localRes = await api.getLocalGgufFiles(token);
          setLocalGgufFiles(localRes.files);
        }
      } else {
        transfer.failTask(taskId, outcome.message || 'GGUF download did not complete.');
        pushToast(outcome.message || 'GGUF download did not complete.', 'warning');
      }
      onRefreshAudit();
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        const msg = err instanceof ApiError ? err.message : 'HuggingFace GGUF download failed.';
        transfer.failTask(taskId, msg);
        pushToast(msg, 'error');
      }
    } finally {
      hfAbortRef.current = null;
      setHfDownloadState(null);
    }
  }

  function handleCancelHfDownload(taskId?: string) {
    hfAbortRef.current?.abort();
    hfAbortRef.current = null;
    setHfDownloadState(null);
    if (taskId) {
      transfer.failTask(taskId, 'Cancelled by user');
    }
    pushToast('Cancelled HuggingFace GGUF download.', 'warning');
  }

  async function handleImportGgufToOllama(entry: LocalGgufFileEntry) {
    if (importingGgufFile) return;
    const baseTag = entry.filename
      .replace(/\.gguf$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-');
    const modelName = `${baseTag}:local`;
    const taskId = `import-gguf-${entry.filename}`;
    setImportingGgufFile(entry.filename);
    transfer.startTask({
      id: taskId,
      category: 'model-pull',
      title: `Register GGUF in Ollama: ${modelName}`,
      subtitle: `Building Modelfile from ${entry.relativePath}...`,
      pct: 50,
    });
    try {
      const res = await api.importLocalGgufToOllama(token, {
        filename: entry.filename,
        modelName,
      });
      transfer.completeTask(taskId, res.message);
      pushToast(res.message, res.ok ? 'success' : 'warning');
      onRefreshAudit();
      await loadRuntime();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to register GGUF in Ollama.';
      transfer.failTask(taskId, msg);
      pushToast(msg, 'error');
    } finally {
      setImportingGgufFile(null);
    }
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
    const taskId = `arena-bench-${Date.now()}`;
    setRunningArena(true);
    setArenaError(null);
    setArenaResults([]);
    transfer.startTask({
      id: taskId,
      category: 'benchmark-scan',
      title: `Model Arena Benchmark (${arenaTargets.length} models)`,
      subtitle: 'Evaluating side-by-side latency & token throughput...',
      pct: 40,
    });
    try {
      const res = await api.runModelArena(token, {
        prompt: arenaPrompt.trim(),
        targets: arenaTargets,
      });
      setArenaResults(res.results);
      transfer.completeTask(taskId, `Benchmarked ${res.results.length} models.`);
      onRefreshAudit();
      await loadArenaHistory();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Model Arena run failed.';
      transfer.failTask(taskId, msg);
      setArenaError(msg);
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

  const catalogItems = runtime?.catalogModels?.length
    ? runtime.catalogModels
    : FALLBACK_CATALOG;
  const filteredCatalog = useMemo(() => {
    if (catalogCategoryFilter === 'ALL') return catalogItems;
    return catalogItems.filter((item) => item.category === catalogCategoryFilter);
  }, [catalogCategoryFilter, catalogItems]);

  const filteredHfRepos = useMemo(() => {
    if (hfCategoryFilter === 'ALL') return hfRepos;
    return hfRepos.filter((r) => r.category === hfCategoryFilter);
  }, [hfRepos, hfCategoryFilter]);

  const installedOllamaSet = useMemo(
    () => new Set((runtime?.installedModels ?? []).map((m) => m.name.toLowerCase())),
    [runtime?.installedModels]
  );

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
              {
                id: 'huggingface',
                label: `HuggingFace GGUF Hub (${localGgufFiles.length} local)`,
                icon: HardDrive,
              },
              {
                id: 'providers',
                label: `Providers & Routing (${connections.filter((c) => c.enabled).length}/${connections.length})`,
                icon: Globe,
              },
              { id: 'arena', label: 'Model Arena & Benchmark', icon: Flame },
              { id: 'modelfile', label: 'Modelfile Builder', icon: Sliders },
            ] as Array<{
              id: StudioTab;
              label: string;
              icon: React.ComponentType<{ className?: string }>;
            }>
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
          <RefreshCw
            className={`w-3 h-3 ${loadingRuntime ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Probe Local Runtimes</span>
        </button>
      </div>

      {/* Inline progress bar for 1-Click software installer / server starter */}
      {softwareProgressTask && (
        <InlineProgressBar
          title={softwareProgressTask.label}
          subtitle={softwareProgressTask.subtitle}
          pct={softwareProgressTask.pct}
          status="running"
        />
      )}

      {/* TAB 1: LOCAL RUNTIME & VRAM */}
      {activeTab === 'runtime' && (
        <div className="space-y-4">
          {/* Status Strip + 1-Click Install / Start Server Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* OLLAMA CARD */}
            <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Ollama Daemon (Loopback)
                  </h2>
                  <span className="px-1.5 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]">
                    {runtime?.ollamaInstalled ? 'CLI Detected' : 'Not Installed'}
                  </span>
                </div>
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
                {runtime?.installedModels.length ?? 0} installed ·{' '}
                {runtime?.runningModels.length ?? 0} in VRAM
              </p>
              {runtime?.ollamaBinaryPath && (
                <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate">
                  Binary: <code>{mPath(runtime.ollamaBinaryPath)}</code>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(softwareBusy)}
                  onClick={() => handleInstallSoftware('ollama')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Package className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {softwareBusy === 'install:ollama'
                      ? 'Installing Ollama...'
                      : runtime?.ollamaInstalled
                        ? 'Repair / Update Ollama'
                        : '1-Click Install Ollama'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(softwareBusy) || Boolean(runtime?.ollamaAvailable)}
                  onClick={() => handleStartServer('ollama')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0369A1] dark:text-[#FF8A00] hover:bg-[#FF8A00]/10 disabled:opacity-45"
                >
                  <Power className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {softwareBusy === 'start:ollama'
                      ? 'Starting...'
                      : runtime?.ollamaAvailable
                        ? 'Daemon Running'
                        : 'Start Ollama Server'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSendCommandToWorkbench(
                      'winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements ; ollama serve',
                      'Install & Start Ollama'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#3FB950]"
                >
                  <Terminal className="w-3 h-3" aria-hidden="true" />
                  <span>Workbench CLI</span>
                </button>
              </div>
            </div>

            {/* LM STUDIO CARD */}
            <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    LM Studio Local Server
                  </h2>
                  <span className="px-1.5 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]">
                    {runtime?.lmStudioInstalled ? 'lms CLI Detected' : 'Not Installed'}
                  </span>
                </div>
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
                <button
                  type="button"
                  disabled={Boolean(softwareBusy)}
                  onClick={() => handleInstallSoftware('lmstudio')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Package className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {softwareBusy === 'install:lmstudio'
                      ? 'Installing LM Studio...'
                      : runtime?.lmStudioInstalled
                        ? 'Repair / Update LM Studio'
                        : '1-Click Install LM Studio'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(softwareBusy) || Boolean(runtime?.lmStudioAvailable)}
                  onClick={() => handleStartServer('lmstudio')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0369A1] dark:text-[#FF8A00] hover:bg-[#FF8A00]/10 disabled:opacity-45"
                >
                  <Power className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {softwareBusy === 'start:lmstudio'
                      ? 'Starting...'
                      : runtime?.lmStudioAvailable
                        ? 'Server Running'
                        : 'Start Server (:1234)'}
                  </span>
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <input
                  type="text"
                  value={lmModelInput}
                  onChange={(e) => setLmModelInput(e.target.value)}
                  placeholder="Model key (e.g. qwen2.5-coder-7b-instruct)"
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

          {/* Actionable offline banner with direct install & start triggers */}
          {runtime?.note && (
            <div className="px-4 py-3 text-xs tui-pane border border-[#D29922]/60 bg-[#FFFBEB] dark:bg-[#221A0B] text-[#92400E] dark:text-[#E6C574] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-3xl">
                <p className="font-semibold">Local AI Runtime Setup & Model Downloader Ready</p>
                <p className="text-[11px] opacity-90">{runtime.note}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={Boolean(softwareBusy)}
                  onClick={() => handleInstallSoftware('ollama')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Install Ollama + Starter Model</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(softwareBusy)}
                  onClick={() => setActiveTab('huggingface')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#58A6FF] text-[#0369A1] dark:text-[#58A6FF] hover:bg-[#58A6FF]/15"
                >
                  <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Direct HuggingFace GGUF Downloader</span>
                </button>
              </div>
            </div>
          )}

          {/* Generated PowerShell Installer / CLI Script Drawer when returned */}
          {softwareActionResult?.script && (
            <section className="bg-white dark:bg-[#101418] border border-[#3FB950]/50 tui-pane overflow-hidden">
              <div className="px-4 py-2 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-[#3FB950]" aria-hidden="true" />
                  <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    1-Click Windows PowerShell Setup & Model Download Script (
                    {softwareActionResult.target.toUpperCase()})
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onSendCommandToWorkbench(
                        softwareActionResult.script,
                        `${softwareActionResult.target.toUpperCase()} ${softwareActionResult.action}`
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                  >
                    <Send className="w-3 h-3" aria-hidden="true" />
                    <span>Run in Workbench</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('sw-script', softwareActionResult.script)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
                  >
                    {copiedKey === 'sw-script' ? (
                      <Check className="w-3 h-3 text-[#3FB950]" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span>{copiedKey === 'sw-script' ? 'Copied' : 'Copy Script'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoftwareActionResult(null)}
                    aria-label="Close installer script preview"
                    className="p-1 text-[#64748B] hover:text-[#F85149]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <pre className="p-3.5 bg-[#07090B] text-[#3FB950] text-[11px] max-h-56 overflow-auto console-scroll leading-relaxed whitespace-pre-wrap">
                {softwareActionResult.script}
              </pre>
            </section>
          )}

          {/* Pull New Model Bar with Live SSE Progress */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Download / Pull Any Model Tag (Ollama Live SSE Stream or CLI)
              </h3>
              <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                Loopback-only SSRF protected
              </span>
            </div>
            <div className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="ollama-pull-input" className="sr-only">
                  Model tag to download
                </label>
                <input
                  id="ollama-pull-input"
                  type="text"
                  value={pullName}
                  onChange={(e) => setPullName(e.target.value)}
                  placeholder="e.g. qwen2.5-coder:14b, deepseek-r1:14b, llama3.2:latest, gemma3:12b"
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
                  <>
                    <button
                      type="button"
                      disabled={Boolean(busyModel) || Boolean(softwareBusy) || !pullName.trim()}
                      onClick={handleStreamPullModel}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download to Ollama</span>
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyModel) || Boolean(softwareBusy) || !pullName.trim()}
                      onClick={() => handleCatalogDownload('lmstudio', pullName)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0369A1] dark:text-[#FF8A00] hover:bg-[#FF8A00]/10 disabled:opacity-45 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download via LM Studio (lms)</span>
                    </button>
                  </>
                )}
              </div>
              {pullProgress && (
                <InlineProgressBar
                  title={`Pulling ${pullProgress.model}`}
                  subtitle={pullProgress.status}
                  pct={pullProgress.pct}
                  completedBytes={pullProgress.completed}
                  totalBytes={pullProgress.total}
                  speedBps={pullProgress.speedBps}
                  etaSec={pullProgress.etaSec}
                  status="running"
                  onCancel={handleCancelPull}
                />
              )}
            </div>
            <div className="px-4 pb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[#64748B] dark:text-[#8B98A5]">Quick tags:</span>
              {[
                'qwen2.5-coder:14b',
                'qwen2.5-coder:7b',
                'deepseek-r1:14b',
                'llama3.2:latest',
                'phi4:14b',
                'gemma3:12b',
                'mistral:7b',
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setPullName(preset)}
                  className="px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#3FB950] hover:text-[#3FB950]"
                >
                  {preset}
                </button>
              ))}
            </div>
          </section>

          {/* 1-Click Local Model Hub & Weight Downloader Catalog */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  1-Click Local Model Catalog (Ollama & LM Studio GGUF Weights)
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Curated coding, PowerShell, reasoning, and fast local weights with VRAM sizing. Click Download to pull directly or send to Workbench.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[11px]">
                {[
                  'ALL',
                  'Coding & PowerShell',
                  'Reasoning & SysOps',
                  'Fast Lightweight',
                  'Vision & Multimodal',
                ].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCatalogCategoryFilter(cat)}
                    className={`px-2 py-0.5 tui-pane border transition-colors ${
                      catalogCategoryFilter === cat
                        ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredCatalog.map((item) => {
                const isInstalled = installedOllamaSet.has(item.ollamaTag.toLowerCase());
                const isDownloadingOllama =
                  pullProgress?.model === item.ollamaTag ||
                  softwareBusy === `dl:ollama:${item.ollamaTag}`;
                const isDownloadingLms = softwareBusy === `dl:lmstudio:${item.lmStudioKey}`;
                return (
                  <article
                    key={item.id}
                    className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                              {item.title}
                            </h4>
                            <span className="px-1.5 py-0.5 text-[10px] tui-pane border border-[#0284C7]/40 text-[#0369A1] dark:border-[#FF8A00]/40 dark:text-[#FF8A00]">
                              {item.parameterSize} · {item.quantization}
                            </span>
                            {isInstalled && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]">
                                INSTALLED
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] mt-0.5">
                            {item.category} · Disk: ~{item.approxDiskGb.toFixed(1)} GB · Est. VRAM: ~
                            {item.approxVramGb.toFixed(1)} GB
                          </p>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] leading-relaxed">
                        {item.description}
                      </p>
                      <div className="text-[10px] text-[#64748B] dark:text-[#8B98A5] flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          Ollama: <code>{item.ollamaTag}</code>
                        </span>
                        <span>
                          LM Studio: <code>{item.lmStudioKey}</code>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#CBD2D9]/60 dark:border-[#263038]">
                      <button
                        type="button"
                        disabled={Boolean(pullProgress) || Boolean(softwareBusy)}
                        onClick={() => handleCatalogDownload('ollama', item.ollamaTag)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span>
                          {isDownloadingOllama
                            ? 'Downloading...'
                            : isInstalled
                              ? 'Update in Ollama'
                              : 'Download (Ollama)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(softwareBusy)}
                        onClick={() => handleCatalogDownload('lmstudio', item.lmStudioKey)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0369A1] dark:text-[#FF8A00] hover:bg-[#FF8A00]/10 disabled:opacity-45"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span>
                          {isDownloadingLms ? 'Downloading...' : 'Download (LM Studio)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onSendCommandToWorkbench(
                            `ollama pull ${item.ollamaTag}`,
                            `Pull ${item.ollamaTag}`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#3FB950]"
                      >
                        <Terminal className="w-3 h-3" aria-hidden="true" />
                        <span>CLI</span>
                      </button>
                    </div>
                  </article>
                );
              })}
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
                          VRAM: {formatBytesGb(rm.sizeVramBytes)} / Total:{' '}
                          {formatBytesGb(rm.sizeBytes)} · {rm.processorSummary}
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
                      <td
                        colSpan={4}
                        className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]"
                      >
                        No installed Ollama models detected on loopback yet. Pick any model from the 1-Click Local Model Catalog above to download it.
                      </td>
                    </tr>
                  ) : (
                    runtime.installedModels.map((m) => (
                      <tr
                        key={m.name}
                        className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60"
                      >
                        <td className="py-2.5 px-4 font-semibold text-[#111820] dark:text-[#E6EDF3]">
                          {m.name}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-[#475569] dark:text-[#8B98A5]">
                          {[m.family, m.parameterSize, m.quantization].filter(Boolean).join(' · ') ||
                            '—'}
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

      {/* TAB 2: DIRECT HUGGINGFACE GGUF SEARCH & STREAMED DOWNLOADER */}
      {activeTab === 'huggingface' && (
        <div className="space-y-4">
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Direct HuggingFace GGUF Weight Search &amp; Streamed Downloader
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Search GGUF quantizations (`Q4_K_M`, `Q5_K_M`, `Q8_0`), verify VRAM fit against your detected{' '}
                  <strong className="text-[#1E6F3C] dark:text-[#3FB950]">{hfVramTotalGb} GB GPU VRAM</strong>, and stream weights directly into{' '}
                  <code>{mPath(localGgufFolder)}</code>.
                </p>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]">
                {hfSource === 'huggingface-live' ? 'HF LIVE + CURATED' : 'CURATED GGUF CATALOG'}
              </span>
            </div>

            <div className="p-4 space-y-3">
              <form onSubmit={handleHfSearchSubmit} className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search
                    className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <label htmlFor="hf-gguf-search-input" className="sr-only">
                    Search HuggingFace GGUF models
                  </label>
                  <input
                    id="hf-gguf-search-input"
                    type="text"
                    value={hfQuery}
                    onChange={(e) => setHfQuery(e.target.value)}
                    placeholder="Search HuggingFace GGUF repos (e.g. Qwen2.5-Coder, DeepSeek-R1, Llama-3.2, Phi-4, Gemma-3)..."
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] pl-8 pr-3 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loadingHf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{loadingHf ? 'Searching HF Hub...' : 'Search HuggingFace GGUF'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    'ALL',
                    'Coding & PowerShell',
                    'Reasoning & SysOps',
                    'Fast Lightweight',
                    'Vision & Multimodal',
                  ].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setHfCategoryFilter(cat)}
                      className={`px-2 py-0.5 tui-pane border transition-colors ${
                        hfCategoryFilter === cat
                          ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                          : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
                <span className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                  Showing {filteredHfRepos.length} GGUF repositories
                </span>
              </div>

              {hfDownloadState && (
                <InlineProgressBar
                  title={`Downloading ${hfDownloadState.fileName}`}
                  subtitle={`${hfDownloadState.repoId} · ${hfDownloadState.status}`}
                  pct={hfDownloadState.pct}
                  completedBytes={hfDownloadState.completed}
                  totalBytes={hfDownloadState.total}
                  speedBps={hfDownloadState.speedBps}
                  etaSec={hfDownloadState.etaSec}
                  status="running"
                  onCancel={() => handleCancelHfDownload()}
                />
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {filteredHfRepos.map((repo) => (
                  <article
                    key={repo.repoId}
                    className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] space-y-2.5 flex flex-col justify-between"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                              {repo.title}
                            </h3>
                            <span className="px-1.5 py-0.5 text-[10px] tui-pane border border-[#0284C7]/40 text-[#0369A1] dark:border-[#58A6FF]/40 dark:text-[#58A6FF]">
                              {repo.parameterSize}
                            </span>
                            <span className="px-1.5 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] dark:text-[#8B98A5]">
                              {repo.category}
                            </span>
                          </div>
                          <p className="text-[10px] text-[#1D4ED8] dark:text-[#58A6FF] mt-0.5">
                            <code>{repo.repoId}</code> · {repo.downloads.toLocaleString()} pulls · ★{' '}
                            {repo.likes.toLocaleString()}
                          </p>
                        </div>
                      </div>
                      <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] leading-relaxed">
                        {repo.description}
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-[#CBD2D9]/60 dark:border-[#263038]">
                      {repo.files.map((f) => {
                        const badge = vramFitBadge(f.vramFit);
                        const isActiveDl =
                          hfDownloadState?.repoId === repo.repoId &&
                          hfDownloadState?.fileName === f.filename;
                        const alreadyDownloaded = localGgufFiles.some(
                          (lf) => lf.filename.toLowerCase() === f.filename.toLowerCase()
                        );
                        return (
                          <div
                            key={f.filename}
                            className="p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <code className="text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3] truncate">
                                  {f.filename}
                                </code>
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold tui-pane border border-[#FF8A00]/40 text-[#B45309] dark:text-[#FF8A00]">
                                  {f.quantization}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-semibold tui-pane border ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                              </div>
                              <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] tabular-nums mt-0.5">
                                Disk: {f.sizeGb.toFixed(2)} GB · Est. VRAM: ~{f.estimatedVramGb.toFixed(1)}{' '}
                                GB (Host: {hfVramTotalGb} GB)
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={Boolean(hfDownloadState)}
                                onClick={() => handleStartHfDownload(repo.repoId, f)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                              >
                                <Download className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {isActiveDl
                                    ? `Streaming ${hfDownloadState?.pct ?? 0}%`
                                    : alreadyDownloaded
                                      ? 'Re-Download GGUF'
                                      : 'Download GGUF'}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* Local Downloaded GGUF Weights Table */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Downloaded Local GGUF Weights ({localGgufFiles.length})
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Workspace directory: <code>{mPath(localGgufFolder)}</code> · 1-Click register into Ollama or open in Modelfile Builder.
                </p>
              </div>
              <button
                type="button"
                onClick={() => loadHfData(hfQuery)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
              >
                <RefreshCw className="w-3 h-3" aria-hidden="true" />
                <span>Refresh Local Files</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <th className="py-2 px-4">GGUF Filename</th>
                    <th className="py-2 px-3">Workspace Path</th>
                    <th className="py-2 px-3">Size</th>
                    <th className="py-2 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                  {localGgufFiles.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]"
                      >
                        No local `.gguf` files in <code>{mPath(localGgufFolder)}</code> yet. Click{' '}
                        <strong>Download GGUF</strong> on any repository card above to stream weights with live speed &amp; ETA.
                      </td>
                    </tr>
                  ) : (
                    localGgufFiles.map((lf) => (
                      <tr
                        key={lf.filename}
                        className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60"
                      >
                        <td className="py-2.5 px-4 font-semibold text-[#111820] dark:text-[#E6EDF3]">
                          {lf.filename}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-[#475569] dark:text-[#8B98A5]">
                          <code>{mPath(lf.relativePath)}</code>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] tabular-nums text-[#475569] dark:text-[#8B98A5]">
                          {formatBytesGb(lf.sizeBytes)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={importingGgufFile === lf.filename}
                              onClick={() => handleImportGgufToOllama(lf)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                            >
                              <Zap className="w-3 h-3" aria-hidden="true" />
                              <span>
                                {importingGgufFile === lf.filename
                                  ? 'Registering...'
                                  : '1-Click Register in Ollama'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMfBase(`./${lf.relativePath}`);
                                setMfName(
                                  `${lf.filename
                                    .replace(/\.gguf$/i, '')
                                    .toLowerCase()
                                    .replace(/[^a-z0-9._-]+/g, '-')}:custom`
                                );
                                setActiveTab('modelfile');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#0284C7] dark:border-[#58A6FF] text-[#0369A1] dark:text-[#58A6FF]"
                            >
                              <Sliders className="w-3 h-3" aria-hidden="true" />
                              <span>Modelfile Builder</span>
                            </button>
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

      {/* TAB 3: AI PROVIDERS & ROUTING (CONSOLIDATED FROM SETTINGS) */}
      {activeTab === 'providers' && (
        <ApiConnectionsPanel
          token={token}
          connections={connections}
          onConnectionsUpdated={onConnectionsUpdated ?? (() => {})}
        />
      )}

      {/* TAB 4: MODEL ARENA & BENCHMARK */}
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

              {runningArena && (
                <InlineProgressBar
                  title={`Benchmarking ${arenaTargets.length} Models in Parallel`}
                  subtitle="Measuring latency (ms) and throughput (tok/s)..."
                  pct={55}
                  status="running"
                />
              )}

              {arenaError && (
                <div
                  role="alert"
                  className="px-3 py-2 text-xs tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]"
                >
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
                  <span>
                    {runningArena ? 'Benchmarking Models...' : 'Run Side-by-Side Comparison'}
                  </span>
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
                  <History
                    className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00]"
                    aria-hidden="true"
                  />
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

      {/* TAB 5: MODELFILE BUILDER */}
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
                    Base Ollama Model or Local GGUF Path (FROM)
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
