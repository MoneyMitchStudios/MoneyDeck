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
import { estimateModelVramGb } from './localAiManager';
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
