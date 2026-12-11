import fs from 'node:fs';
import path from 'node:path';
import { resolveConfinedWorkspacePath } from './workspaceFs.ts';
import { validateConnectionUrl } from './aiRouter.ts';
import type {
  AgentTraceEntry,
  AutonomousToolKind,
  McpToolServer,
  RagChunkSummary,
} from '../types/moneydeck.ts';

export interface RagChunkRecord {
  id: string;
  relativePath: string;
  content: string;
  tokens: Set<string>;
  startLine: number;
  endLine: number;
  language: string;
}

const IGNORED_RAG_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.playwright-cli',
  'coverage',
  '.venv',
  'venv',
]);

const ALLOWED_RAG_EXTS = new Set([
  '.md',
  '.txt',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.json',
  '.ps1',
  '.psm1',
  '.py',
  '.yml',
  '.yaml',
  '.toml',
  '.sh',
  '.config',
  '.sql',
  '.css',
  '.html',
  '.log',
]);

const SAFE_STDIO_BIN_REGEX = /^[A-Za-z0-9._-]+$/;

function detectLanguageFromPath(relativePath: string): string {
  const ext = path.extname(relativePath).toLowerCase();
  switch (ext) {
    case '.ts':
    case '.tsx':
      return 'TypeScript';
    case '.js':
    case '.jsx':
      return 'JavaScript';
    case '.ps1':
    case '.psm1':
      return 'PowerShell';
    case '.py':
      return 'Python';
    case '.md':
      return 'Markdown';
    case '.json':
      return 'JSON';
    case '.yml':
    case '.yaml':
      return 'YAML';
    case '.sql':
      return 'SQL';
    case '.sh':
      return 'Bash';
    default:
      return 'Text';
  }
}

export function extractTemplateVariables(body: string): string[] {
  const found = new Set<string>();
  const regex = /\{\{\s*([A-Za-z0-9_.-]{1,40})\s*\}\}/g;
  let match = regex.exec(body);
  while (match) {
    found.add(match[1]);
    match = regex.exec(body);
  }
  return Array.from(found);
}

export function renderPromptTemplate(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([A-Za-z0-9_.-]{1,40})\s*\}\}/g, (_full, key: string) => {
    const replacement = values[key];
    return typeof replacement === 'string' && replacement.trim() ? replacement.trim() : `{{${key}}}`;
  });
}

export function tokenizeForRag(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && w.length <= 48);
}

export function chunkTextForRag(
  relativePath: string,
  text: string,
  chunkSize = 900,
  overlap = 140
): RagChunkRecord[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];

  // Build line start offset table so every chunk has exact 1-based startLine and endLine
  const lineStarts: number[] = [0];
  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i] === '\n') {
      lineStarts.push(i + 1);
    }
  }

  const offsetToLine = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (lineStarts[mid] <= offset) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return Math.max(1, high + 1);
  };

  const language = detectLanguageFromPath(relativePath);
  const chunks: RagChunkRecord[] = [];
  let cursor = 0;
  let idx = 0;

  while (cursor < normalized.length && idx < 45) {
    const endOffset = Math.min(normalized.length, cursor + chunkSize);
    const rawSlice = normalized.slice(cursor, endOffset);
    const slice = rawSlice.trim();
    if (slice.length >= 24) {
      const startLine = offsetToLine(cursor);
      const endLine = offsetToLine(Math.max(cursor, endOffset - 1));
      chunks.push({
        id: `${relativePath}#L${startLine}-L${endLine}`,
        relativePath,
        content: slice,
        tokens: new Set(tokenizeForRag(`${relativePath} ${slice}`)),
        startLine,
        endLine,
        language,
      });
    }
    if (endOffset >= normalized.length) break;
    cursor += Math.max(200, chunkSize - overlap);
    idx += 1;
  }

  return chunks;
}

export function buildWorkspaceRagIndex(
  workspaceRoot: string,
  folders: string[] = [''],
  onProgress?: (info: { filesProcessed: number; chunksCreated: number; currentFile: string }) => void
): { fileCount: number; chunks: RagChunkRecord[]; indexedFolders: string[] } {
  const cleanFolders = folders
    .map((f) => f.trim().replace(/^\/+/, ''))
    .filter((f, idx, arr) => arr.indexOf(f) === idx);
  const effectiveFolders = cleanFolders.length > 0 ? cleanFolders : [''];

  const chunks: RagChunkRecord[] = [];
  const seenFiles = new Set<string>();
  const MAX_FILES = 160;
  const MAX_CHUNKS = 1600;
  const MAX_FILE_BYTES = 200 * 1024;

  function walk(absDir: string, depth: number) {
    if (depth > 5 || seenFiles.size >= MAX_FILES || chunks.length >= MAX_CHUNKS) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const d of dirents) {
      if (seenFiles.size >= MAX_FILES || chunks.length >= MAX_CHUNKS) break;
      const name = d.name;
      if (
        name.startsWith('.env') ||
        name === '.moneydeck-state.json' ||
        name === '.commanddeck-state.json'
      ) {
        continue;
      }
      const fullPath = path.join(absDir, name);

      if (d.isDirectory()) {
        if (IGNORED_RAG_DIRS.has(name) || name.startsWith('.')) continue;
        walk(fullPath, depth + 1);
      } else if (d.isFile()) {
        const ext = path.extname(name).toLowerCase();
        if (!ALLOWED_RAG_EXTS.has(ext)) continue;
        const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
        if (seenFiles.has(rel)) continue;
        try {
          const stat = fs.statSync(fullPath);
          if (stat.size > MAX_FILE_BYTES || stat.size === 0) continue;
          const buf = fs.readFileSync(fullPath);
          if (buf.includes(0)) continue; // skip binary
          const text = buf.toString('utf8');
          const fileChunks = chunkTextForRag(rel, text);
          if (fileChunks.length > 0) {
            seenFiles.add(rel);
            for (const c of fileChunks) {
              if (chunks.length < MAX_CHUNKS) chunks.push(c);
            }
            onProgress?.({
              filesProcessed: seenFiles.size,
              chunksCreated: chunks.length,
              currentFile: rel,
            });
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  for (const folder of effectiveFolders) {
    try {
      const { fullPath: targetDir } = resolveConfinedWorkspacePath(workspaceRoot, folder, {
        allowRoot: true,
      });
      if (fs.existsSync(targetDir) && fs.statSync(targetDir).isDirectory()) {
        walk(targetDir, 0);
      }
    } catch {
      // Ignore unsafe/non-existent folder entries
    }
  }

  return {
    fileCount: seenFiles.size,
    chunks,
    indexedFolders: effectiveFolders,
  };
}

export function searchRagChunks(
  chunks: RagChunkRecord[],
  query: string,
  topK = 4
): RagChunkSummary[] {
  const qTokens = tokenizeForRag(query);
  const qLower = query.trim().toLowerCase();
  if (qTokens.length === 0 || chunks.length === 0) return [];

  const scored: RagChunkSummary[] = [];
  for (const chunk of chunks) {
    let score = 0;
    for (const tok of qTokens) {
      if (chunk.tokens.has(tok)) {
        score += tok.length >= 5 ? 2.2 : 1.2;
      }
      if (chunk.relativePath.toLowerCase().includes(tok)) {
        score += 1.5;
      }
    }
    if (qLower.length >= 4 && chunk.content.toLowerCase().includes(qLower)) {
      score += 4;
    }
    if (score > 0) {
      scored.push({
        id: chunk.id,
        relativePath: chunk.relativePath,
        excerpt: chunk.content.slice(0, 420),
        score: Number(score.toFixed(2)),
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        language: chunk.language,
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(12, topK)));
}

export function validateMcpServerPayload(input: {
  name: string;
  transport: McpToolServer['transport'];
  commandOrUrl: string;
  args?: string[];
  description?: string;
}): string | null {
  if (!input.name.trim() || input.name.trim().length > 80) {
    return 'MCP server name is required (max 80 characters).';
  }
  if (input.transport !== 'stdio' && input.transport !== 'http-sse') {
    return 'Transport must be stdio or http-sse.';
  }
  const target = input.commandOrUrl.trim();
  if (!target) {
    return input.transport === 'stdio'
      ? 'Executable command name is required (e.g. npx, uvx, node).'
      : 'Loopback or HTTPS MCP server URL is required.';
  }
  if (input.transport === 'stdio') {
    if (!SAFE_STDIO_BIN_REGEX.test(target)) {
      return 'Stdio executable must be a safe binary name (letters, numbers, dot, dash, underscore only).';
    }
    if (Array.isArray(input.args)) {
      for (const arg of input.args) {
        if (typeof arg !== 'string' || arg.length > 260 || /[;&|`$<>]/.test(arg)) {
          return 'MCP arguments contain unsafe shell metacharacters.';
        }
      }
    }
  } else {
    const urlErr = validateConnectionUrl(target, 'openai-compatible');
    if (urlErr) return urlErr;
  }
  return null;
}

export function appendAgentTrace(
  traces: AgentTraceEntry[],
  entry: AgentTraceEntry,
  maxItems = 80
): AgentTraceEntry[] {
  return [entry, ...traces].slice(0, maxItems);
}

const ALLOWED_STDIO_MCP_BINS = new Set(['node', 'npx', 'uvx', 'python', 'python3', 'deno', 'bun', 'tsx']);

export async function probeMcpServer(server: McpToolServer): Promise<{
  ok: boolean;
  message: string;
  tools: Array<{ name: string; description?: string }>;
}> {
  if (server.transport === 'http-sse') {
    const urlErr = validateConnectionUrl(server.commandOrUrl, 'openai-compatible');
    if (urlErr) {
      return { ok: false, message: urlErr, tools: [] };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const rpcRes = await fetch(server.commandOrUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        signal: controller.signal,
      });
      if (rpcRes.ok) {
        const text = await rpcRes.text();
        try {
          const parsed = JSON.parse(text) as { result?: { tools?: Array<{ name?: string; description?: string }> } };
          const tools = Array.isArray(parsed?.result?.tools)
            ? parsed.result!.tools
                .filter((t) => typeof t?.name === 'string')
                .map((t) => ({ name: String(t.name), description: t.description ? String(t.description) : undefined }))
                .slice(0, 40)
            : [];
          return {
            ok: true,
            message: tools.length > 0 ? `Connected — discovered ${tools.length} MCP tool(s).` : 'Endpoint reachable (HTTP 200).',
            tools,
          };
        } catch {
          return { ok: true, message: `Endpoint reachable (HTTP ${rpcRes.status}, SSE stream ready).`, tools: [] };
        }
      }
      return { ok: false, message: `MCP endpoint returned HTTP ${rpcRes.status}.`, tools: [] };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? `MCP endpoint unreachable: ${err.message}` : 'MCP endpoint unreachable.',
        tools: [],
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // stdio probe (strictly allowlisted binary names only, 3.5s bounded timeout)
  const bin = server.commandOrUrl.trim().toLowerCase().replace(/\.exe$/, '');
  if (!ALLOWED_STDIO_MCP_BINS.has(bin)) {
    return {
      ok: false,
      message: `Stdio probe supports allowlisted runtimes (${Array.from(ALLOWED_STDIO_MCP_BINS).join(', ')}).`,
      tools: [],
    };
  }

  const { spawn } = await import('node:child_process');
  return new Promise((resolve) => {
    let settled = false;
    let outBuf = '';
    let errBuf = '';
    const finish = (ok: boolean, message: string, tools: Array<{ name: string; description?: string }> = []) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve({ ok, message, tools });
    };

    const child = spawn(server.commandOrUrl.trim(), server.args || [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      finish(
        false,
        errBuf.trim()
          ? `MCP stdio timed out: ${errBuf.trim().slice(0, 160)}`
          : 'MCP stdio process started but did not respond to JSON-RPC tools/list within 3.5s.'
      );
    }, 3500);

    child.on('error', (err) => {
      finish(false, `Failed to spawn "${server.commandOrUrl}": ${err.message}`);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      errBuf += chunk.toString('utf8');
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      outBuf += chunk.toString('utf8');
      for (const line of outBuf.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed) as { id?: number; result?: { tools?: Array<{ name?: string; description?: string }> } };
          if (msg.id === 2 && Array.isArray(msg.result?.tools)) {
            const tools = msg.result.tools
              .filter((t) => typeof t?.name === 'string')
              .map((t) => ({ name: String(t.name), description: t.description ? String(t.description) : undefined }))
              .slice(0, 40);
            finish(true, `Connected via stdio — discovered ${tools.length} tool(s).`, tools);
            return;
          }
        } catch {
          // Wait for complete line
        }
      }
    });

    try {
      const initReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'MoneyDeck', version: '1.0' } },
      });
      const listReq = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      child.stdin?.write(`${initReq}\n${listReq}\n`);
    } catch {
      finish(false, 'Unable to write JSON-RPC handshake to MCP stdin.');
    }
  });
}

export async function invokeMcpTool(
  server: McpToolServer,
  toolName: string,
  args: Record<string, unknown> = {}
): Promise<{ ok: boolean; output: string; durationMs: number }> {
  const startedAt = Date.now();
  const cleanToolName = toolName.trim();
  if (!cleanToolName || !/^[A-Za-z0-9_.:/-]{1,80}$/.test(cleanToolName)) {
    return { ok: false, output: 'Invalid MCP tool name.', durationMs: 0 };
  }

  if (server.transport === 'http-sse') {
    const urlErr = validateConnectionUrl(server.commandOrUrl, 'openai-compatible');
    if (urlErr) return { ok: false, output: urlErr, durationMs: Date.now() - startedAt };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(server.commandOrUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: cleanToolName, arguments: args },
        }),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          output: `MCP server returned HTTP ${res.status}: ${text.slice(0, 400)}`,
          durationMs: Date.now() - startedAt,
        };
      }
      try {
        const parsed = JSON.parse(text) as {
          result?: { content?: Array<{ text?: string }>; isError?: boolean };
          error?: { message?: string };
        };
        if (parsed.error) {
          return {
            ok: false,
            output: parsed.error.message || 'MCP tool call failed.',
            durationMs: Date.now() - startedAt,
          };
        }
        const contentText = Array.isArray(parsed.result?.content)
          ? parsed.result!.content
              .map((c) => (typeof c?.text === 'string' ? c.text : JSON.stringify(c)))
              .join('\n')
          : JSON.stringify(parsed.result ?? parsed, null, 2);
        return {
          ok: !parsed.result?.isError,
          output: contentText.slice(0, 8000),
          durationMs: Date.now() - startedAt,
        };
      } catch {
        return { ok: true, output: text.slice(0, 8000), durationMs: Date.now() - startedAt };
      }
    } catch (err) {
      return {
        ok: false,
        output: err instanceof Error ? `MCP call failed: ${err.message}` : 'MCP tool call failed.',
        durationMs: Date.now() - startedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  const bin = server.commandOrUrl.trim().toLowerCase().replace(/\.exe$/, '');
  if (!ALLOWED_STDIO_MCP_BINS.has(bin)) {
    return {
      ok: false,
      output: `Stdio MCP execution requires allowlisted runtimes (${Array.from(ALLOWED_STDIO_MCP_BINS).join(', ')}).`,
      durationMs: Date.now() - startedAt,
    };
  }

  const { spawn } = await import('node:child_process');
  return new Promise((resolve) => {
    let settled = false;
    let outBuf = '';
    let errBuf = '';
    const finish = (ok: boolean, output: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve({ ok, output: output.slice(0, 8000), durationMs: Date.now() - startedAt });
    };

    const child = spawn(server.commandOrUrl.trim(), server.args || [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      finish(
        false,
        errBuf.trim()
          ? `MCP stdio timed out: ${errBuf.trim().slice(0, 240)}`
          : `MCP tool "${cleanToolName}" did not respond within 8s.`
      );
    }, 8000);

    child.on('error', (err) => finish(false, `Failed to spawn "${server.commandOrUrl}": ${err.message}`));
    child.stderr?.on('data', (chunk: Buffer) => {
      errBuf += chunk.toString('utf8');
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      outBuf += chunk.toString('utf8');
      for (const line of outBuf.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number;
            result?: { content?: Array<{ text?: string }>; isError?: boolean };
            error?: { message?: string };
          };
          if (msg.id === 3) {
            if (msg.error) {
              finish(false, msg.error.message || 'MCP tool call returned an error.');
              return;
            }
            const text = Array.isArray(msg.result?.content)
              ? msg.result!.content
                  .map((c) => (typeof c?.text === 'string' ? c.text : JSON.stringify(c)))
                  .join('\n')
              : JSON.stringify(msg.result ?? msg, null, 2);
            finish(!msg.result?.isError, text || '(Empty MCP tool response)');
            return;
          }
        } catch {
          // Wait for complete line
        }
      }
    });

    try {
      const initReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'MoneyDeck', version: '2.0' } },
      });
      const callReq = JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: cleanToolName, arguments: args },
      });
      child.stdin?.write(`${initReq}\n${callReq}\n`);
    } catch {
      finish(false, 'Unable to write JSON-RPC tools/call to MCP stdin.');
    }
  });
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export async function searchRagSemanticWithOllama(
  chunks: RagChunkRecord[],
  query: string,
  ollamaBaseUrl = 'http://127.0.0.1:11434',
  topK = 4
): Promise<{ matches: RagChunkSummary[]; modeUsed: 'semantic' | 'keyword'; note?: string }> {
  // First pre-filter top 18 candidates via keyword score (or first 18 if query is broad)
  const candidates = searchRagChunks(chunks, query, 18);
  const candidateChunks =
    candidates.length > 0
      ? candidates
          .map((c) => chunks.find((ch) => ch.id === c.id))
          .filter((c): c is RagChunkRecord => Boolean(c))
      : chunks.slice(0, 18);

  if (candidateChunks.length === 0) {
    return { matches: [], modeUsed: 'keyword' };
  }

  try {
    const root = ollamaBaseUrl.replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const embedRes = await fetch(`${root}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'nomic-embed-text',
        input: [query, ...candidateChunks.map((c) => c.content.slice(0, 600))],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!embedRes.ok) {
      return {
        matches: searchRagChunks(chunks, query, topK),
        modeUsed: 'keyword',
        note: 'Ollama embedding model (nomic-embed-text) not loaded — fell back to fast local keyword ranking.',
      };
    }
    const data = (await embedRes.json()) as { embeddings?: number[][] };
    if (!Array.isArray(data.embeddings) || data.embeddings.length !== candidateChunks.length + 1) {
      return {
        matches: searchRagChunks(chunks, query, topK),
        modeUsed: 'keyword',
        note: 'Embedding response incomplete — fell back to keyword ranking.',
      };
    }

    const qVec = data.embeddings[0];
    const scored: RagChunkSummary[] = candidateChunks.map((ch, idx) => ({
      id: ch.id,
      relativePath: ch.relativePath,
      excerpt: ch.content.slice(0, 420),
      score: Number((cosineSimilarity(qVec, data.embeddings![idx + 1]) * 10).toFixed(2)),
      startLine: ch.startLine,
      endLine: ch.endLine,
      language: ch.language,
    }));
    scored.sort((a, b) => b.score - a.score);
    return { matches: scored.slice(0, topK), modeUsed: 'semantic' };
  } catch {
    return {
      matches: searchRagChunks(chunks, query, topK),
      modeUsed: 'keyword',
      note: 'Local Ollama embeddings unreachable — fell back to fast keyword ranking.',
    };
  }
}

export interface PlannedAutonomousStep {
  thought: string;
  tool: AutonomousToolKind;
  toolInput: string;
}

/**
 * Generates a deterministic, goal-aware multi-step ReAct tool-use plan for the Autonomous Agent Loop.
 * Used to seed or guide multi-step PowerShell + RAG + workspace inspection workflows.
 */
export function buildAutonomousToolSequence(goal: string): PlannedAutonomousStep[] {
  const g = goal.toLowerCase();
  const steps: PlannedAutonomousStep[] = [];

  if (/port|socket|network|iis|3000|listen|connection|wifi|lan/i.test(g)) {
    steps.push({
      thought: 'Inspect active listening TCP ports and owning process IDs on the local host.',
      tool: 'run_readonly_powershell',
      toolInput:
        'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object -First 12 LocalAddress, LocalPort, OwningProcess | Format-Table -AutoSize',
    });
  } else if (/disk|storage|volume|space|drive/i.test(g)) {
    steps.push({
      thought: 'Query mounted disk volumes, free capacity, and filesystem health.',
      tool: 'run_readonly_powershell',
      toolInput: 'Get-PSDrive -PSProvider FileSystem | Select-Object Name, Used, Free, Root',
    });
  } else if (/service|docker|hyper-v|vmms|wsl/i.test(g)) {
    steps.push({
      thought: 'Inspect running system services and virtualization/daemon status.',
      tool: 'run_readonly_powershell',
      toolInput:
        'Get-Service | Where-Object {$_.Status -eq "Running"} | Select-Object -First 12 Name, DisplayName, Status',
    });
  } else {
    steps.push({
      thought: 'Sample top active processes ordered by working set memory and CPU time.',
      tool: 'run_readonly_powershell',
      toolInput:
        'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Id, ProcessName, CPU, @{N="MemoryMB";E={[math]::Round($_.WorkingSet64/1MB,1)}}',
    });
  }

  // Step 2: Workspace RAG Knowledge Vault lookup relevant to the goal
  steps.push({
    thought: `Cross-reference the workspace Knowledge Vault for files and scripts matching "${goal.slice(0, 60)}".`,
    tool: 'search_workspace_rag',
    toolInput: goal.slice(0, 90),
  });

  // Step 3: Secondary read-only host probe or mutating proposal if requested
  if (/restart|stop|kill|clean|fix|remediate|reset/i.test(g)) {
    steps.push({
      thought:
        'The goal requests a state-modifying remediation action. Propose the command and pause for explicit operator approval.',
      tool: 'propose_mutating_command',
      toolInput: /service|iis/i.test(g)
        ? 'Restart-Service -Name W3SVC -Force'
        : 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue',
    });
  } else {
    steps.push({
      thought: 'Verify git repository working tree status and recent workspace changes.',
      tool: 'run_readonly_powershell',
      toolInput: 'git status --short --branch',
    });
  }

  return steps;
}

export function buildGroundedRagFallbackAnswer(
  question: string,
  citations: Array<{
    chunkId: string;
    relativePath: string;
    startLine: number;
    endLine: number;
    score: number;
    excerpt: string;
  }>
): string {
  if (citations.length === 0) {
    return `No indexed workspace chunks matched "${question}". Click **Rebuild RAG Index** to scan your active workspace files.`;
  }
  const lines: string[] = [
    `Grounded Knowledge Vault synthesis for **"${question}"** across ${citations.length} cited workspace source(s):`,
    '',
  ];
  citations.forEach((c, idx) => {
    const cleanExcerpt = c.excerpt.replace(/\s+/g, ' ').trim().slice(0, 220);
    lines.push(
      `${idx + 1}. **[${c.relativePath}:L${c.startLine}-L${c.endLine}]** (score ${c.score}): ${cleanExcerpt}...`
    );
  });
  return lines.join('\n');
}

