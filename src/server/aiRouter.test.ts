import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePanelAiAuditReply,
  parseStructuredAiReply,
  sanitizeModelList,
  validateConnectionUrl,
  validateEnvVarName,
} from './aiRouter.ts';

test('validateEnvVarName allows valid env names and rejects raw API keys', () => {
  assert.equal(validateEnvVarName(''), null);
  assert.equal(validateEnvVarName('OPENAI_API_KEY'), null);
  assert.equal(validateEnvVarName('CUSTOM_LLM_2_KEY'), null);
  assert.ok(validateEnvVarName('sk-proj-1234567890abcdef'));
  assert.ok(validateEnvVarName('AIzaSyFakeKeyValue12345'));
  assert.ok(validateEnvVarName('lowercase_key'));
});

test('validateConnectionUrl enforces loopback http or remote https and blocks metadata SSRF', () => {
  assert.equal(validateConnectionUrl('http://127.0.0.1:11434/v1', 'ollama'), null);
  assert.equal(validateConnectionUrl('http://localhost:1234/v1', 'openai-compatible'), null);
  assert.equal(validateConnectionUrl('https://api.openai.com/v1', 'openai-compatible'), null);
  assert.equal(validateConnectionUrl('', 'gemini'), null);
  assert.ok(validateConnectionUrl('http://api.openai.com/v1', 'openai-compatible'));
  assert.ok(validateConnectionUrl('http://169.254.169.254/latest/meta-data', 'openai-compatible'));
  assert.ok(validateConnectionUrl('http://metadata.google.internal/computeMetadata', 'openai-compatible'));
});

test('sanitizeModelList trims, deduplicates, and splits comma/newline strings', () => {
  const models = sanitizeModelList(' gpt-4.1 , gpt-4.1-mini\ngpt-4.1 , , o4-mini ');
  assert.deepEqual(models, ['gpt-4.1', 'gpt-4.1-mini', 'o4-mini']);
});

test('parseStructuredAiReply parses raw JSON, fenced JSON, and plain text fallback', () => {
  const fenced = parseStructuredAiReply(
    '```json\n{"answer":"Check disk X:","proposedCommand":"Get-Volume X","commandRationale":"Reads X volume stats","riskHint":"read-only"}\n```'
  );
  assert.equal(fenced.answer, 'Check disk X:');
  assert.equal(fenced.proposedCommand, 'Get-Volume X');
  assert.equal(fenced.riskHint, 'read-only');

  const plain = parseStructuredAiReply('Run Get-Process to inspect memory.');
  assert.equal(plain.answer, 'Run Get-Process to inspect memory.');
  assert.equal(plain.proposedCommand, '');
});

test('parsePanelAiAuditReply parses structured audit findings, commands, and clamps score', () => {
  const raw = JSON.stringify({
    score: 142,
    riskLevel: 'low',
    executiveSummary: 'Multi-GPU and rollback posture healthy.',
    findings: [
      {
        severity: 'medium',
        title: 'GameBar DVR still enabled',
        detail: 'AppCaptureEnabled=1 may add frame pacing overhead.',
        recommendation: 'Apply FPS preset or disable GameDVR.',
        command: 'Get-ItemProperty HKCU:\\Software\\Microsoft\\GameBar',
      },
    ],
    recommendedCommands: [
      { label: 'Inspect GPU Power', command: 'nvidia-smi -q -d POWER', riskHint: 'read-only' },
    ],
  });
  const parsed = parsePanelAiAuditReply(raw);
  assert.equal(parsed.score, 100);
  assert.equal(parsed.riskLevel, 'low');
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.findings[0].severity, 'medium');
  assert.equal(parsed.recommendedCommands.length, 1);
  assert.equal(parsed.recommendedCommands[0].riskHint, 'read-only');
});

