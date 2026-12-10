import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeSettingsBackup,
  computeNextRunIso,
  isJobDue,
  sanitizeDeckSettings,
  validateBackupRestorePayload,
} from './jobScheduler.ts';
import { DEFAULT_AGENTS, DEFAULT_APPS, DEFAULT_CONNECTIONS, DEFAULT_JOBS, DEFAULT_SCRIPTS, DEFAULT_SETTINGS } from './defaults.ts';

test('sanitizeDeckSettings clamps bounds and rejects unsafe bookmarks', () => {
  const clean = sanitizeDeckSettings({
    autoLockMinutes: 15,
    commandTimeoutSec: 999,
    customDenylist: ['reg delete', 'reg delete', 'diskpart'],
    alerts: { cpuPct: 120, ramPct: 10, gpuTempC: 200, diskPct: 88 },
    ai: { reasoningPreset: 'deep', failoverConnectionIds: ['conn-gemini', 'conn-ollama'], globalSystemInstructions: 'Always verify.' },
    terminal: { fontSizePx: 14, lineWrap: false },
    bookmarks: [
      { id: 'b1', name: 'Src', relativePath: 'src' },
      { id: 'b2', name: 'Escape', relativePath: '../../etc' },
    ],
  });

  assert.equal(clean.autoLockMinutes, 15);
  assert.equal(clean.commandTimeoutSec, 120);
  assert.deepEqual(clean.customDenylist, ['reg delete', 'diskpart']);
  assert.equal(clean.alerts.cpuPct, 99);
  assert.equal(clean.alerts.ramPct, 40);
  assert.equal(clean.alerts.gpuTempC, 105);
  assert.equal(clean.alerts.diskPct, 88);
  assert.equal(clean.ai.reasoningPreset, 'deep');
  assert.equal(clean.terminal.fontSizePx, 14);
  assert.equal(clean.terminal.lineWrap, false);
  assert.equal(clean.bookmarks.length, 1);
  assert.equal(clean.bookmarks[0].relativePath, 'src');
});

test('isJobDue and computeNextRunIso evaluate schedule intervals accurately', () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);
  const nextIso = computeNextRunIso(15, now);
  assert.equal(Date.parse(nextIso) - now, 15 * 60_000);

  const disabledJob = { ...DEFAULT_JOBS[0], enabled: false, nextRunAt: new Date(now - 1000).toISOString() };
  assert.equal(isJobDue(disabledJob, now), false);

  const dueJob = { ...DEFAULT_JOBS[0], enabled: true, nextRunAt: new Date(now - 1000).toISOString() };
  assert.equal(isJobDue(dueJob, now), true);

  const futureJob = { ...DEFAULT_JOBS[0], enabled: true, nextRunAt: new Date(now + 60_000).toISOString() };
  assert.equal(isJobDue(futureJob, now), false);
});

test('buildSafeSettingsBackup excludes credentials and validates on restore', () => {
  const bundle = buildSafeSettingsBackup({
    executionMode: 'approval-required',
    settings: DEFAULT_SETTINGS,
    apps: DEFAULT_APPS,
    agents: DEFAULT_AGENTS,
    scripts: DEFAULT_SCRIPTS,
    jobs: DEFAULT_JOBS,
    connections: DEFAULT_CONNECTIONS.map((c) => ({ ...c, secretConfigured: true })),
  });

  assert.equal('credential' in bundle, false);
  assert.equal('secretConfigured' in bundle.connections[0], false);

  const restored = validateBackupRestorePayload(bundle, DEFAULT_SETTINGS);
  assert.equal(restored.ok, true);

  const legacyBundle = { ...bundle, app: 'CommandDeck' };
  const legacyRestored = validateBackupRestorePayload(legacyBundle, DEFAULT_SETTINGS);
  assert.equal(legacyRestored.ok, true);

  const bad = validateBackupRestorePayload({ app: 'OtherApp', schemaVersion: 2 }, DEFAULT_SETTINGS);
  assert.equal(bad.ok, false);
});
