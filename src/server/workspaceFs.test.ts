import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createWorkspaceDirectory,
  listWorkspaceDirectory,
  readWorkspaceFile,
  resolveConfinedWorkspacePath,
  serializeAuditLogToCsv,
  validateAndResolveWorkspaceProfilePath,
  WorkspaceFsError,
  writeWorkspaceFile,
} from './workspaceFs';

test('resolveConfinedWorkspacePath blocks parent traversal and protected secrets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-ws-'));
  try {
    assert.throws(
      () => resolveConfinedWorkspacePath(tmpDir, '../etc/passwd'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => resolveConfinedWorkspacePath(tmpDir, '.env'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => resolveConfinedWorkspacePath(tmpDir, 'nested/.env.local'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => resolveConfinedWorkspacePath(tmpDir, '.moneydeck-state.json'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => resolveConfinedWorkspacePath(tmpDir, '.commanddeck-state.json'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => resolveConfinedWorkspacePath(tmpDir, 'bad\0path.txt'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 400
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('workspace directory creation, listing, write, and read stay confined and hide secrets', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-ws-'));
  try {
    fs.writeFileSync(path.join(tmpDir, '.env'), 'SECRET=1', 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.moneydeck-state.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.commanddeck-state.json'), '{}', 'utf8');

    createWorkspaceDirectory(tmpDir, 'scripts');
    const saved = writeWorkspaceFile(tmpDir, 'scripts/check.ps1', 'Get-Volume\n');
    assert.equal(saved.relativePath, 'scripts/check.ps1');
    assert.equal(saved.content, 'Get-Volume\n');

    const rootList = listWorkspaceDirectory(tmpDir, '');
    assert.equal(rootList.entries.length, 1);
    assert.equal(rootList.entries[0].name, 'scripts');
    assert.equal(rootList.entries[0].type, 'directory');

    const readBack = readWorkspaceFile(tmpDir, 'scripts/check.ps1');
    assert.equal(readBack.content, 'Get-Volume\n');
    assert.equal(readBack.truncated, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('readWorkspaceFile rejects binary files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-ws-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'bin.dat'), Buffer.from([0x00, 0x01, 0x02, 0x03]));
    assert.throws(
      () => readWorkspaceFile(tmpDir, 'bin.dat'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 415
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('serializeAuditLogToCsv escapes commas, quotes, and newlines properly', () => {
  const csv = serializeAuditLogToCsv([
    {
      id: 'cmd-1',
      timestamp: '2026-12-09T12:00:00.000Z',
      actor: 'Local Operator',
      command: 'Get-Process | Where-Object { $_.Name -eq "node" }',
      riskTier: 'read-only',
      decision: 'executed',
      exitCode: 0,
      durationMs: 42,
      matchedAppName: 'Process Manager',
      summary: 'Completed, OK',
    },
  ]);

  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^id,timestamp,actor,decision/);
  assert.ok(lines[1].includes('""node""'));
  assert.ok(lines[1].includes('"Completed, OK"'));
});

test('validateAndResolveWorkspaceProfilePath creates sub-workspaces and blocks OS system directories', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-ws-prof-'));
  try {
    const sub = validateAndResolveWorkspaceProfilePath(tmpDir, 'projects/android-adb', {
      createIfMissing: true,
    });
    assert.ok(fs.existsSync(sub.resolvedPath));
    assert.equal(sub.displayPath, 'projects/android-adb');

    const winDrive = validateAndResolveWorkspaceProfilePath(tmpDir, 'X:\\MD-Workspace\\Lab2', {
      createIfMissing: true,
    });
    assert.ok(fs.existsSync(winDrive.resolvedPath));

    assert.throws(
      () => validateAndResolveWorkspaceProfilePath(tmpDir, 'C:\\Windows\\System32'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => validateAndResolveWorkspaceProfilePath(tmpDir, '/etc/nginx'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
    assert.throws(
      () => validateAndResolveWorkspaceProfilePath(tmpDir, '../outside'),
      (err: unknown) => err instanceof WorkspaceFsError && err.status === 403
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

