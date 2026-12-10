import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendAgentTrace,
  buildWorkspaceRagIndex,
  extractTemplateVariables,
  renderPromptTemplate,
  searchRagChunks,
  validateMcpServerPayload,
} from './agentOps.ts';
import type { AgentTraceEntry } from '../types/moneydeck.ts';

test('extractTemplateVariables and renderPromptTemplate substitute variables cleanly', () => {
  const tpl = 'Check service {{service}} on port {{port}} for {{service}}.';
  assert.deepEqual(extractTemplateVariables(tpl), ['service', 'port']);
  assert.equal(
    renderPromptTemplate(tpl, { service: 'W3SVC', port: '443' }),
    'Check service W3SVC on port 443 for W3SVC.'
  );
});

test('buildWorkspaceRagIndex indexes safe text files, skips .env secrets, and ranks search hits', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-rag-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'runbook.md'),
      'MoneyDeck IIS reverse proxy routes https://moneydeck.local to 127.0.0.1:3000 via NSSM service.'
    );
    fs.writeFileSync(path.join(tmpDir, '.env'), 'GEMINI_API_KEY=SECRET_VALUE_DO_NOT_INDEX');
    const idx = buildWorkspaceRagIndex(tmpDir, ['']);
    assert.equal(idx.fileCount, 1);
    const hits = searchRagChunks(idx.chunks, 'IIS reverse proxy NSSM');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].relativePath, 'runbook.md');
    const secretHits = searchRagChunks(idx.chunks, 'SECRET_VALUE_DO_NOT_INDEX');
    assert.equal(secretHits.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('validateMcpServerPayload enforces safe stdio binaries and loopback/HTTPS URLs', () => {
  assert.equal(
    validateMcpServerPayload({
      name: 'SQLite MCP',
      transport: 'stdio',
      commandOrUrl: 'uvx',
      args: ['mcp-server-sqlite'],
    }),
    null
  );
  assert.ok(
    validateMcpServerPayload({
      name: 'Bad Shell',
      transport: 'stdio',
      commandOrUrl: 'bash -c evil',
      args: [],
    })
  );
  assert.ok(
    validateMcpServerPayload({
      name: 'Bad Metadata',
      transport: 'http-sse',
      commandOrUrl: 'http://169.254.169.254/sse',
    })
  );
});

test('appendAgentTrace keeps newest entries first and respects cap', () => {
  let traces: AgentTraceEntry[] = [];
  for (let i = 0; i < 5; i++) {
    traces = appendAgentTrace(
      traces,
      {
        id: `t-${i}`,
        timestamp: new Date().toISOString(),
        kind: 'chat',
        agentName: 'Code Architect',
        connectionName: 'Google Gemini',
        modelUsed: 'gemini-4-hydrogen',
        promptPreview: `prompt ${i}`,
        ragHits: 0,
        failoverTriggered: false,
        latencyMs: 120,
        estTokens: 50,
        proposedCommand: null,
        status: 'ok',
      },
      3
    );
  }
  assert.equal(traces.length, 3);
  assert.equal(traces[0].id, 't-4');
});
