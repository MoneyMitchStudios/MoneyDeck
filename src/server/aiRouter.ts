import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiTaskPlan,
  AiTaskStep,
  ApiConnectionConfig,
  ApiConnectionTestResult,
  ApiProviderType,
  PanelAiAuditCommand,
  PanelAiAuditFinding,
  PanelAiAuditLens,
  PanelAiAuditResult,
  ReasoningPreset,
  RiskTier,
} from '../types/moneydeck.ts';

const PLACEHOLDER_SECRETS = new Set([
  'MY_GEMINI_API_KEY',
  'MY_OPENAI_API_KEY',
  'MY_ANTHROPIC_API_KEY',
  'YOUR_API_KEY',
  'CHANGE_ME',
]);

export function validateEnvVarName(envVarName: string): string | null {
  const trimmed = envVarName.trim();
  if (!trimmed) return null;
  if (/^(sk-|AIza|ghp_|xoxb-|Bearer\s)/i.test(trimmed) || trimmed.length > 50) {
    return 'Enter the .env variable name (for example OPENAI_API_KEY), not a raw API key.';
  }
  if (!/^[A-Z][A-Z0-9_]{1,48}$/.test(trimmed)) {
    return 'Environment variable name must use uppercase letters, numbers, and underscores (e.g. OPENAI_API_KEY).';
  }
  return null;
}

export function validateConnectionUrl(baseUrl: string, provider: ApiProviderType): string | null {
  const trimmed = baseUrl.trim();
  if (provider === 'gemini' && !trimmed) {
    return null;
  }
  if (!trimmed) {
    return 'Base URL is required for this provider.';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'Base URL must use http:// or https://.';
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === '169.254.169.254' ||
      host.startsWith('169.254.') ||
      host === 'metadata.google.internal' ||
      host === 'metadata.azure.internal' ||
      host === '100.100.100.200'
    ) {
      return 'Cloud metadata and link-local addresses are blocked.';
    }
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (!isLoopback && parsed.protocol !== 'https:') {
      return 'Remote API endpoints must use https:// (http:// is allowed only for localhost / 127.0.0.1).';
    }
    return null;
  } catch {
    return 'Base URL must be a valid URL (e.g. http://127.0.0.1:11434/v1 or https://api.openai.com/v1).';
  }
}

export function sanitizeModelList(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,]+/)
      : [];

  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    const id = item.trim();
    if (!id || id.length > 120) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
    if (clean.length >= 30) break;
  }
  return clean;
}

export function resolveEnvSecret(envVarName: string): string | null {
  const cleanName = envVarName.trim();
  if (!cleanName || validateEnvVarName(cleanName) !== null) return null;
  const val = (process.env[cleanName] ?? '').trim();
  if (!val || PLACEHOLDER_SECRETS.has(val)) return null;
  return val;
}

export function isEnvVarConfigured(envVarName: string): boolean {
  if (!envVarName.trim()) return true; // Local no-auth connection
  return resolveEnvSecret(envVarName) !== null;
}

export interface ParsedStructuredReply {
  answer: string;
  proposedCommand: string;
  commandRationale: string;
  riskHint: string;
}

export function parseStructuredAiReply(rawText: string): ParsedStructuredReply {
  const trimmed = (rawText ?? '').trim();
  if (!trimmed) {
    return {
      answer: 'No response generated.',
      proposedCommand: '',
      commandRationale: '',
      riskHint: 'read-only',
    };
  }

  // Strip optional markdown JSON code fence if a third-party model wrapped its JSON
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate) as Partial<ParsedStructuredReply>;
    if (parsed && typeof parsed === 'object' && typeof parsed.answer === 'string') {
      return {
        answer: parsed.answer.trim() || 'No response generated.',
        proposedCommand: typeof parsed.proposedCommand === 'string' ? parsed.proposedCommand.trim() : '',
        commandRationale: typeof parsed.commandRationale === 'string' ? parsed.commandRationale.trim() : '',
        riskHint: typeof parsed.riskHint === 'string' ? parsed.riskHint.trim() : 'read-only',
      };
    }
  } catch {
    // Plain text response fallback
  }

  return {
    answer: trimmed,
    proposedCommand: '',
    commandRationale: '',
    riskHint: 'read-only',
  };
}

function buildGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseFriendlyError(err: unknown): { message: string; statusCode: number } {
  const rawMsg = err instanceof Error ? err.message : String(err);
  let message = rawMsg;
  let statusCode = 502;

  try {
    const parsed = JSON.parse(rawMsg) as { error?: { code?: number; message?: string } };
    if (parsed?.error?.message) message = parsed.error.message;
    if (typeof parsed?.error?.code === 'number') statusCode = parsed.error.code;
  } catch {
    if (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE')) statusCode = 503;
    else if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) statusCode = 429;
    else if (rawMsg.includes('401') || rawMsg.includes('Unauthorized')) statusCode = 401;
    else if (rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED')) statusCode = 403;
    else if (rawMsg.includes('404') || rawMsg.includes('NOT_FOUND')) statusCode = 404;
    else if (rawMsg.includes('ECONNREFUSED') || rawMsg.includes('fetch failed')) {
      statusCode = 503;
      message = 'Connection refused. Confirm the local service (e.g. Ollama / LM Studio) is running.';
    }
  }

  return { message, statusCode };
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.round(text.length / 4));
}

export function estimateAiCostUsd(
  model: string,
  estTokens: number,
  provider?: ApiProviderType
): number {
  if (provider === 'ollama') return 0;
  const m = (model || '').toLowerCase();
  if (!m || estTokens <= 0) return 0;
  if (provider === 'openai-compatible' && /\b(?:llama|qwen|mistral|deepseek-r1|phi|gemma|codellama|local)/i.test(m)) {
    return 0;
  }
  // Blended $/1M token estimate (approx 70% input, 30% output)
  let perMillionUsd = 0.35;
  if (m.includes('flash-lite')) {
    perMillionUsd = 0.12;
  } else if (m.includes('gemini-4-hydrogen') || m.includes('2.5-flash')) {
    perMillionUsd = 0.25;
  } else if (m.includes('gemini-omni') || m.includes('nano-banana') || m.includes('lyria')) {
    perMillionUsd = 1.5;
  } else if (m.includes('gemini-4-neon') || m.includes('2.5-pro') || m.includes('sonnet')) {
    perMillionUsd = 4.5;
  } else if (m.includes('gemini-4-carbon') || m.includes('genie-4') || m.includes('opus')) {
    perMillionUsd = 14.0;
  } else if (m.includes('gpt-4o-mini') || m.includes('mini')) {
    perMillionUsd = 0.3;
  } else if (m.includes('gpt-4o') || m.includes('gpt-4.1')) {
    perMillionUsd = 5.0;
  }
  return Number(((estTokens / 1_000_000) * perMillionUsd).toFixed(5));
}

export function getGeminiThinkingConfig(
  model: string,
  preset?: ReasoningPreset
): { thinkingLevel: ThinkingLevel } | { thinkingBudget: number } | undefined {
  if (!preset) return undefined;
  // Gemini 2.5 series ONLY supports numeric thinkingBudget (never thinkingLevel)
  if (model.startsWith('gemini-2.5-')) {
    const budget =
      preset === 'fast'
        ? 0
        : preset === 'balanced'
          ? 1024
          : preset === 'deep'
            ? 4096
            : 8192;
    return { thinkingBudget: budget };
  }

  // Non-text specialized models (Omni video, Nano Banana image, Lyria music, Genie world) do not take thinkingLevel
  if (
    model.includes('omni') ||
    model.includes('image') ||
    model.includes('nano-banana') ||
    model.startsWith('lyria-') ||
    model.startsWith('genie-')
  ) {
    return undefined;
  }

  // Gemini 3.5 & 4.x text reasoning models use ThinkingLevel (never thinkingBudget)
  const supportsThinkingLevel = model.startsWith('gemini-4-') || model.startsWith('gemini-3.5-');
  if (!supportsThinkingLevel) return undefined;

  if (preset === 'max') {
    const supportsXhigh = model === 'gemini-4-hydrogen' || model === 'gemini-4-neon';
    return {
      thinkingLevel: supportsXhigh ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH,
    };
  }

  const level =
    preset === 'fast'
      ? ThinkingLevel.LOW
      : preset === 'deep'
        ? ThinkingLevel.HIGH
        : ThinkingLevel.MEDIUM;
  return { thinkingLevel: level };
}

export async function invokeAiConnection(params: {
  connection: ApiConnectionConfig;
  model: string;
  systemInstruction: string;
  userContent: string;
  reasoningPreset?: ReasoningPreset;
}): Promise<{ reply: ParsedStructuredReply; modelUsed: string }> {
  const { connection, model, systemInstruction, userContent, reasoningPreset } = params;
  const targetModel = model.trim() || connection.defaultModel || connection.models[0];

  if (connection.provider === 'gemini') {
    const envName = connection.envVarName.trim() || 'GEMINI_API_KEY';
    const apiKey = resolveEnvSecret(envName);
    if (!apiKey) {
      throw new Error(
        `Server environment variable ${envName} is not configured. Set it in your local .env file or AI Studio Secrets.`
      );
    }

    const ai = buildGeminiClient(apiKey);
    const fallbackModel =
      targetModel === 'gemini-4-hydrogen' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    const retrySchedule = [
      { candidate: targetModel, delayMs: 800 },
      { candidate: fallbackModel, delayMs: 1200 },
      { candidate: targetModel, delayMs: 0 },
    ];

    let responseText: string | undefined;
    let modelUsed = targetModel;
    let lastErr: unknown = null;

    for (let i = 0; i < retrySchedule.length; i++) {
      const { candidate, delayMs } = retrySchedule[i];
      try {
        const thinkingConfig = getGeminiThinkingConfig(candidate, reasoningPreset);
        const response = await ai.models.generateContent({
          model: candidate,
          contents: userContent,
          config: {
            systemInstruction,
            ...(thinkingConfig ? { thinkingConfig } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answer: {
                  type: Type.STRING,
                  description: 'Concise, practical programming or Windows administration response.',
                },
                proposedCommand: {
                  type: Type.STRING,
                  description:
                    'Optional single PowerShell command to run in the console. Empty string if no command is needed.',
                },
                commandRationale: {
                  type: Type.STRING,
                  description: 'One-sentence explanation of what the proposed command does.',
                },
                riskHint: {
                  type: Type.STRING,
                  description: 'One of: read-only, standard, elevated, destructive.',
                },
              },
              required: ['answer', 'proposedCommand', 'commandRationale', 'riskHint'],
            },
          },
        });
        responseText = response.text;
        modelUsed = candidate;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('high demand') ||
          msg.includes('overloaded');
        if (!isTransient || i === retrySchedule.length - 1) {
          break;
        }
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    if (lastErr) {
      const { message } = parseFriendlyError(lastErr);
      throw new Error(`${connection.name} unavailable: ${message}`);
    }

    return {
      reply: parseStructuredAiReply(responseText ?? ''),
      modelUsed,
    };
  }

  const urlErr = validateConnectionUrl(connection.baseUrl, connection.provider);
  if (urlErr) {
    throw new Error(urlErr);
  }

  const jsonContract = [
    systemInstruction,
    'Return ONLY a valid JSON object with keys: "answer" (string), "proposedCommand" (string, empty if none), "commandRationale" (string), and "riskHint" ("read-only"|"standard"|"elevated"|"destructive").',
  ].join('\n\n');

  if (connection.provider === 'anthropic') {
    const envName = connection.envVarName.trim() || 'ANTHROPIC_API_KEY';
    const apiKey = resolveEnvSecret(envName);
    if (!apiKey) {
      throw new Error(`Set ${envName} in your local .env file before calling ${connection.name}.`);
    }

    const endpoint = `${connection.baseUrl.replace(/\/$/, '')}/messages`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: targetModel,
        max_tokens: 1400,
        system: jsonContract,
        messages: [{ role: 'user', content: userContent }],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      content?: Array<{ type?: string; text?: string }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new Error(
        data?.error?.message || `${connection.name} returned HTTP ${res.status}.`
      );
    }

    const text =
      data.content?.find((part) => part.type === 'text')?.text ??
      data.content?.[0]?.text ??
      '';

    return {
      reply: parseStructuredAiReply(text),
      modelUsed: targetModel,
    };
  }

  // OpenAI-compatible & Ollama (/v1/chat/completions)
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (connection.envVarName.trim()) {
    const apiKey = resolveEnvSecret(connection.envVarName);
    if (!apiKey) {
      throw new Error(
        `Set ${connection.envVarName} in your local .env file before calling ${connection.name}.`
      );
    }
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const endpoint = `${connection.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: targetModel,
      messages: [
        { role: 'system', content: jsonContract },
        { role: 'user', content: userContent },
      ],
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  const data = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(data?.error?.message || `${connection.name} returned HTTP ${res.status}.`);
  }

  const text = data.choices?.[0]?.message?.content ?? '';
  return {
    reply: parseStructuredAiReply(text),
    modelUsed: targetModel,
  };
}

export async function testApiConnection(
  connection: ApiConnectionConfig,
  requestedModel?: string
): Promise<ApiConnectionTestResult> {
  const checkedAt = new Date().toISOString();
  const targetModel =
    (requestedModel && requestedModel.trim()) ||
    connection.defaultModel ||
    connection.models[0] ||
    'default';

  const startedAt = Date.now();

  if (connection.provider === 'gemini') {
    const envName = connection.envVarName.trim() || 'GEMINI_API_KEY';
    const apiKey = resolveEnvSecret(envName);
    if (!apiKey) {
      return {
        ok: false,
        connectionId: connection.id,
        connectionName: connection.name,
        provider: connection.provider,
        model: targetModel,
        latencyMs: 0,
        statusCode: 503,
        message: `${envName} is not configured on the server (.env or Settings > Secrets).`,
        checkedAt,
      };
    }

    try {
      const ai = buildGeminiClient(apiKey);
      const response = await ai.models.generateContent({
        model: targetModel,
        contents: 'Reply with exactly: OK',
      });
      const latencyMs = Date.now() - startedAt;
      return {
        ok: true,
        connectionId: connection.id,
        connectionName: connection.name,
        provider: connection.provider,
        model: targetModel,
        latencyMs,
        statusCode: 200,
        message: `Connected to ${targetModel} in ${latencyMs} ms.`,
        replyPreview: (response.text ?? 'OK').trim().slice(0, 60),
        checkedAt,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const { message, statusCode } = parseFriendlyError(err);
      return {
        ok: false,
        connectionId: connection.id,
        connectionName: connection.name,
        provider: connection.provider,
        model: targetModel,
        latencyMs,
        statusCode,
        message:
          statusCode === 503
            ? `API key verified, but ${targetModel} is temporarily experiencing high demand (503). Try switching to gemini-3.5-flash-lite or retrying shortly.`
            : message,
        checkedAt,
      };
    }
  }

  const urlErr = validateConnectionUrl(connection.baseUrl, connection.provider);
  if (urlErr) {
    return {
      ok: false,
      connectionId: connection.id,
      connectionName: connection.name,
      provider: connection.provider,
      model: targetModel,
      latencyMs: 0,
      statusCode: 400,
      message: urlErr,
      checkedAt,
    };
  }

  if (connection.envVarName.trim() && !resolveEnvSecret(connection.envVarName)) {
    return {
      ok: false,
      connectionId: connection.id,
      connectionName: connection.name,
      provider: connection.provider,
      model: targetModel,
      latencyMs: 0,
      statusCode: 401,
      message: `Environment variable ${connection.envVarName} is not set in your server .env file.`,
      checkedAt,
    };
  }

  try {
    const models = await discoverConnectionModels(connection);
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      connectionId: connection.id,
      connectionName: connection.name,
      provider: connection.provider,
      model: targetModel,
      latencyMs,
      statusCode: 200,
      message:
        models.length > 0
          ? `Connected to ${connection.name} in ${latencyMs} ms (${models.length} models visible).`
          : `Connected to ${connection.name} in ${latencyMs} ms.`,
      checkedAt,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const { message, statusCode } = parseFriendlyError(err);
    return {
      ok: false,
      connectionId: connection.id,
      connectionName: connection.name,
      provider: connection.provider,
      model: targetModel,
      latencyMs,
      statusCode,
      message,
      checkedAt,
    };
  }
}

export async function discoverConnectionModels(
  connection: ApiConnectionConfig
): Promise<string[]> {
  if (connection.provider === 'gemini') {
    return connection.models;
  }

  const urlErr = validateConnectionUrl(connection.baseUrl, connection.provider);
  if (urlErr) {
    throw new Error(urlErr);
  }

  const headers: Record<string, string> = {};
  if (connection.envVarName.trim()) {
    const apiKey = resolveEnvSecret(connection.envVarName);
    if (!apiKey) {
      throw new Error(`Set ${connection.envVarName} in your local .env file first.`);
    }
    if (connection.provider === 'anthropic') {
      headers['x-api-key'] = apiKey;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
    }
  }

  // Ollama exposes native /api/tags at origin as well as /v1/models
  if (connection.provider === 'ollama') {
    const origin = new URL(connection.baseUrl).origin;
    const res = await fetch(`${origin}/api/tags`, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`Ollama returned HTTP ${res.status}.`);
    }
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    return sanitizeModelList((data.models ?? []).map((m) => m.name ?? ''));
  }

  const endpoint = `${connection.baseUrl.replace(/\/$/, '')}/models`;
  const res = await fetch(endpoint, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`${connection.name} returned HTTP ${res.status} on /models.`);
  }
  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  return sanitizeModelList((data.data ?? []).map((m) => m.id ?? ''));
}

export async function invokeAiWithFailover(params: {
  primaryConnection: ApiConnectionConfig;
  primaryModel: string;
  allConnections: ApiConnectionConfig[];
  failoverConnectionIds: string[];
  systemInstruction: string;
  userContent: string;
  reasoningPreset?: ReasoningPreset;
}): Promise<{
  reply: ParsedStructuredReply;
  connectionUsed: ApiConnectionConfig;
  modelUsed: string;
  latencyMs: number;
  estTokens: number;
  failoverTriggered: boolean;
}> {
  const candidates: Array<{ conn: ApiConnectionConfig; model: string }> = [
    { conn: params.primaryConnection, model: params.primaryModel },
  ];
  const seen = new Set<string>([params.primaryConnection.id]);

  for (const id of params.failoverConnectionIds) {
    if (seen.has(id)) continue;
    const found = params.allConnections.find((c) => c.id === id && c.enabled);
    if (found) {
      seen.add(found.id);
      candidates.push({ conn: found, model: found.defaultModel || found.models[0] || '' });
    }
  }

  let lastErr: unknown = null;
  const startedAt = Date.now();

  for (let i = 0; i < candidates.length; i++) {
    const { conn, model } = candidates[i];
    try {
      const { reply, modelUsed } = await invokeAiConnection({
        connection: conn,
        model,
        systemInstruction: params.systemInstruction,
        userContent: params.userContent,
        reasoningPreset: params.reasoningPreset,
      });
      const latencyMs = Date.now() - startedAt;
      const estTokens = estimateTokens(
        params.systemInstruction + params.userContent + reply.answer + reply.proposedCommand
      );
      return {
        reply,
        connectionUsed: conn,
        modelUsed,
        latencyMs,
        estTokens,
        failoverTriggered: i > 0,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('All configured AI connections failed.');
}

function parseTaskSteps(rawJson: string): { summary: string; steps: AiTaskStep[] } {
  const trimmed = rawJson.trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  const validRisk = new Set<RiskTier>(['read-only', 'standard', 'elevated', 'destructive']);

  try {
    const parsed = JSON.parse(candidate) as {
      summary?: string;
      steps?: Array<Partial<AiTaskStep>>;
    };
    const steps: AiTaskStep[] = (Array.isArray(parsed.steps) ? parsed.steps : [])
      .filter((s) => s && typeof s.command === 'string' && s.command.trim().length > 0)
      .slice(0, 8)
      .map((s, idx) => ({
        id: `step-${idx + 1}`,
        title: typeof s.title === 'string' && s.title.trim() ? s.title.trim().slice(0, 90) : `Step ${idx + 1}`,
        command: String(s.command).trim().slice(0, 1000),
        rationale:
          typeof s.rationale === 'string' && s.rationale.trim()
            ? s.rationale.trim().slice(0, 240)
            : 'Execute planned diagnostic/build step.',
        riskHint: validRisk.has(s.riskHint as RiskTier) ? (s.riskHint as RiskTier) : 'standard',
      }));

    return {
      summary:
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : 'Planned PowerShell runbook ready for step-by-step approval.',
      steps,
    };
  } catch {
    return {
      summary: 'Unable to parse structured runbook steps from AI response.',
      steps: [],
    };
  }
}

export async function generateAiTaskPlan(params: {
  goal: string;
  primaryConnection: ApiConnectionConfig;
  primaryModel: string;
  allConnections: ApiConnectionConfig[];
  failoverConnectionIds: string[];
  systemInstruction: string;
  reasoningPreset?: ReasoningPreset;
}): Promise<AiTaskPlan> {
  const planContract = [
    params.systemInstruction,
    'Create a concise, practical multi-step Windows PowerShell runbook (2 to 5 steps) to accomplish the user goal safely.',
    'Prefer read-only inspection steps first, then safe build/action steps.',
    'Return ONLY valid JSON: { "summary": string, "steps": [{ "title": string, "command": string, "rationale": string, "riskHint": "read-only"|"standard"|"elevated"|"destructive" }] }.',
  ].join('\n\n');

  const candidates: Array<{ conn: ApiConnectionConfig; model: string }> = [
    { conn: params.primaryConnection, model: params.primaryModel },
  ];
  const seen = new Set<string>([params.primaryConnection.id]);
  for (const id of params.failoverConnectionIds) {
    if (seen.has(id)) continue;
    const found = params.allConnections.find((c) => c.id === id && c.enabled);
    if (found) {
      seen.add(found.id);
      candidates.push({ conn: found, model: found.defaultModel || found.models[0] || '' });
    }
  }

  let lastErr: unknown = null;
  const startedAt = Date.now();

  for (const { conn, model } of candidates) {
    const targetModel = model.trim() || conn.defaultModel || conn.models[0];
    try {
      let rawText = '';
      if (conn.provider === 'gemini') {
        const envName = conn.envVarName.trim() || 'GEMINI_API_KEY';
        const apiKey = resolveEnvSecret(envName);
        if (!apiKey) throw new Error(`${envName} is not configured.`);
        const ai = buildGeminiClient(apiKey);
        const thinkingConfig = getGeminiThinkingConfig(targetModel, params.reasoningPreset);
        const response = await ai.models.generateContent({
          model: targetModel,
          contents: `Goal:\n${params.goal}`,
          config: {
            systemInstruction: planContract,
            ...(thinkingConfig ? { thinkingConfig } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                steps: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      command: { type: Type.STRING },
                      rationale: { type: Type.STRING },
                      riskHint: { type: Type.STRING },
                    },
                    required: ['title', 'command', 'rationale', 'riskHint'],
                  },
                },
              },
              required: ['summary', 'steps'],
            },
          },
        });
        rawText = response.text ?? '';
      } else {
        const { reply } = await invokeAiConnection({
          connection: conn,
          model: targetModel,
          systemInstruction: planContract,
          userContent: `Goal:\n${params.goal}`,
          reasoningPreset: params.reasoningPreset,
        });
        rawText = reply.answer;
      }

      const parsed = parseTaskSteps(rawText);
      const latencyMs = Date.now() - startedAt;
      return {
        goal: params.goal,
        summary: parsed.summary,
        connectionName: conn.name,
        modelUsed: targetModel,
        latencyMs,
        estTokens: estimateTokens(planContract + params.goal + rawText),
        steps: parsed.steps,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Failed to generate task plan.');
}

const VALID_SEVERITIES = new Set<PanelAiAuditFinding['severity']>([
  'info',
  'low',
  'medium',
  'high',
  'critical',
]);
const VALID_RISK_LEVELS = new Set<PanelAiAuditResult['riskLevel']>([
  'low',
  'medium',
  'high',
  'critical',
]);
const VALID_COMMAND_RISKS = new Set<RiskTier>([
  'read-only',
  'standard',
  'elevated',
  'destructive',
]);

export function parsePanelAiAuditReply(rawJson: string): {
  score: number;
  riskLevel: PanelAiAuditResult['riskLevel'];
  executiveSummary: string;
  findings: PanelAiAuditFinding[];
  recommendedCommands: PanelAiAuditCommand[];
} {
  const trimmed = (rawJson ?? '').trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fence ? fence[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate) as {
      score?: number;
      riskLevel?: string;
      executiveSummary?: string;
      findings?: Array<Partial<PanelAiAuditFinding>>;
      recommendedCommands?: Array<Partial<PanelAiAuditCommand>>;
    };
    const scoreRaw = Number(parsed.score);
    const score = Number.isFinite(scoreRaw)
      ? Math.max(0, Math.min(100, Math.round(scoreRaw)))
      : 78;
    const riskLevel = VALID_RISK_LEVELS.has(parsed.riskLevel as PanelAiAuditResult['riskLevel'])
      ? (parsed.riskLevel as PanelAiAuditResult['riskLevel'])
      : score >= 85
        ? 'low'
        : score >= 65
          ? 'medium'
          : score >= 40
            ? 'high'
            : 'critical';

    const findings: PanelAiAuditFinding[] = (Array.isArray(parsed.findings) ? parsed.findings : [])
      .filter((f) => f && (typeof f.title === 'string' || typeof f.detail === 'string'))
      .slice(0, 8)
      .map((f, idx) => ({
        severity: VALID_SEVERITIES.has(f.severity as PanelAiAuditFinding['severity'])
          ? (f.severity as PanelAiAuditFinding['severity'])
          : 'info',
        title:
          typeof f.title === 'string' && f.title.trim()
            ? f.title.trim().slice(0, 120)
            : `Finding ${idx + 1}`,
        detail:
          typeof f.detail === 'string' && f.detail.trim()
            ? f.detail.trim().slice(0, 500)
            : 'Inspection observation noted.',
        recommendation:
          typeof f.recommendation === 'string' && f.recommendation.trim()
            ? f.recommendation.trim().slice(0, 320)
            : 'Review and apply mitigation if needed.',
        command:
          typeof f.command === 'string' && f.command.trim()
            ? f.command.trim().slice(0, 400)
            : undefined,
      }));

    const recommendedCommands: PanelAiAuditCommand[] = (
      Array.isArray(parsed.recommendedCommands) ? parsed.recommendedCommands : []
    )
      .filter((c) => c && typeof c.command === 'string' && c.command.trim().length > 0)
      .slice(0, 5)
      .map((c, idx) => ({
        label:
          typeof c.label === 'string' && c.label.trim()
            ? c.label.trim().slice(0, 80)
            : `Action ${idx + 1}`,
        command: String(c.command).trim().slice(0, 400),
        riskHint: VALID_COMMAND_RISKS.has(c.riskHint as RiskTier)
          ? (c.riskHint as RiskTier)
          : 'read-only',
      }));

    return {
      score,
      riskLevel,
      executiveSummary:
        typeof parsed.executiveSummary === 'string' && parsed.executiveSummary.trim()
          ? parsed.executiveSummary.trim().slice(0, 1200)
          : 'Panel telemetry and configuration audit completed.',
      findings,
      recommendedCommands,
    };
  } catch {
    return {
      score: 75,
      riskLevel: 'medium',
      executiveSummary: trimmed.slice(0, 1200) || 'Audit completed.',
      findings: [],
      recommendedCommands: [],
    };
  }
}

export async function generatePanelAiAudit(params: {
  sectionId: string;
  sectionLabel: string;
  lens: PanelAiAuditLens;
  focusPrompt?: string;
  contextSnapshot: string;
  contextSources: string[];
  primaryConnection: ApiConnectionConfig;
  primaryModel: string;
  allConnections: ApiConnectionConfig[];
  failoverConnectionIds: string[];
  globalSystemInstructions?: string;
  reasoningPreset: ReasoningPreset;
}): Promise<PanelAiAuditResult> {
  const lensDirective: Record<PanelAiAuditLens, string> = {
    security:
      'Audit strictly for security exposures, privilege escalation risks, unencrypted/open endpoints, unpinned secrets, or weak guardrails.',
    performance:
      'Audit for resource bottlenecks, thermal/driver latency, scheduler inefficiency, caching opportunities, and throughput improvements.',
    remediation:
      'Diagnose root causes of warnings/errors/stale state and provide safe, ordered PowerShell or diagnostic remediation commands.',
    compliance:
      'Verify backup coverage, rollback readiness, SHA-256 audit integrity, policy enforcement, and configuration hygiene.',
  };

  const systemInstruction = [
    `You are MoneyDeck Principal AI Auditor inspecting panel [${params.sectionId}] "${params.sectionLabel}".`,
    `Active audit lens: ${params.lens.toUpperCase()} — ${lensDirective[params.lens]}`,
    params.globalSystemInstructions
      ? `Operator Global Instructions: ${params.globalSystemInstructions}`
      : '',
    'Ground every finding ONLY in the provided live host telemetry and panel state. Do not invent fake issues or raw PCI/USB Hardware IDs.',
    'Prefer read-only inspection commands unless the user explicitly asked for state modification.',
    'Return valid JSON matching { score (0..100 integer), riskLevel ("low"|"medium"|"high"|"critical"), executiveSummary, findings: [{ severity, title, detail, recommendation, command? }], recommendedCommands: [{ label, command, riskHint }] }.',
  ]
    .filter(Boolean)
    .join('\n');

  const userContent = [
    `Panel Telemetry & Context (${params.contextSources.join(', ')}):`,
    params.contextSnapshot,
    params.focusPrompt?.trim()
      ? `\nOperator Specific Question / Focus:\n${params.focusPrompt.trim()}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const candidates: Array<{ conn: ApiConnectionConfig; model: string }> = [
    { conn: params.primaryConnection, model: params.primaryModel },
  ];
  const seen = new Set<string>([params.primaryConnection.id]);
  for (const id of params.failoverConnectionIds) {
    if (seen.has(id)) continue;
    const found = params.allConnections.find((c) => c.id === id && c.enabled);
    if (found) {
      seen.add(found.id);
      candidates.push({ conn: found, model: found.defaultModel || found.models[0] || '' });
    }
  }

  let lastErr: unknown = null;
  const startedAt = Date.now();

  for (let i = 0; i < candidates.length; i++) {
    const { conn, model } = candidates[i];
    const targetModel = model.trim() || conn.defaultModel || conn.models[0] || 'gemini-4-hydrogen';
    try {
      let rawText = '';
      if (conn.provider === 'gemini') {
        const envName = conn.envVarName.trim() || 'GEMINI_API_KEY';
        const apiKey = resolveEnvSecret(envName);
        if (!apiKey) {
          throw new Error(
            `Server environment variable ${envName} is not configured. Check Settings > Secrets.`
          );
        }
        const ai = buildGeminiClient(apiKey);
        const thinkingConfig = getGeminiThinkingConfig(targetModel, params.reasoningPreset);
        const response = await ai.models.generateContent({
          model: targetModel,
          contents: userContent,
          config: {
            systemInstruction,
            ...(thinkingConfig ? { thinkingConfig } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                score: { type: Type.INTEGER },
                riskLevel: { type: Type.STRING },
                executiveSummary: { type: Type.STRING },
                findings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      severity: { type: Type.STRING },
                      title: { type: Type.STRING },
                      detail: { type: Type.STRING },
                      recommendation: { type: Type.STRING },
                      command: { type: Type.STRING },
                    },
                    required: ['severity', 'title', 'detail', 'recommendation'],
                  },
                },
                recommendedCommands: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      command: { type: Type.STRING },
                      riskHint: { type: Type.STRING },
                    },
                    required: ['label', 'command', 'riskHint'],
                  },
                },
              },
              required: [
                'score',
                'riskLevel',
                'executiveSummary',
                'findings',
                'recommendedCommands',
              ],
            },
          },
        });
        rawText = response.text ?? '';
      } else if (conn.provider === 'anthropic') {
        const envName = conn.envVarName.trim() || 'ANTHROPIC_API_KEY';
        const apiKey = resolveEnvSecret(envName);
        if (!apiKey) throw new Error(`Set ${envName} in your local .env file first.`);
        const endpoint = `${conn.baseUrl.replace(/\/$/, '')}/messages`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: targetModel,
            max_tokens: 1800,
            system: `${systemInstruction}\nReturn ONLY raw valid JSON without markdown fences.`,
            messages: [{ role: 'user', content: userContent }],
          }),
          signal: AbortSignal.timeout(35_000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          content?: Array<{ type?: string; text?: string }>;
          error?: { message?: string };
        };
        if (!res.ok) throw new Error(data?.error?.message || `${conn.name} returned HTTP ${res.status}.`);
        rawText = data.content?.find((p) => p.type === 'text')?.text ?? data.content?.[0]?.text ?? '';
      } else {
        // Direct structured JSON mode for Ollama (/v1/chat/completions or native) and OpenAI-compatible endpoints
        const urlErr = validateConnectionUrl(conn.baseUrl, conn.provider);
        if (urlErr) throw new Error(urlErr);
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (conn.envVarName.trim()) {
          const apiKey = resolveEnvSecret(conn.envVarName);
          if (!apiKey) throw new Error(`Set ${conn.envVarName} in your local .env file first.`);
          headers.Authorization = `Bearer ${apiKey}`;
        }
        const endpoint = `${conn.baseUrl.replace(/\/$/, '')}/chat/completions`;
        const payload: Record<string, unknown> = {
          model: targetModel,
          messages: [
            { role: 'system', content: `${systemInstruction}\nReturn ONLY raw valid JSON.` },
            { role: 'user', content: userContent },
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' },
        };
        if (conn.provider === 'ollama') {
          payload.format = 'json';
        }
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(35_000),
        });
        const data = (await res.json().catch(() => ({}))) as {
          choices?: Array<{ message?: { content?: string } }>;
          error?: { message?: string };
        };
        if (!res.ok) throw new Error(data?.error?.message || `${conn.name} returned HTTP ${res.status}.`);
        rawText = data.choices?.[0]?.message?.content ?? '';
      }

      const parsed = parsePanelAiAuditReply(rawText);
      const latencyMs = Date.now() - startedAt;
      return {
        sectionId: params.sectionId,
        sectionLabel: params.sectionLabel,
        lens: params.lens,
        reasoningPreset: params.reasoningPreset,
        score: parsed.score,
        riskLevel: parsed.riskLevel,
        executiveSummary: parsed.executiveSummary,
        findings: parsed.findings,
        recommendedCommands: parsed.recommendedCommands,
        contextSources: params.contextSources,
        connectionName: conn.name,
        modelUsed: targetModel,
        failoverTriggered: i > 0,
        latencyMs,
        estTokens: estimateTokens(systemInstruction + userContent + rawText),
        generatedAt: new Date().toISOString(),
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Panel AI audit failed across all enabled connections.');
}

export interface AgentFunctionCallDecision {
  toolName: 'run_readonly_powershell' | 'search_workspace_rag' | 'read_workspace_file' | 'propose_mutating_command';
  args: Record<string, string>;
  rationale: string;
}

/**
 * Uses Gemini native Function Calling (tool declarations) to pick the next diagnostic
 * or remediation tool for an autonomous agent goal. Returns null if the active connection
 * is non-Gemini or unconfigured so callers can fall back cleanly.
 */
export async function planAutonomousToolsWithGemini(params: {
  connection: ApiConnectionConfig;
  model: string;
  agentPrompt: string;
  goal: string;
  availableTools?: string[];
}): Promise<AgentFunctionCallDecision[] | null> {
  if (params.connection.provider !== 'gemini') return null;
  const envName = params.connection.envVarName.trim() || 'GEMINI_API_KEY';
  const apiKey = resolveEnvSecret(envName);
  if (!apiKey) return null;

  const targetModel = params.model.trim() || params.connection.defaultModel || 'gemini-4-hydrogen';
  const ai = buildGeminiClient(apiKey);

  try {
    const response = await ai.models.generateContent({
      model: targetModel,
      contents: `Autonomous Agent Goal:\n${params.goal}\n\nSelect 1 to 3 read-only inspection tool calls to investigate this goal before synthesizing the final answer.`,
      config: {
        systemInstruction: `${params.agentPrompt}\nCall read-only inspection tools first. Never execute destructive commands directly; use propose_mutating_command if state changes are needed.`,
        tools: [
          {
            functionDeclarations: [
              {
                name: 'run_readonly_powershell',
                description: 'Execute a safe read-only PowerShell or host inspection command (e.g. Get-Process, Get-Volume, git status, Get-Service).',
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    command: { type: Type.STRING, description: 'Single read-only inspection command.' },
                    rationale: { type: Type.STRING, description: 'Short explanation of why this command helps.' },
                  },
                  required: ['command', 'rationale'],
                },
              },
              {
                name: 'search_workspace_rag',
                description: 'Search indexed project documentation and source files in the active workspace.',
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    query: { type: Type.STRING, description: 'Search terms to look up in workspace RAG.' },
                    rationale: { type: Type.STRING, description: 'Why these docs/code files are relevant.' },
                  },
                  required: ['query', 'rationale'],
                },
              },
              {
                name: 'read_workspace_file',
                description: 'Read a specific file inside the confined workspace root.',
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    relativePath: { type: Type.STRING, description: 'Relative path inside workspace (e.g. package.json).' },
                    rationale: { type: Type.STRING, description: 'Why this file should be inspected.' },
                  },
                  required: ['relativePath', 'rationale'],
                },
              },
              {
                name: 'propose_mutating_command',
                description: 'Propose a state-changing or elevated PowerShell command for human operator approval (never auto-executed).',
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    command: { type: Type.STRING, description: 'The proposed PowerShell remediation command.' },
                    rationale: { type: Type.STRING, description: 'Safety rationale and expected impact.' },
                  },
                  required: ['command', 'rationale'],
                },
              },
            ],
          },
        ],
      },
    });

    const calls = response.functionCalls ?? [];
    if (calls.length === 0) return null;

    const validTools = new Set([
      'run_readonly_powershell',
      'search_workspace_rag',
      'read_workspace_file',
      'propose_mutating_command',
    ]);
    const decisions: AgentFunctionCallDecision[] = [];
    for (const c of calls.slice(0, 4)) {
      if (!c.name || !validTools.has(c.name)) continue;
      const rawArgs = (c.args ?? {}) as Record<string, unknown>;
      const args: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawArgs)) {
        if (typeof v === 'string') args[k] = v;
      }
      decisions.push({
        toolName: c.name as AgentFunctionCallDecision['toolName'],
        args,
        rationale: args.rationale || `Invoke ${c.name}`,
      });
    }
    return decisions.length > 0 ? decisions : null;
  } catch {
    return null;
  }
}



