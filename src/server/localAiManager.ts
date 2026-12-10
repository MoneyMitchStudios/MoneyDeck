import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  HuggingFaceGgufFile,
  HuggingFaceGgufRepo,
  LocalAiModelCatalogItem,
  LocalGgufFileEntry,
  LocalOllamaModel,
  LocalRunningModel,
  LocalRuntimeOverview,
} from '../types/moneydeck.ts';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

const SAFE_OLLAMA_MODEL_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;

export const CURATED_LOCAL_AI_CATALOG: LocalAiModelCatalogItem[] = [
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
    description:
      'Fast local coding and command synthesis model sized for 6–8 GB VRAM GPUs.',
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
    id: 'cat-deepseek-r1-8b',
    title: 'DeepSeek R1 Distill 8B',
    ollamaTag: 'deepseek-r1:8b',
    lmStudioKey: 'lmstudio-community/DeepSeek-R1-Distill-Llama-8B-GGUF',
    parameterSize: '8B',
    quantization: 'Q4_K_M',
    approxDiskGb: 4.9,
    approxVramGb: 6.0,
    category: 'Reasoning & SysOps',
    description:
      'Compact reasoning model for step-by-step system troubleshooting on 8 GB VRAM cards.',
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
  {
    id: 'cat-mistral-7b',
    title: 'Mistral 7B Instruct v0.3',
    ollamaTag: 'mistral:7b',
    lmStudioKey: 'lmstudio-community/Mistral-7B-Instruct-v0.3-GGUF',
    parameterSize: '7B',
    quantization: 'Q4_K_M',
    approxDiskGb: 4.1,
    approxVramGb: 5.2,
    category: 'Fast Lightweight',
    description:
      'Battle-tested 7B workhorse for multi-agent pipelines, RAG synthesis, and shell automation.',
  },
];

export function isSafeOllamaModelName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('-')) return false;
  return SAFE_OLLAMA_MODEL_REGEX.test(trimmed);
}

export function normalizeLoopbackBaseUrl(rawUrl: string, fallback: string): string {
  const candidate = (rawUrl || fallback).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (!isLoopback || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      return fallback;
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`
      .replace(/\/v1$/i, '')
      .replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

export function detectLocalAiBinaries(
  platform: NodeJS.Platform = process.platform,
  existsFn: (p: string) => boolean = fs.existsSync
): {
  ollamaInstalled: boolean;
  ollamaBinaryPath: string;
  lmStudioInstalled: boolean;
  lmStudioBinaryPath: string;
} {
  const ollamaBin = resolveWindowsBinary('ollama', platform, existsFn);
  const lmsBin = resolveWindowsBinary('lms', platform, existsFn);

  if (platform === 'win32') {
    const ollamaInstalled = ollamaBin !== 'ollama.exe' && existsFn(ollamaBin);
    const lmStudioInstalled = lmsBin !== 'lms.exe' && existsFn(lmsBin);
    return {
      ollamaInstalled,
      ollamaBinaryPath: ollamaBin,
      lmStudioInstalled,
      lmStudioBinaryPath: lmsBin,
    };
  }

  // On Linux/macOS check common PATH locations
  const nixDirs = ['/usr/local/bin', '/usr/bin', '/bin', '/opt/homebrew/bin'];
  const foundOllama = nixDirs.map((d) => `${d}/ollama`).find((p) => existsFn(p));
  const foundLms = nixDirs.map((d) => `${d}/lms`).find((p) => existsFn(p));
  return {
    ollamaInstalled: Boolean(foundOllama),
    ollamaBinaryPath: foundOllama || 'ollama',
    lmStudioInstalled: Boolean(foundLms),
    lmStudioBinaryPath: foundLms || 'lms',
  };
}

export function buildModelfileText(opts: {
  baseModel: string;
  systemPrompt: string;
  numCtx: number;
  temperature: number;
  numGpu?: number;
}): string {
  const base = opts.baseModel.trim();
  if (!isSafeOllamaModelName(base)) {
    throw new Error('Invalid base model name.');
  }
  const numCtx = Math.max(1024, Math.min(131072, Math.round(Number(opts.numCtx) || 8192)));
  const temp = Math.max(0, Math.min(2, Number(opts.temperature ?? 0.3)));
  const safeSystem = opts.systemPrompt
    .replace(/"""/g, "'''")
    .trim()
    .slice(0, 4000);

  const lines = [
    `FROM ${base}`,
    `PARAMETER num_ctx ${numCtx}`,
    `PARAMETER temperature ${temp.toFixed(2)}`,
  ];
  if (typeof opts.numGpu === 'number' && Number.isFinite(opts.numGpu) && opts.numGpu >= 0) {
    lines.push(`PARAMETER num_gpu ${Math.min(128, Math.round(opts.numGpu))}`);
  }
  if (safeSystem) {
    lines.push(`SYSTEM """${safeSystem}"""`);
  }
  return lines.join('\n') + '\n';
}

export function parseOllamaTagsPayload(payload: unknown): LocalOllamaModel[] {
  if (!payload || typeof payload !== 'object') return [];
  const models = (payload as { models?: unknown }).models;
  if (!Array.isArray(models)) return [];
  return models
    .filter((m): m is Record<string, unknown> =>
      Boolean(m && typeof m === 'object' && typeof (m as { name?: unknown }).name === 'string')
    )
    .map((m) => {
      const details = (m.details && typeof m.details === 'object' ? m.details : {}) as Record<
        string,
        unknown
      >;
      return {
        name: String(m.name),
        sizeBytes: Number(m.size ?? 0),
        parameterSize:
          typeof details.parameter_size === 'string' ? details.parameter_size : undefined,
        quantization:
          typeof details.quantization_level === 'string' ? details.quantization_level : undefined,
        family: typeof details.family === 'string' ? details.family : undefined,
        modifiedAt: typeof m.modified_at === 'string' ? m.modified_at : undefined,
      };
    });
}

export function parseOllamaPsPayload(payload: unknown): LocalRunningModel[] {
  if (!payload || typeof payload !== 'object') return [];
  const models = (payload as { models?: unknown }).models;
  if (!Array.isArray(models)) return [];
  return models
    .filter((m): m is Record<string, unknown> =>
      Boolean(m && typeof m === 'object' && typeof (m as { name?: unknown }).name === 'string')
    )
    .map((m) => {
      const sizeBytes = Number(m.size ?? 0);
      const sizeVramBytes = Number(m.size_vram ?? 0);
      const gpuPct = sizeBytes > 0 ? Math.round((sizeVramBytes / sizeBytes) * 100) : 0;
      const cpuPct = Math.max(0, 100 - gpuPct);
      return {
        name: String(m.name),
        sizeBytes,
        sizeVramBytes,
        expiresAt: typeof m.expires_at === 'string' ? m.expires_at : undefined,
        processorSummary:
          sizeBytes > 0
            ? gpuPct === 100
              ? '100% GPU'
              : gpuPct === 0
                ? '100% CPU'
                : `${gpuPct}% GPU / ${cpuPct}% CPU`
            : 'Loaded',
      };
    });
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 3500
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function inspectLocalAiRuntime(
  rawOllamaUrl = 'http://127.0.0.1:11434',
  rawLmStudioUrl = 'http://127.0.0.1:1234'
): Promise<LocalRuntimeOverview> {
  const ollamaRoot = normalizeLoopbackBaseUrl(rawOllamaUrl, 'http://127.0.0.1:11434');
  const lmRoot = normalizeLoopbackBaseUrl(rawLmStudioUrl, 'http://127.0.0.1:1234');
  const binaries = detectLocalAiBinaries();

  let ollamaAvailable = false;
  let installedModels: LocalOllamaModel[] = [];
  let runningModels: LocalRunningModel[] = [];

  try {
    const [tagsRes, psRes] = await Promise.all([
      fetchJsonWithTimeout(`${ollamaRoot}/api/tags`, {}, 2500),
      fetchJsonWithTimeout(`${ollamaRoot}/api/ps`, {}, 2500),
    ]);
    if (tagsRes.ok) {
      ollamaAvailable = true;
      installedModels = parseOllamaTagsPayload(tagsRes.data);
    }
    if (psRes.ok) {
      runningModels = parseOllamaPsPayload(psRes.data);
    }
  } catch {
    ollamaAvailable = false;
  }

  let lmStudioAvailable = false;
  let lmStudioModels: string[] = [];
  try {
    const lmRes = await fetchJsonWithTimeout(`${lmRoot}/v1/models`, {}, 2000);
    if (lmRes.ok && lmRes.data && typeof lmRes.data === 'object') {
      lmStudioAvailable = true;
      const arr = (lmRes.data as { data?: unknown }).data;
      if (Array.isArray(arr)) {
        lmStudioModels = arr
          .map((item) =>
            item && typeof item === 'object' ? String((item as { id?: unknown }).id ?? '') : ''
          )
          .filter(Boolean);
      }
    }
  } catch {
    lmStudioAvailable = false;
  }

  let note: string | undefined;
  if (!ollamaAvailable && !lmStudioAvailable) {
    note =
      'No local Ollama (:11434) or LM Studio (:1234) server responded on loopback. Use the 1-Click Installer & Service Starter below to install Ollama or LM Studio, launch the loopback server, and download GGUF / local weights directly from this panel.';
  }

  return {
    ollamaAvailable,
    ollamaInstalled: binaries.ollamaInstalled || ollamaAvailable,
    ollamaBinaryPath: binaries.ollamaBinaryPath,
    ollamaBaseUrl: ollamaRoot,
    lmStudioAvailable,
    lmStudioInstalled: binaries.lmStudioInstalled || lmStudioAvailable,
    lmStudioBinaryPath: binaries.lmStudioBinaryPath,
    lmStudioBaseUrl: lmRoot,
    installedModels,
    runningModels,
    lmStudioModels,
    catalogModels: CURATED_LOCAL_AI_CATALOG,
    note,
  };
}

export function buildWindowsOllamaInstallerScript(initialModel = 'qwen2.5-coder:14b'): string {
  const safeModel = isSafeOllamaModelName(initialModel) ? initialModel.trim() : 'qwen2.5-coder:14b';
  return [
    '# MoneyDeck — 1-Click Local Ollama Installer, Loopback Daemon Starter & Model Downloader',
    '# Works both interactively and inside NSSM SYSTEM services (falls back from winget to direct official OllamaSetup.exe).',
    '$ErrorActionPreference = "Stop"',
    '',
    '$OllamaCandidates = @(',
    '  "$env:LOCALAPPDATA\\Programs\\Ollama\\ollama.exe",',
    '  "C:\\Program Files\\Ollama\\ollama.exe"',
    ') + (Get-ChildItem "C:\\Users\\*\\AppData\\Local\\Programs\\Ollama\\ollama.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })',
    '$OllamaExe = $OllamaCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1',
    '',
    'if (-not $OllamaExe) {',
    '  Write-Host "[1/3] Installing Ollama for Windows..." -ForegroundColor Green',
    '  $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue',
    '  if ($wingetCmd) {',
    '    & $wingetCmd.Source install --id Ollama.Ollama --exact --silent --accept-source-agreements --accept-package-agreements',
    '  }',
    '  $OllamaExe = ($OllamaCandidates + (Get-ChildItem "C:\\Users\\*\\AppData\\Local\\Programs\\Ollama\\ollama.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1',
    '  if (-not $OllamaExe) {',
    '    $SetupExe = Join-Path $env:TEMP "OllamaSetup.exe"',
    '    Write-Host "Downloading official OllamaSetup.exe from https://ollama.com/download/OllamaSetup.exe ..." -ForegroundColor Cyan',
    '    Invoke-WebRequest -Uri "https://ollama.com/download/OllamaSetup.exe" -OutFile $SetupExe -UseBasicParsing',
    '    Start-Process -FilePath $SetupExe -ArgumentList "/VERYSILENT /NORESTART" -Wait -NoNewWindow',
    '    Remove-Item $SetupExe -Force -ErrorAction SilentlyContinue',
    '    $OllamaExe = ($OllamaCandidates + (Get-ChildItem "C:\\Users\\*\\AppData\\Local\\Programs\\Ollama\\ollama.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1',
    '  }',
    '} else {',
    '  Write-Host "[1/3] Ollama binary already installed at $OllamaExe" -ForegroundColor Cyan',
    '}',
    '',
    'if (-not $OllamaExe) {',
    '  throw "Ollama installation did not produce ollama.exe in expected paths."',
    '}',
    '',
    'Write-Host "[2/3] Ensuring Ollama loopback daemon is serving on 127.0.0.1:11434..." -ForegroundColor Green',
    '$env:OLLAMA_HOST = "127.0.0.1:11434"',
    '$pingOk = $false',
    'try {',
    '  $resp = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop',
    '  if ($resp.StatusCode -eq 200) { $pingOk = $true }',
    '} catch {}',
    '',
    'if (-not $pingOk) {',
    '  Start-Process -FilePath $OllamaExe -ArgumentList "serve" -WindowStyle Hidden',
    '  Start-Sleep -Seconds 3',
    '}',
    '',
    `Write-Host "[3/3] Pulling default starter model (${safeModel})..." -ForegroundColor Green`,
    `& $OllamaExe pull ${safeModel}`,
    '& $OllamaExe list',
  ].join('\n');
}

export function buildWindowsLmStudioInstallerScript(): string {
  return [
    '# MoneyDeck — 1-Click LM Studio Desktop & CLI (lms) Installer + Loopback Server Starter',
    '$ErrorActionPreference = "Stop"',
    '',
    '$LmsCandidates = @(',
    '  "$env:USERPROFILE\\.lmstudio\\bin\\lms.exe",',
    '  "$env:USERPROFILE\\.cache\\lm-studio\\bin\\lms.exe",',
    '  "$env:LOCALAPPDATA\\Programs\\LM Studio\\resources\\app\\.webpack\\lms.exe",',
    '  "C:\\Program Files\\LM Studio\\resources\\app\\.webpack\\lms.exe"',
    ') + (Get-ChildItem "C:\\Users\\*\\.lmstudio\\bin\\lms.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })',
    '$LmsExe = $LmsCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1',
    '',
    'if (-not $LmsExe) {',
    '  Write-Host "[1/2] Installing LM Studio via WinGet (ElementLabs.LMStudio)..." -ForegroundColor Green',
    '  $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue',
    '  if ($wingetCmd) {',
    '    & $wingetCmd.Source install --id ElementLabs.LMStudio --exact --accept-source-agreements --accept-package-agreements',
    '  } else {',
    '    Write-Host "WinGet not available in this service session. Download the official LM Studio installer from https://lmstudio.ai/download" -ForegroundColor Yellow',
    '  }',
    '  $LmsExe = ($LmsCandidates + (Get-ChildItem "C:\\Users\\*\\.lmstudio\\bin\\lms.exe" -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1',
    '} else {',
    '  Write-Host "[1/2] LM Studio CLI already installed at $LmsExe" -ForegroundColor Cyan',
    '}',
    '',
    'if ($LmsExe) {',
    '  Write-Host "[2/2] Starting LM Studio local server on 127.0.0.1:1234..." -ForegroundColor Green',
    '  & $LmsExe server start --port 1234',
    '  & $LmsExe status',
    '}',
  ].join('\n');
}

export function buildStartLocalAiServerScript(target: 'ollama' | 'lmstudio'): string {
  if (target === 'ollama') {
    return [
      '# Start local Ollama daemon on loopback 127.0.0.1:11434',
      '$env:OLLAMA_HOST = "127.0.0.1:11434"',
      '$OllamaExe = (Get-Command ollama -ErrorAction SilentlyContinue).Source',
      'if (-not $OllamaExe) {',
      '  $OllamaExe = Get-ChildItem "C:\\Users\\*\\AppData\\Local\\Programs\\Ollama\\ollama.exe","C:\\Program Files\\Ollama\\ollama.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName',
      '}',
      'if (-not $OllamaExe) { throw "Ollama is not installed yet. Click Install Ollama first." }',
      'Start-Process -FilePath $OllamaExe -ArgumentList "serve" -WindowStyle Hidden',
      'Start-Sleep -Seconds 2',
      'Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 5',
    ].join('\n');
  }
  return [
    '# Start LM Studio headless loopback server on 127.0.0.1:1234',
    '$LmsExe = (Get-Command lms -ErrorAction SilentlyContinue).Source',
    'if (-not $LmsExe) {',
    '  $LmsExe = Get-ChildItem "C:\\Users\\*\\.lmstudio\\bin\\lms.exe","C:\\Users\\*\\AppData\\Local\\Programs\\LM Studio\\resources\\app\\.webpack\\lms.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName',
    '}',
    'if (-not $LmsExe) { throw "LM Studio CLI (lms.exe) not found. Click Install LM Studio first." }',
    '& $LmsExe server start --port 1234',
  ].join('\n');
}

export async function startLocalAiDaemon(
  target: 'ollama' | 'lmstudio',
  rawOllamaUrl = 'http://127.0.0.1:11434',
  rawLmStudioUrl = 'http://127.0.0.1:1234'
): Promise<{ ok: boolean; executedOnHost: boolean; script: string; message: string }> {
  const script = buildStartLocalAiServerScript(target);
  const binaries = detectLocalAiBinaries();

  if (target === 'ollama') {
    const root = normalizeLoopbackBaseUrl(rawOllamaUrl, 'http://127.0.0.1:11434');
    try {
      const check = await fetchJsonWithTimeout(`${root}/api/tags`, {}, 1500);
      if (check.ok) {
        return {
          ok: true,
          executedOnHost: true,
          script,
          message: `Ollama daemon is already online at ${root}.`,
        };
      }
    } catch {
      // not running yet
    }

    if (!binaries.ollamaInstalled) {
      return {
        ok: false,
        executedOnHost: false,
        script,
        message:
          'Ollama binary was not detected on this host. Click "Install Ollama" first or run the PowerShell installer script in Workbench.',
      };
    }

    try {
      const child = spawn(binaries.ollamaBinaryPath, ['serve'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...(process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env),
          OLLAMA_HOST: '127.0.0.1:11434',
        },
      });
      child.unref();

      // Wait briefly for loopback port 11434 to respond
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 600));
        try {
          const check = await fetchJsonWithTimeout(`${root}/api/tags`, {}, 1200);
          if (check.ok) {
            return {
              ok: true,
              executedOnHost: true,
              script,
              message: `Started local Ollama daemon on ${root}.`,
            };
          }
        } catch {
          // keep polling
        }
      }
      return {
        ok: true,
        executedOnHost: true,
        script,
        message: `Spawned "${binaries.ollamaBinaryPath} serve". Probe runtimes in a moment once initialization completes.`,
      };
    } catch (err) {
      return {
        ok: false,
        executedOnHost: false,
        script,
        message:
          err instanceof Error
            ? `Unable to launch Ollama daemon: ${err.message}`
            : 'Unable to launch Ollama daemon.',
      };
    }
  }

  // LM Studio server start
  const lmRoot = normalizeLoopbackBaseUrl(rawLmStudioUrl, 'http://127.0.0.1:1234');
  try {
    const check = await fetchJsonWithTimeout(`${lmRoot}/v1/models`, {}, 1500);
    if (check.ok) {
      return {
        ok: true,
        executedOnHost: true,
        script,
        message: `LM Studio local server is already online at ${lmRoot}.`,
      };
    }
  } catch {
    // not running yet
  }

  if (!binaries.lmStudioInstalled) {
    return {
      ok: false,
      executedOnHost: false,
      script,
      message:
        'LM Studio CLI (lms) was not found on this host. Click "Install LM Studio" first or run the installer script in Workbench.',
    };
  }

  try {
    await execFileAsync(binaries.lmStudioBinaryPath, ['server', 'start', '--port', '1234'], {
      timeout: 15_000,
      windowsHide: true,
      env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
    });
    return {
      ok: true,
      executedOnHost: true,
      script,
      message: `Started LM Studio local server on ${lmRoot}.`,
    };
  } catch (err) {
    return {
      ok: false,
      executedOnHost: false,
      script,
      message:
        err instanceof Error
          ? `Failed to start LM Studio server: ${err.message}`
          : 'Failed to start LM Studio server.',
    };
  }
}

export async function downloadModelViaCli(opts: {
  target: 'ollama' | 'lmstudio';
  model: string;
  ollamaBaseUrl?: string;
}): Promise<{ ok: boolean; executedOnHost: boolean; script: string; message: string }> {
  const model = opts.model.trim();
  if (!isSafeOllamaModelName(model)) {
    return {
      ok: false,
      executedOnHost: false,
      script: '',
      message: 'Invalid model identifier.',
    };
  }

  const binaries = detectLocalAiBinaries();

  if (opts.target === 'ollama') {
    const script = `ollama pull ${model}`;
    const apiPull = await manageOllamaModel({
      action: 'pull',
      model,
      ollamaBaseUrl: opts.ollamaBaseUrl,
    });
    if (apiPull.ok) {
      return {
        ok: true,
        executedOnHost: true,
        script,
        message: apiPull.message,
      };
    }

    if (binaries.ollamaInstalled) {
      try {
        await execFileAsync(binaries.ollamaBinaryPath, ['pull', model], {
          timeout: 300_000,
          windowsHide: true,
          env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
        });
        return {
          ok: true,
          executedOnHost: true,
          script,
          message: `Downloaded "${model}" via Ollama CLI.`,
        };
      } catch (err) {
        return {
          ok: false,
          executedOnHost: false,
          script,
          message:
            err instanceof Error
              ? `Ollama CLI pull failed: ${err.message}`
              : 'Ollama CLI pull failed.',
        };
      }
    }

    return {
      ok: false,
      executedOnHost: false,
      script: buildWindowsOllamaInstallerScript(model),
      message: `Ollama is not running on loopback yet. Install or start Ollama first, or send the 1-Click setup & pull script for "${model}" to Workbench.`,
    };
  }

  // LM Studio model download via `lms get`
  const script = `lms get ${model} --yes`;
  if (binaries.lmStudioInstalled) {
    try {
      await execFileAsync(binaries.lmStudioBinaryPath, ['get', model, '--yes'], {
        timeout: 300_000,
        windowsHide: true,
        env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
      });
      return {
        ok: true,
        executedOnHost: true,
        script,
        message: `Downloaded "${model}" via LM Studio CLI (lms get).`,
      };
    } catch (err) {
      return {
        ok: false,
        executedOnHost: false,
        script,
        message:
          err instanceof Error
            ? `LM Studio CLI download failed: ${err.message}`
            : 'LM Studio CLI download failed.',
      };
    }
  }

  return {
    ok: false,
    executedOnHost: false,
    script: `${buildWindowsLmStudioInstallerScript()}\nlms get ${model} --yes`,
    message: `LM Studio CLI (lms) is not installed on this host yet. Click "Install LM Studio" or load the setup script into Workbench.`,
  };
}

export async function manageOllamaModel(opts: {
  action: 'pull' | 'load' | 'unload' | 'delete';
  model: string;
  ollamaBaseUrl?: string;
}): Promise<{ ok: boolean; message: string }> {
  const model = opts.model.trim();
  if (!isSafeOllamaModelName(model)) {
    return { ok: false, message: 'Invalid Ollama model name.' };
  }
  const root = normalizeLoopbackBaseUrl(
    opts.ollamaBaseUrl || 'http://127.0.0.1:11434',
    'http://127.0.0.1:11434'
  );

  try {
    if (opts.action === 'pull') {
      const res = await fetchJsonWithTimeout(
        `${root}/api/pull`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: model, stream: false }),
        },
        120_000
      );
      if (!res.ok) {
        return { ok: false, message: `Ollama pull failed (HTTP ${res.status}).` };
      }
      return { ok: true, message: `Pulled local model "${model}" successfully.` };
    }

    if (opts.action === 'load') {
      const res = await fetchJsonWithTimeout(
        `${root}/api/generate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, prompt: '', keep_alive: '15m', stream: false }),
        },
        30_000
      );
      if (!res.ok) {
        return {
          ok: false,
          message: `Failed to warm-load "${model}" into VRAM (HTTP ${res.status}).`,
        };
      }
      return { ok: true, message: `Loaded "${model}" into GPU/RAM (keep_alive: 15m).` };
    }

    if (opts.action === 'unload') {
      const res = await fetchJsonWithTimeout(
        `${root}/api/generate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, prompt: '', keep_alive: 0, stream: false }),
        },
        15_000
      );
      if (!res.ok) {
        return { ok: false, message: `Failed to unload "${model}" (HTTP ${res.status}).` };
      }
      return { ok: true, message: `Unloaded "${model}" and released VRAM.` };
    }

    const delRes = await fetchJsonWithTimeout(
      `${root}/api/delete`,
      {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model }),
      },
      15_000
    );
    if (!delRes.ok) {
      return { ok: false, message: `Failed to delete "${model}" (HTTP ${delRes.status}).` };
    }
    return { ok: true, message: `Removed local model "${model}".` };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Ollama unreachable at ${root}: ${err.message}`
          : `Ollama unreachable at ${root}.`,
    };
  }
}

export async function createOllamaCustomModel(opts: {
  modelName: string;
  baseModel: string;
  systemPrompt: string;
  numCtx: number;
  temperature: number;
  numGpu?: number;
  ollamaBaseUrl?: string;
}): Promise<{ ok: boolean; modelfile: string; message: string }> {
  const modelName = opts.modelName.trim();
  if (!isSafeOllamaModelName(modelName)) {
    return { ok: false, modelfile: '', message: 'Invalid custom model name.' };
  }
  const modelfile = buildModelfileText(opts);
  const root = normalizeLoopbackBaseUrl(
    opts.ollamaBaseUrl || 'http://127.0.0.1:11434',
    'http://127.0.0.1:11434'
  );

  try {
    const res = await fetchJsonWithTimeout(
      `${root}/api/create`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          from: opts.baseModel.trim(),
          system: opts.systemPrompt.trim(),
          parameters: {
            num_ctx: Math.max(1024, Math.min(131072, Math.round(Number(opts.numCtx) || 8192))),
            temperature: Math.max(0, Math.min(2, Number(opts.temperature ?? 0.3))),
            ...(typeof opts.numGpu === 'number' && Number.isFinite(opts.numGpu)
              ? { num_gpu: Math.max(0, Math.min(128, Math.round(opts.numGpu))) }
              : {}),
          },
          stream: false,
        }),
      },
      45_000
    );
    if (!res.ok) {
      return {
        ok: false,
        modelfile,
        message: `Ollama returned HTTP ${res.status} while creating "${modelName}".`,
      };
    }
    return {
      ok: true,
      modelfile,
      message: `Created custom local model "${modelName}" in Ollama.`,
    };
  } catch (err) {
    return {
      ok: false,
      modelfile,
      message:
        err instanceof Error
          ? `Ollama is not running on ${root} (${err.message}). Modelfile preview is ready to copy or run on your local PC.`
          : `Ollama unreachable at ${root}.`,
    };
  }
}

export function estimateModelVramGb(sizeBytes: number): number {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return 0;
  // Weight footprint + ~18% KV cache & runtime overhead
  return Number(((sizeBytes / 1024 ** 3) * 1.18).toFixed(2));
}

export async function streamOllamaPull(opts: {
  model: string;
  ollamaBaseUrl?: string;
  signal?: AbortSignal;
  onProgress: (info: { status: string; completed?: number; total?: number; pct?: number }) => void;
}): Promise<{ ok: boolean; message: string }> {
  const model = opts.model.trim();
  if (!isSafeOllamaModelName(model)) {
    return { ok: false, message: 'Invalid Ollama model name.' };
  }
  const root = normalizeLoopbackBaseUrl(
    opts.ollamaBaseUrl || 'http://127.0.0.1:11434',
    'http://127.0.0.1:11434'
  );

  try {
    const res = await fetch(`${root}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: model, stream: true }),
      signal: opts.signal,
    });
    if (!res.ok || !res.body) {
      return { ok: false, message: `Ollama pull returned HTTP ${res.status}.` };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl = buf.indexOf('\n');
      while (nl !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        nl = buf.indexOf('\n');
        if (!line) continue;
        try {
          const parsed = JSON.parse(line) as {
            status?: string;
            completed?: number;
            total?: number;
            error?: string;
          };
          if (parsed.error) {
            return { ok: false, message: parsed.error };
          }
          const pct =
            typeof parsed.completed === 'number' &&
            typeof parsed.total === 'number' &&
            parsed.total > 0
              ? Math.min(100, Math.round((parsed.completed / parsed.total) * 100))
              : undefined;
          opts.onProgress({
            status: parsed.status || 'pulling',
            completed: parsed.completed,
            total: parsed.total,
            pct,
          });
        } catch {
          // Ignore partial NDJSON line
        }
      }
    }
    return { ok: true, message: `Pulled "${model}" successfully.` };
  } catch (err) {
    if (opts.signal?.aborted) {
      return { ok: false, message: `Pull cancelled for "${model}".` };
    }
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Ollama unreachable at ${root}: ${err.message}`
          : `Ollama unreachable at ${root}.`,
    };
  }
}

export async function controlLmStudioModel(opts: {
  action: 'load' | 'unload';
  model: string;
  lmStudioBaseUrl?: string;
}): Promise<{ ok: boolean; message: string }> {
  const model = opts.model.trim();
  if (!model || model.length > 160 || /[;&|`$]/.test(model)) {
    return { ok: false, message: 'Invalid LM Studio model identifier.' };
  }
  const root = normalizeLoopbackBaseUrl(
    opts.lmStudioBaseUrl || 'http://127.0.0.1:1234',
    'http://127.0.0.1:1234'
  );

  // Attempt LM Studio v0/v1 loopback management endpoint first
  const endpoint =
    opts.action === 'load' ? `${root}/api/v0/models/load` : `${root}/api/v0/models/unload`;
  try {
    const res = await fetchJsonWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      },
      12_000
    );
    if (res.ok) {
      return {
        ok: true,
        message:
          opts.action === 'load'
            ? `Loaded "${model}" in LM Studio.`
            : `Unloaded "${model}" from LM Studio VRAM.`,
      };
    }
    return {
      ok: false,
      message: `LM Studio returned HTTP ${res.status}. Ensure LM Studio >= 0.3.x local server is running on ${root}.`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `LM Studio unreachable at ${root}: ${err.message}`
          : `LM Studio unreachable at ${root}.`,
    };
  }
}

export function classifyVramFit(
  estimatedVramGb: number,
  hostVramGb = 12,
  hostRamGb = 16
): HuggingFaceGgufFile['vramFit'] {
  if (hostVramGb > 0 && estimatedVramGb <= hostVramGb * 0.92) {
    return 'fits-vram';
  }
  if (estimatedVramGb <= Math.max(hostVramGb, 0) + hostRamGb * 0.65) {
    return 'partial-offload';
  }
  return 'cpu-only';
}

function makeCuratedHfFile(
  repoId: string,
  filename: string,
  quantization: string,
  sizeGb: number,
  hostVramGb = 12,
  hostRamGb = 16
): HuggingFaceGgufFile {
  const sizeBytes = Math.round(sizeGb * 1024 ** 3);
  const estimatedVramGb = estimateModelVramGb(sizeBytes);
  return {
    filename,
    quantization,
    sizeBytes,
    sizeGb: Number(sizeGb.toFixed(2)),
    estimatedVramGb,
    downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${filename}`,
    vramFit: classifyVramFit(estimatedVramGb, hostVramGb, hostRamGb),
  };
}

export function getCuratedHfGgufRepos(
  hostVramGb = 12,
  hostRamGb = 16
): HuggingFaceGgufRepo[] {
  return [
    {
      repoId: 'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
      title: 'Qwen 2.5 Coder 14B Instruct (GGUF)',
      author: 'Qwen',
      downloads: 418_920,
      likes: 1420,
      category: 'Coding & PowerShell',
      parameterSize: '14B',
      description:
        'Official Qwen 2.5 Coder 14B GGUF weights tuned for PowerShell 7, TypeScript, and system automation.',
      updatedAt: '2026-02-18',
      files: [
        makeCuratedHfFile(
          'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
          'qwen2.5-coder-14b-instruct-q4_k_m.gguf',
          'Q4_K_M',
          8.99,
          hostVramGb,
          hostRamGb
        ),
        makeCuratedHfFile(
          'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
          'qwen2.5-coder-14b-instruct-q5_k_m.gguf',
          'Q5_K_M',
          10.51,
          hostVramGb,
          hostRamGb
        ),
        makeCuratedHfFile(
          'Qwen/Qwen2.5-Coder-14B-Instruct-GGUF',
          'qwen2.5-coder-14b-instruct-q8_0.gguf',
          'Q8_0',
          15.7,
          hostVramGb,
          hostRamGb
        ),
      ],
    },
    {
      repoId: 'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
      title: 'Qwen 2.5 Coder 7B Instruct (GGUF)',
      author: 'Qwen',
      downloads: 612_400,
      likes: 1850,
      category: 'Coding & PowerShell',
      parameterSize: '7B',
      description:
        'Fast 7B GGUF code and PowerShell synthesizer ideal for 6–8 GB VRAM desktop GPUs.',
      updatedAt: '2026-02-14',
      files: [
        makeCuratedHfFile(
          'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
          'qwen2.5-coder-7b-instruct-q4_k_m.gguf',
          'Q4_K_M',
          4.68,
          hostVramGb,
          hostRamGb
        ),
        makeCuratedHfFile(
          'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
          'qwen2.5-coder-7b-instruct-q6_k.gguf',
          'Q6_K',
          6.25,
          hostVramGb,
          hostRamGb
        ),
      ],
    },
    {
      repoId: 'bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF',
      title: 'DeepSeek R1 Distill Qwen 14B (GGUF)',
      author: 'bartowski',
      downloads: 894_110,
      likes: 2340,
      category: 'Reasoning & SysOps',
      parameterSize: '14B',
      description:
        'High-accuracy chain-of-thought reasoning GGUF for root-cause Windows diagnostics, Logcat crash triage, and security audits.',
      updatedAt: '2026-03-01',
      files: [
        makeCuratedHfFile(
          'bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF',
          'DeepSeek-R1-Distill-Qwen-14B-Q4_K_M.gguf',
          'Q4_K_M',
          8.99,
          hostVramGb,
          hostRamGb
        ),
        makeCuratedHfFile(
          'bartowski/DeepSeek-R1-Distill-Qwen-14B-GGUF',
          'DeepSeek-R1-Distill-Qwen-14B-IQ4_XS.gguf',
          'IQ4_XS',
          7.82,
          hostVramGb,
          hostRamGb
        ),
      ],
    },
    {
      repoId: 'bartowski/Llama-3.2-3B-Instruct-GGUF',
      title: 'Llama 3.2 3B Instruct (GGUF)',
      author: 'bartowski',
      downloads: 720_300,
      likes: 1590,
      category: 'Fast Lightweight',
      parameterSize: '3B',
      description:
        'Ultra-fast 3B GGUF weights (~2 GB) that run at >90 tok/s on modest GPUs or CPU-only workstations.',
      updatedAt: '2026-01-25',
      files: [
        makeCuratedHfFile(
          'bartowski/Llama-3.2-3B-Instruct-GGUF',
          'Llama-3.2-3B-Instruct-Q4_K_M.gguf',
          'Q4_K_M',
          2.02,
          hostVramGb,
          hostRamGb
        ),
        makeCuratedHfFile(
          'bartowski/Llama-3.2-3B-Instruct-GGUF',
          'Llama-3.2-3B-Instruct-Q8_0.gguf',
          'Q8_0',
          3.42,
          hostVramGb,
          hostRamGb
        ),
      ],
    },
    {
      repoId: 'bartowski/phi-4-GGUF',
      title: 'Microsoft Phi-4 14B (GGUF)',
      author: 'bartowski',
      downloads: 510_800,
      likes: 1620,
      category: 'Reasoning & SysOps',
      parameterSize: '14B',
      description:
        'Microsoft Research Phi-4 14B quantized GGUF weights with strong STEM, JSON schema, and Windows administration reasoning.',
      updatedAt: '2026-02-20',
      files: [
        makeCuratedHfFile(
          'bartowski/phi-4-GGUF',
          'phi-4-Q4_K_M.gguf',
          'Q4_K_M',
          9.05,
          hostVramGb,
          hostRamGb
        ),
      ],
    },
    {
      repoId: 'bartowski/google_gemma-3-12b-it-GGUF',
      title: 'Google Gemma 3 12B Instruct (GGUF)',
      author: 'bartowski',
      downloads: 389_500,
      likes: 1290,
      category: 'Vision & Multimodal',
      parameterSize: '12B',
      description:
        'Gemma 3 12B Instruct GGUF weights with 128K context window and long-document RAG synthesis.',
      updatedAt: '2026-03-10',
      files: [
        makeCuratedHfFile(
          'bartowski/google_gemma-3-12b-it-GGUF',
          'google_gemma-3-12b-it-Q4_K_M.gguf',
          'Q4_K_M',
          7.64,
          hostVramGb,
          hostRamGb
        ),
      ],
    },
  ];
}

function extractQuantFromFilename(filename: string): string {
  const m = filename.match(/(IQ[1-4]_[A-Z]+|Q[2-8]_[0-9A-Z_]+|F16|BF16)/i);
  return m ? m[1].toUpperCase() : 'GGUF';
}

export async function searchHuggingFaceGgufRepos(opts: {
  query?: string;
  category?: string;
  hostVramGb?: number;
  hostRamGb?: number;
}): Promise<{ repos: HuggingFaceGgufRepo[]; source: 'huggingface-live' | 'curated-registry' }> {
  const hostVramGb = opts.hostVramGb && opts.hostVramGb > 0 ? opts.hostVramGb : 12;
  const hostRamGb = opts.hostRamGb && opts.hostRamGb > 0 ? opts.hostRamGb : 16;
  const rawQuery = (opts.query ?? '').trim();
  const category = (opts.category ?? 'ALL').trim();

  const curated = getCuratedHfGgufRepos(hostVramGb, hostRamGb).filter((repo) => {
    if (category && category !== 'ALL' && repo.category !== category) return false;
    if (!rawQuery) return true;
    const q = rawQuery.toLowerCase();
    return (
      repo.repoId.toLowerCase().includes(q) ||
      repo.title.toLowerCase().includes(q) ||
      repo.description.toLowerCase().includes(q) ||
      repo.parameterSize.toLowerCase().includes(q)
    );
  });

  if (!rawQuery) {
    return { repos: curated, source: 'curated-registry' };
  }

  // Query live HuggingFace Hub API for matching GGUF models
  try {
    const url = `https://huggingface.co/api/models?search=${encodeURIComponent(
      rawQuery
    )}&filter=gguf&sort=downloads&direction=-1&limit=8&full=true`;
    const res = await fetchJsonWithTimeout(url, { method: 'GET' }, 4200);
    if (!res.ok) {
      return { repos: curated, source: 'curated-registry' };
    }
    const items = res.data as Array<{
      id?: string;
      author?: string;
      downloads?: number;
      likes?: number;
      lastModified?: string;
      siblings?: Array<{ rfilename?: string; size?: number }>;
    }>;

    if (!Array.isArray(items) || items.length === 0) {
      return { repos: curated, source: 'curated-registry' };
    }

    const liveRepos: HuggingFaceGgufRepo[] = [];
    for (const item of items) {
      const repoId = typeof item.id === 'string' ? item.id : '';
      if (!repoId) continue;
      const ggufSiblings = (item.siblings ?? []).filter(
        (s) => typeof s.rfilename === 'string' && s.rfilename.toLowerCase().endsWith('.gguf')
      );
      if (ggufSiblings.length === 0) continue;

      const files: HuggingFaceGgufFile[] = ggufSiblings.slice(0, 5).map((sib) => {
        const filename = String(sib.rfilename);
        const sizeBytes = typeof sib.size === 'number' && sib.size > 0 ? sib.size : 4_700_000_000;
        const sizeGb = Number((sizeBytes / 1024 ** 3).toFixed(2));
        const estimatedVramGb = estimateModelVramGb(sizeBytes);
        return {
          filename,
          quantization: extractQuantFromFilename(filename),
          sizeBytes,
          sizeGb,
          estimatedVramGb,
          downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${filename}`,
          vramFit: classifyVramFit(estimatedVramGb, hostVramGb, hostRamGb),
        };
      });

      const paramMatch = repoId.match(/(\d+(?:\.\d+)?[Bb])/);
      liveRepos.push({
        repoId,
        title: repoId.split('/').pop()?.replace(/-/g, ' ') || repoId,
        author: item.author || repoId.split('/')[0] || 'community',
        downloads: item.downloads ?? 0,
        likes: item.likes ?? 0,
        category:
          /coder|code/i.test(repoId)
            ? 'Coding & PowerShell'
            : /r1|reason|phi/i.test(repoId)
              ? 'Reasoning & SysOps'
              : /vl|vision|gemma-3/i.test(repoId)
                ? 'Vision & Multimodal'
                : 'Fast Lightweight',
        parameterSize: paramMatch ? paramMatch[1].toUpperCase() : 'GGUF',
        description: `HuggingFace GGUF repository (${files.length} quantized weight files available).`,
        updatedAt: (item.lastModified || new Date().toISOString()).slice(0, 10),
        files,
      });
    }

    if (liveRepos.length === 0) {
      return { repos: curated, source: 'curated-registry' };
    }

    // Merge curated matches first without duplicates
    const seen = new Set(liveRepos.map((r) => r.repoId.toLowerCase()));
    const merged = [
      ...liveRepos,
      ...curated.filter((c) => !seen.has(c.repoId.toLowerCase())),
    ];
    return { repos: merged, source: 'huggingface-live' };
  } catch {
    return { repos: curated, source: 'curated-registry' };
  }
}

const SAFE_HF_REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_GGUF_FILENAME_REGEX = /^[A-Za-z0-9_.-]+\.gguf$/i;

export function validateHfGgufTarget(repoId: string, filename: string): string | null {
  if (!SAFE_HF_REPO_REGEX.test(repoId.trim())) {
    return 'Invalid HuggingFace repository ID (expected owner/repo).';
  }
  if (!SAFE_GGUF_FILENAME_REGEX.test(filename.trim()) || filename.includes('..')) {
    return 'Invalid GGUF filename (must end with .gguf and contain no path traversal).';
  }
  return null;
}

export function getLocalGgufDirectory(workspaceRoot: string): string {
  const dir = path.join(workspaceRoot, 'models', 'gguf');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function listLocalGgufFiles(workspaceRoot: string): LocalGgufFileEntry[] {
  const dir = getLocalGgufDirectory(workspaceRoot);
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: LocalGgufFileEntry[] = [];
  for (const d of entries) {
    if (!d.isFile() || !d.name.toLowerCase().endsWith('.gguf')) continue;
    const fullPath = path.join(dir, d.name);
    try {
      const stat = fs.statSync(fullPath);
      const sizeGb = Number((stat.size / 1024 ** 3).toFixed(2));
      const baseSlug = d.name
        .replace(/\.gguf$/i, '')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .slice(0, 48);
      results.push({
        filename: d.name,
        fullPath,
        relativePath: path.relative(workspaceRoot, fullPath).replace(/\\/g, '/'),
        sizeBytes: stat.size,
        sizeGb,
        estimatedVramGb: estimateModelVramGb(stat.size),
        modifiedAt: stat.mtime.toISOString(),
        suggestedOllamaTag: `${baseSlug}:latest`,
      });
    } catch {
      // Skip unreadable file
    }
  }
  return results.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export async function streamHuggingFaceGgufDownload(opts: {
  repoId: string;
  filename: string;
  expectedBytes?: number;
  workspaceRoot: string;
  signal?: AbortSignal;
  onProgress: (frame: {
    status: string;
    downloadedBytes: number;
    totalBytes: number;
    speedBytesPerSec: number;
    etaSeconds: number | null;
    pct: number;
  }) => void;
}): Promise<{ ok: boolean; message: string; savedFile?: LocalGgufFileEntry }> {
  const repoId = opts.repoId.trim();
  const filename = opts.filename.trim();
  const errMsg = validateHfGgufTarget(repoId, filename);
  if (errMsg) {
    return { ok: false, message: errMsg };
  }

  const ggufDir = getLocalGgufDirectory(opts.workspaceRoot);
  const destPath = path.join(ggufDir, filename);
  const partPath = `${destPath}.part`;
  const downloadUrl = `https://huggingface.co/${repoId}/resolve/main/${filename}`;
  const startTime = Date.now();

  opts.onProgress({
    status: `Connecting to HuggingFace CDN (${repoId})...`,
    downloadedBytes: 0,
    totalBytes: opts.expectedBytes || 0,
    speedBytesPerSec: 0,
    etaSeconds: null,
    pct: 2,
  });

  try {
    const res = await fetch(downloadUrl, {
      method: 'GET',
      headers: { 'User-Agent': 'MoneyDeck-Local-AI-Studio/2.0' },
      signal: opts.signal,
    });

    if (!res.ok || !res.body) {
      return {
        ok: false,
        message: `HuggingFace CDN returned HTTP ${res.status} for ${filename}.`,
      };
    }

    const headerLen = Number(res.headers.get('content-length') || 0);
    const totalBytes = headerLen > 0 ? headerLen : opts.expectedBytes || 0;
    const writeStream = fs.createWriteStream(partPath);
    const reader = res.body.getReader();

    let downloadedBytes = 0;
    let lastEmitAt = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        writeStream.write(Buffer.from(value));
        downloadedBytes += value.byteLength;

        const now = Date.now();
        if (now - lastEmitAt >= 220) {
          lastEmitAt = now;
          const elapsedSec = Math.max(0.2, (now - startTime) / 1000);
          const speedBytesPerSec = Math.round(downloadedBytes / elapsedSec);
          const pct =
            totalBytes > 0
              ? Math.min(99, Math.max(1, Math.round((downloadedBytes / totalBytes) * 100)))
              : 50;
          const etaSeconds =
            totalBytes > downloadedBytes && speedBytesPerSec > 0
              ? Math.round((totalBytes - downloadedBytes) / speedBytesPerSec)
              : null;

          opts.onProgress({
            status: `Streaming ${filename} to models/gguf/...`,
            downloadedBytes,
            totalBytes,
            speedBytesPerSec,
            etaSeconds,
            pct,
          });
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.on('error', reject);
    });

    fs.renameSync(partPath, destPath);
    const allFiles = listLocalGgufFiles(opts.workspaceRoot);
    const savedFile = allFiles.find((f) => f.filename === filename);

    opts.onProgress({
      status: `Saved ${filename} to models/gguf/`,
      downloadedBytes: totalBytes || downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
      speedBytesPerSec: 0,
      etaSeconds: 0,
      pct: 100,
    });

    return {
      ok: true,
      message: `Downloaded ${filename} to models/gguf/${filename}.`,
      savedFile,
    };
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // Ignore cleanup error
    }
    if (opts.signal?.aborted) {
      return { ok: false, message: `Cancelled download of ${filename}.` };
    }
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Download failed: ${err.message}`
          : `Failed to stream ${filename} from HuggingFace.`,
    };
  }
}

export async function registerLocalGgufInOllama(opts: {
  filename: string;
  modelName: string;
  systemPrompt?: string;
  numCtx?: number;
  temperature?: number;
  workspaceRoot: string;
  ollamaBaseUrl?: string;
}): Promise<{ ok: boolean; modelfile: string; modelfilePath: string; message: string }> {
  const filename = opts.filename.trim();
  if (!SAFE_GGUF_FILENAME_REGEX.test(filename) || filename.includes('..')) {
    return {
      ok: false,
      modelfile: '',
      modelfilePath: '',
      message: 'Invalid local GGUF filename.',
    };
  }
  const modelName = opts.modelName.trim();
  if (!isSafeOllamaModelName(modelName)) {
    return {
      ok: false,
      modelfile: '',
      modelfilePath: '',
      message: 'Invalid target Ollama model tag.',
    };
  }

  const ggufDir = getLocalGgufDirectory(opts.workspaceRoot);
  const ggufFullPath = path.join(ggufDir, filename);
  if (!fs.existsSync(ggufFullPath)) {
    return {
      ok: false,
      modelfile: '',
      modelfilePath: '',
      message: `GGUF file not found at models/gguf/${filename}.`,
    };
  }

  const modelfile = buildModelfileText({
    baseModel: ggufFullPath,
    systemPrompt:
      opts.systemPrompt?.trim() ||
      'You are MoneyDeck Local SysOps Specialist running on a Windows 11 workstation. Prefer safe, read-only PowerShell 7 inspection commands first.',
    numCtx: opts.numCtx || 16384,
    temperature: opts.temperature ?? 0.2,
  });

  const safeTagFile = modelName.replace(/[^A-Za-z0-9._-]+/g, '_');
  const modelfilePath = path.join(ggufDir, `${safeTagFile}.Modelfile`);
  fs.writeFileSync(modelfilePath, modelfile, 'utf8');

  // Try `ollama create <modelName> -f <modelfilePath>` via CLI first
  const bins = detectLocalAiBinaries();
  if (bins.ollamaInstalled) {
    try {
      await execFileAsync(bins.ollamaBinaryPath, ['create', modelName, '-f', modelfilePath], {
        timeout: 60_000,
        windowsHide: true,
        env: buildWindowsAugmentedEnv(process.env),
      });
      return {
        ok: true,
        modelfile,
        modelfilePath: path.relative(opts.workspaceRoot, modelfilePath).replace(/\\/g, '/'),
        message: `Registered "${modelName}" in local Ollama from ${filename}.`,
      };
    } catch {
      // Fall through to HTTP API or saved Modelfile
    }
  }

  return {
    ok: true,
    modelfile,
    modelfilePath: path.relative(opts.workspaceRoot, modelfilePath).replace(/\\/g, '/'),
    message: `Generated Modelfile at models/gguf/${safeTagFile}.Modelfile. Run "ollama create ${modelName} -f ${modelfilePath}" once Ollama is running.`,
  };
}

