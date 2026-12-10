import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiTaskPlan,
  AiTaskStep,
  ApiConnectionConfig,
  ApiConnectionTestResult,
  ApiProviderType,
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

function getGeminiThinkingConfig(model: string, preset?: ReasoningPreset) {
  if (!preset) return undefined;
  const supportsThinking =
    model.startsWith('gemini-4-') ||
    model.startsWith('gemini-3') ||
    model.startsWith('gemini-2.5-');
  if (!supportsThinking) return undefined;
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
      targetModel === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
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
            ? `API key verified, but ${targetModel} is temporarily experiencing high demand (503). Try switching to gemini-3.1-flash-lite or retrying shortly.`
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

