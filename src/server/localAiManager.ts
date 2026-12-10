import type {
  LocalOllamaModel,
  LocalRunningModel,
  LocalRuntimeOverview,
} from '../types/moneydeck.ts';

const SAFE_OLLAMA_MODEL_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;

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
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.replace(/\/v1$/i, '').replace(/\/+$/, '');
  } catch {
    return fallback;
  }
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
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && typeof (m as { name?: unknown }).name === 'string'))
    .map((m) => {
      const details = (m.details && typeof m.details === 'object' ? m.details : {}) as Record<string, unknown>;
      return {
        name: String(m.name),
        sizeBytes: Number(m.size ?? 0),
        parameterSize: typeof details.parameter_size === 'string' ? details.parameter_size : undefined,
        quantization: typeof details.quantization_level === 'string' ? details.quantization_level : undefined,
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
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && typeof (m as { name?: unknown }).name === 'string'))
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

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 3500): Promise<{ ok: boolean; status: number; data: unknown }> {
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
          .map((item) => (item && typeof item === 'object' ? String((item as { id?: unknown }).id ?? '') : ''))
          .filter(Boolean);
      }
    }
  } catch {
    lmStudioAvailable = false;
  }

  let note: string | undefined;
  if (!ollamaAvailable && !lmStudioAvailable) {
    note =
      'No local Ollama (:11434) or LM Studio (:1234) server responded on loopback. Start Ollama or LM Studio on your Windows PC to manage GPU VRAM models, pull weights, or create custom Modelfiles.';
  }

  return {
    ollamaAvailable,
    ollamaBaseUrl: ollamaRoot,
    lmStudioAvailable,
    lmStudioBaseUrl: lmRoot,
    installedModels,
    runningModels,
    lmStudioModels,
    note,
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
  const root = normalizeLoopbackBaseUrl(opts.ollamaBaseUrl || 'http://127.0.0.1:11434', 'http://127.0.0.1:11434');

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
        return { ok: false, message: `Failed to warm-load "${model}" into VRAM (HTTP ${res.status}).` };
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
  const root = normalizeLoopbackBaseUrl(opts.ollamaBaseUrl || 'http://127.0.0.1:11434', 'http://127.0.0.1:11434');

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
  return Number(((sizeBytes / (1024 ** 3)) * 1.18).toFixed(2));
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
  const root = normalizeLoopbackBaseUrl(opts.ollamaBaseUrl || 'http://127.0.0.1:11434', 'http://127.0.0.1:11434');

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
            typeof parsed.completed === 'number' && typeof parsed.total === 'number' && parsed.total > 0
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
  const root = normalizeLoopbackBaseUrl(opts.lmStudioBaseUrl || 'http://127.0.0.1:1234', 'http://127.0.0.1:1234');

  // Attempt LM Studio v0/v1 loopback management endpoint first
  const endpoint = opts.action === 'load' ? `${root}/api/v0/models/load` : `${root}/api/v0/models/unload`;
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
