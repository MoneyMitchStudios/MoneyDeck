import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildModelfileText,
  isSafeOllamaModelName,
  normalizeLoopbackBaseUrl,
  parseOllamaPsPayload,
  parseOllamaTagsPayload,
} from './localAiManager.ts';

test('isSafeOllamaModelName validates model tags and blocks shell metacharacters', () => {
  assert.equal(isSafeOllamaModelName('qwen2.5-coder:14b'), true);
  assert.equal(isSafeOllamaModelName('hf.co/user/model-gguf:Q4_K_M'), true);
  assert.equal(isSafeOllamaModelName('llama3; rm -rf /'), false);
  assert.equal(isSafeOllamaModelName('--flag'), false);
});

test('normalizeLoopbackBaseUrl allows localhost/127.0.0.1 and rejects remote SSRF URLs', () => {
  assert.equal(
    normalizeLoopbackBaseUrl('http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434'),
    'http://127.0.0.1:11434'
  );
  assert.equal(
    normalizeLoopbackBaseUrl('http://169.254.169.254/latest', 'http://127.0.0.1:11434'),
    'http://127.0.0.1:11434'
  );
});

test('buildModelfileText clamps parameters and escapes triple quotes', () => {
  const mf = buildModelfileText({
    baseModel: 'qwen2.5-coder:14b',
    systemPrompt: 'Use """safe""" PowerShell 7.',
    numCtx: 999999,
    temperature: 0.4,
    numGpu: 40,
  });
  assert.ok(mf.includes('FROM qwen2.5-coder:14b'));
  assert.ok(mf.includes('PARAMETER num_ctx 131072'));
  assert.ok(mf.includes('PARAMETER temperature 0.40'));
  assert.ok(mf.includes('PARAMETER num_gpu 40'));
  assert.ok(mf.includes("SYSTEM \"\"\"Use '''safe''' PowerShell 7.\"\"\""));
});

test('parseOllamaTagsPayload and parseOllamaPsPayload extract VRAM split accurately', () => {
  const tags = parseOllamaTagsPayload({
    models: [
      {
        name: 'qwen2.5-coder:14b',
        size: 8_900_000_000,
        details: { parameter_size: '14.8B', quantization_level: 'Q4_K_M', family: 'qwen2' },
      },
    ],
  });
  assert.equal(tags.length, 1);
  assert.equal(tags[0].quantization, 'Q4_K_M');

  const ps = parseOllamaPsPayload({
    models: [
      {
        name: 'qwen2.5-coder:14b',
        size: 10_000,
        size_vram: 7_500,
      },
    ],
  });
  assert.equal(ps.length, 1);
  assert.equal(ps[0].processorSummary, '75% GPU / 25% CPU');
});
