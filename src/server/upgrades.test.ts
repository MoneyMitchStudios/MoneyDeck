import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  validateCronExpression,
  matchesCronExpression,
  isJobDue,
  appendJobRunHistory,
} from './jobScheduler';
import {
  appendAuditToMonthlyArchive,
  listMonthlyAuditArchives,
  readMonthlyAuditArchive,
  redactLogTextForSupport,
  signAuditEntry,
} from './securityEngine';
import {
  normalizeMacAddress,
  buildWakeOnLanMagicPacket,
} from './networkScanner';
import { parseWslConfigText, buildWslConfigText } from './vmManager';
import {
  createWorkspaceFile,
  renameWorkspaceEntry,
  deleteWorkspaceEntry,
  searchWorkspaceFiles,
} from './workspaceFs';
import {
  buildStartLocalAiServerScript,
  buildWindowsLmStudioInstallerScript,
  buildWindowsOllamaInstallerScript,
  classifyVramFit,
  CURATED_LOCAL_AI_CATALOG,
  estimateModelVramGb,
  validateHfGgufTarget,
} from './localAiManager';
import {
  buildAutonomousToolSequence,
  chunkTextForRag,
} from './agentOps';
import {
  RollingRingBuffer,
  SingleFlightScheduler,
  lerpNumberArray,
  lerpScalar,
  updateApSignalHistory,
} from '../lib/telemetryMath';
import type { ScheduledJob } from '../types/moneydeck';

test('cron expression validation, matching, and job scheduling', () => {
  assert.equal(validateCronExpression('*/5 * * * *').valid, true);
  assert.equal(validateCronExpression('0 9 * * 1-5').valid, true);
  assert.equal(validateCronExpression('invalid cron').valid, false);
  assert.equal(validateCronExpression('75 * * * *').valid, false);

  const monday9am = new Date(2026, 2, 16, 9, 0, 0); // Monday 09:00 local
  assert.equal(matchesCronExpression('0 9 * * 1-5', monday9am), true);
  assert.equal(matchesCronExpression('*/5 * * * *', monday9am), true);
  assert.equal(matchesCronExpression('15 9 * * 1-5', monday9am), false);

  const job: ScheduledJob = {
    id: 'job-1',
    name: 'Cron Test',
    command: 'Get-Date',
    intervalMinutes: 15,
    cronExpression: '0 9 * * 1-5',
    enabled: true,
    lastRunAt: null,
    nextRunAt: new Date(monday9am.getTime() + 60_000).toISOString(),
    lastExitCode: null,
    lastSummary: null,
    runCount: 0,
    createdAt: monday9am.toISOString(),
  };
  assert.equal(isJobDue(job, monday9am.getTime()), true);
  job.lastRunAt = new Date(monday9am.getTime() - 10_000).toISOString();
  assert.equal(isJobDue(job, monday9am.getTime()), false);

  const history = appendJobRunHistory(job, {
    timestamp: monday9am.toISOString(),
    exitCode: 0,
    durationMs: 42,
    summary: 'OK',
  });
  assert.equal(history.length, 1);
  assert.equal(history[0].exitCode, 0);
});

test('monthly JSONL audit archiving and support log redaction', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-audit-'));
  try {
    const entry1 = signAuditEntry({
      id: 'aud-1',
      timestamp: '2026-04-12T10:15:00.000Z',
      actor: 'Operator',
      command: 'Get-Process',
      riskTier: 'read-only',
      decision: 'executed',
      exitCode: 0,
      durationMs: 25,
      matchedAppName: null,
      summary: 'Listed processes',
    });
    const entry2 = signAuditEntry(
      {
        id: 'aud-2',
        timestamp: '2026-04-12T10:16:00.000Z',
        actor: 'Operator',
        command: 'Get-Service',
        riskTier: 'read-only',
        decision: 'executed',
        exitCode: 0,
        durationMs: 18,
        matchedAppName: null,
        summary: 'Listed services',
      },
      entry1
    );

    appendAuditToMonthlyArchive(tempDir, entry1);
    appendAuditToMonthlyArchive(tempDir, entry2);

    const archives = listMonthlyAuditArchives(tempDir);
    assert.equal(archives.length, 1);
    assert.equal(archives[0].month, '2026-04');
    assert.equal(archives[0].entryCount, 2);

    const loaded = readMonthlyAuditArchive(tempDir, '2026-04');
    assert.equal(loaded.entries.length, 2);
    assert.equal(loaded.entries[0].id, 'aud-2'); // newest first

    const redacted = redactLogTextForSupport(
      'Host 192.168.1.44 MAC aa:bb:cc:dd:ee:ff Authorization: Bearer secret1234567890abcdef'
    );
    assert.ok(!redacted.includes('192.168.1.44'));
    assert.ok(!redacted.includes('aa:bb:cc:dd:ee:ff'));
    assert.ok(!redacted.includes('secret1234567890abcdef'));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Wake-on-LAN MAC normalization and 102-byte magic packet', () => {
  assert.equal(normalizeMacAddress('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
  assert.equal(normalizeMacAddress('not-a-mac'), null);

  const packet = buildWakeOnLanMagicPacket('AA:BB:CC:DD:EE:FF');
  assert.ok(packet);
  assert.equal(packet.length, 102);
  for (let i = 0; i < 6; i++) {
    assert.equal(packet[i], 0xff);
  }
  assert.equal(packet[6], 0xaa);
  assert.equal(packet[11], 0xff);
});

test('WSL2 .wslconfig parser and serializer', () => {
  const raw = '[wsl2]\nmemory=12GB\nprocessors=6\nswap=4GB\nlocalhostForwarding=true\n';
  const parsed = parseWslConfigText(raw, 'C:\\Users\\Test\\.wslconfig');
  assert.equal(parsed.memory, '12GB');
  assert.equal(parsed.processors, 6);
  assert.equal(parsed.swap, '4GB');
  assert.equal(parsed.localhostForwarding, true);

  const serialized = buildWslConfigText({
    memory: '16GB',
    processors: 8,
    swap: '2GB',
    localhostForwarding: false,
  });
  assert.ok(serialized.includes('memory=16GB'));
  assert.ok(serialized.includes('processors=8'));
  assert.ok(serialized.includes('localhostForwarding=false'));
});

test('Workspace CRUD and find-in-files search stay confined', () => {
  const tempWs = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-ws-'));
  try {
    createWorkspaceFile(tempWs, 'notes/todo.md', 'Line 1\nDeploy MoneyDeck IIS\nLine 3');
    const searchRes = searchWorkspaceFiles(tempWs, 'MoneyDeck');
    assert.equal(searchRes.matches.length, 1);
    assert.equal(searchRes.matches[0].lineNumber, 2);
    assert.ok(searchRes.matches[0].relativePath.endsWith('todo.md'));

    renameWorkspaceEntry(tempWs, 'notes/todo.md', 'notes/release.md');
    const afterRename = searchWorkspaceFiles(tempWs, 'MoneyDeck');
    assert.equal(afterRename.matches.length, 1);
    assert.ok(afterRename.matches[0].relativePath.endsWith('release.md'));

    deleteWorkspaceEntry(tempWs, 'notes/release.md');
    const afterDelete = searchWorkspaceFiles(tempWs, 'MoneyDeck');
    assert.equal(afterDelete.matches.length, 0);
  } finally {
    fs.rmSync(tempWs, { recursive: true, force: true });
  }
});

test('Ollama VRAM estimation includes KV-cache overhead', () => {
  const fourGbBytes = 4 * 1024 * 1024 * 1024;
  const vram = estimateModelVramGb(fourGbBytes);
  assert.ok(vram >= 4.7 && vram <= 4.8);
});

test('Local AI 1-Click software installer scripts and curated model catalog', () => {
  const ollamaScript = buildWindowsOllamaInstallerScript('qwen2.5-coder:14b');
  assert.ok(ollamaScript.includes('Ollama.Ollama'));
  assert.ok(ollamaScript.includes('https://ollama.com/download/OllamaSetup.exe'));
  assert.ok(ollamaScript.includes('pull qwen2.5-coder:14b'));

  const lmStudioScript = buildWindowsLmStudioInstallerScript();
  assert.ok(lmStudioScript.includes('ElementLabs.LMStudio'));
  assert.ok(lmStudioScript.includes('server start --port 1234'));

  const startOllama = buildStartLocalAiServerScript('ollama');
  assert.ok(startOllama.includes('127.0.0.1:11434'));

  const startLms = buildStartLocalAiServerScript('lmstudio');
  assert.ok(startLms.includes('server start --port 1234'));

  assert.ok(CURATED_LOCAL_AI_CATALOG.length >= 6);
  assert.ok(CURATED_LOCAL_AI_CATALOG.some((m) => m.ollamaTag === 'qwen2.5-coder:14b'));
});

test('RollingRingBuffer prewarms 45 samples and rolls over cleanly at capacity', () => {
  const ring = new RollingRingBuffer<{ seq: number; ts: number }>(45);
  assert.equal(ring.size(), 0);

  ring.prewarm({ seq: 0, ts: 45_000 }, (seed, indexFromOldest, total) => {
    const secondsAgo = total - 1 - indexFromOldest;
    return {
      seq: seed.seq - secondsAgo,
      ts: seed.ts - secondsAgo * 1000,
    };
  });

  assert.equal(ring.size(), 45);
  const initial = ring.toArray();
  assert.equal(initial[0].seq, -44);
  assert.equal(initial[44].seq, 0);

  // Pushing new items preserves capacity = 45
  ring.push({ seq: 1, ts: 46_000 });
  ring.push({ seq: 2, ts: 47_000 });
  assert.equal(ring.size(), 45);
  const rolled = ring.toArray();
  assert.equal(rolled[0].seq, -42);
  assert.equal(rolled[44].seq, 2);
  assert.equal(ring.latest()?.seq, 2);
});

test('SingleFlightScheduler prevents overlapping tasks and lerp math interpolates cleanly', async () => {
  const scheduler = new SingleFlightScheduler();
  let activeCount = 0;
  let maxConcurrent = 0;
  let executions = 0;

  const slowTask = async () => {
    activeCount++;
    maxConcurrent = Math.max(maxConcurrent, activeCount);
    executions++;
    await new Promise((r) => setTimeout(r, 30));
    activeCount--;
    return 'done';
  };

  const [r1, r2, r3] = await Promise.all([
    scheduler.runIfIdle('fast', slowTask),
    scheduler.runIfIdle('fast', slowTask),
    scheduler.runIfIdle('fast', slowTask),
  ]);

  assert.equal(r1.executed, true);
  assert.equal(r1.result, 'done');
  assert.equal(r2.executed, false);
  assert.equal(r3.executed, false);
  assert.equal(maxConcurrent, 1);
  assert.equal(executions, 1);
  assert.equal(scheduler.getRunCount('fast'), 1);

  // Lerp scalar & array tests
  assert.equal(lerpScalar(10, 20, 0.5), 15);
  assert.equal(lerpScalar(19.99, 20, 0.2, 0.05), 20);
  assert.deepEqual(lerpNumberArray([0, 50], [100, 50], 0.25), [25, 50]);

  // AP signal history bounded ring with instant prewarm
  let history: Record<string, number[]> = {};
  for (let i = 1; i <= 10; i++) {
    history = updateApSignalHistory(
      history,
      [
        {
          ssid: 'MoneyDeck-5G',
          bssid: 'AA:BB:CC:00:11:22',
          signalPct: i * 8,
          rssiDbm: -45,
          channel: 36,
          band: '5 GHz',
          authentication: 'WPA3-Personal',
          encryption: 'CCMP',
          isConnected: true,
        },
      ],
      20,
      15
    );
  }
  assert.equal(history['AA:BB:CC:00:11:22'].length, 20);
  assert.equal(history['AA:BB:CC:00:11:22'][19], 80);
});

test('Deep RAG chunkTextForRag tracks exact startLine, endLine, and language', () => {
  const sampleTs = Array.from({ length: 60 }, (_, idx) => `const line${idx + 1} = "${'x'.repeat(24)}";`).join('\n');
  const chunks = chunkTextForRag('src/server/telemetryDaemon.ts', sampleTs, 600);
  assert.ok(chunks.length >= 3, 'Expected multi-chunk split');
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks[0].language, 'TypeScript');
  assert.ok((chunks[0].endLine ?? 0) > 1);
  for (let i = 1; i < chunks.length; i++) {
    assert.ok((chunks[i].startLine ?? 0) >= (chunks[i - 1].startLine ?? 0));
    assert.ok((chunks[i].endLine ?? 0) >= (chunks[i].startLine ?? 0));
  }
});

test('HuggingFace GGUF VRAM fit classifier and path traversal guard', () => {
  assert.equal(classifyVramFit(10.6, 16), 'fits-vram');
  assert.equal(classifyVramFit(18.0, 16), 'partial-offload');
  assert.equal(classifyVramFit(42.0, 16), 'cpu-only');

  const valid = validateHfGgufTarget('Qwen/Qwen2.5-Coder-14B-Instruct-GGUF', 'qwen2.5-coder-14b-instruct-q4_k_m.gguf');
  assert.equal(valid, null);

  const traversal = validateHfGgufTarget('Qwen/Qwen2.5-Coder-14B-Instruct-GGUF', '../evil.gguf');
  assert.ok(typeof traversal === 'string' && traversal.length > 0);

  const nonGguf = validateHfGgufTarget('Qwen/Qwen2.5-Coder-14B-Instruct-GGUF', 'weights.bin');
  assert.ok(typeof nonGguf === 'string' && nonGguf.length > 0);
});

test('Autonomous Agent buildAutonomousToolSequence produces read-only probes, RAG search, and Zero-Trust mutating approval step', () => {
  const seqReadonly = buildAutonomousToolSequence(
    'Audit local listening ports 3000 and 11434 and inspect top processes'
  );
  assert.equal(seqReadonly.length, 3);
  assert.equal(seqReadonly[0].tool, 'run_readonly_powershell');
  assert.equal(seqReadonly[1].tool, 'search_workspace_rag');
  assert.equal(seqReadonly[2].tool, 'run_readonly_powershell');

  const seqMutating = buildAutonomousToolSequence(
    'Diagnose disk space and clean temp cache files'
  );
  assert.equal(seqMutating.length, 3);
  assert.equal(seqMutating[0].tool, 'run_readonly_powershell');
  assert.equal(seqMutating[1].tool, 'search_workspace_rag');
  assert.equal(seqMutating[2].tool, 'propose_mutating_command');
});


