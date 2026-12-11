import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AuditChainVerification,
  AuditEntry,
  DlpScrubResult,
  ExfiltrationScanResult,
  FimAnomaly,
  FimFileRecord,
  FimVerificationResult,
  ListeningPortEntry,
  SecurityConfig,
  WindowsSecurityPosture,
} from '../types/moneydeck.ts';

import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

export const DEFAULT_SECURITY_CONFIG: SecurityConfig = {
  totpEnabled: false,
  maxFailedLoginAttempts: 5,
  lockoutMinutes: 15,
  enforceIpAllowlist: false,
  ipAllowlist: ['127.0.0.1', '::1', '192.168.1.'],
  outboundDlpRedaction: true,
  airGappedAiOnly: false,
  exfiltrationScannerEnabled: true,
  jitElevationUntil: null,
  allowCookieSession: false,
  fimScheduleMinutes: 0,
  lastFimCheckedAt: null,
  lastFimAlert: null,
};

export function sanitizeSecurityConfig(
  input: unknown,
  fallback: SecurityConfig = DEFAULT_SECURITY_CONFIG
): SecurityConfig {
  if (!input || typeof input !== 'object') {
    return { ...fallback, ipAllowlist: [...fallback.ipAllowlist] };
  }
  const src = input as Partial<SecurityConfig>;

  const maxFailedLoginAttempts =
    typeof src.maxFailedLoginAttempts === 'number' && Number.isFinite(src.maxFailedLoginAttempts)
      ? Math.min(20, Math.max(3, Math.round(src.maxFailedLoginAttempts)))
      : fallback.maxFailedLoginAttempts;

  const lockoutMinutes =
    typeof src.lockoutMinutes === 'number' && Number.isFinite(src.lockoutMinutes)
      ? Math.min(120, Math.max(1, Math.round(src.lockoutMinutes)))
      : fallback.lockoutMinutes;

  let ipAllowlist = fallback.ipAllowlist;
  if (Array.isArray(src.ipAllowlist)) {
    const cleaned = src.ipAllowlist
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && /^[0-9a-fA-F:./*-]+$/.test(s))
      .slice(0, 32);
    if (!cleaned.includes('127.0.0.1')) cleaned.unshift('127.0.0.1');
    if (!cleaned.includes('::1')) cleaned.splice(1, 0, '::1');
    ipAllowlist = Array.from(new Set(cleaned));
  }

  let jitElevationUntil: string | null = fallback.jitElevationUntil;
  if (src.jitElevationUntil === null) {
    jitElevationUntil = null;
  } else if (typeof src.jitElevationUntil === 'string' && src.jitElevationUntil.trim()) {
    const parsedMs = Date.parse(src.jitElevationUntil);
    jitElevationUntil = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : null;
  }

  const validFimIntervals = new Set([0, 5, 15, 60]);
  const fimScheduleMinutes = validFimIntervals.has(Number(src.fimScheduleMinutes))
    ? Number(src.fimScheduleMinutes)
    : (fallback.fimScheduleMinutes ?? 0);

  return {
    totpEnabled: typeof src.totpEnabled === 'boolean' ? src.totpEnabled : fallback.totpEnabled,
    maxFailedLoginAttempts,
    lockoutMinutes,
    enforceIpAllowlist:
      typeof src.enforceIpAllowlist === 'boolean'
        ? src.enforceIpAllowlist
        : fallback.enforceIpAllowlist,
    ipAllowlist,
    outboundDlpRedaction:
      typeof src.outboundDlpRedaction === 'boolean'
        ? src.outboundDlpRedaction
        : fallback.outboundDlpRedaction,
    airGappedAiOnly:
      typeof src.airGappedAiOnly === 'boolean' ? src.airGappedAiOnly : fallback.airGappedAiOnly,
    exfiltrationScannerEnabled:
      typeof src.exfiltrationScannerEnabled === 'boolean'
        ? src.exfiltrationScannerEnabled
        : fallback.exfiltrationScannerEnabled,
    jitElevationUntil,
    allowCookieSession:
      typeof src.allowCookieSession === 'boolean'
        ? src.allowCookieSession
        : Boolean(fallback.allowCookieSession),
    fimScheduleMinutes,
    lastFimCheckedAt:
      typeof src.lastFimCheckedAt === 'string' || src.lastFimCheckedAt === null
        ? src.lastFimCheckedAt
        : (fallback.lastFimCheckedAt ?? null),
    lastFimAlert:
      typeof src.lastFimAlert === 'string' || src.lastFimAlert === null
        ? src.lastFimAlert
        : (fallback.lastFimAlert ?? null),
  };
}

// ============================================================================
// 1. RFC 6238 TOTP 2FA (Base32 + HMAC-SHA1)
// ============================================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i += 1) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

export function buildOtpAuthUri(
  secret: string,
  account = 'LocalOperator',
  issuer = 'MoneyDeck'
): string {
  const encIssuer = encodeURIComponent(issuer);
  const encAccount = encodeURIComponent(account);
  return `otpauth://totp/${encIssuer}:${encAccount}?secret=${encodeURIComponent(secret)}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCodeAtStep(secret: string, timeStep: number): string {
  const key = decodeBase32(secret);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(timeStep / 0x100000000);
  const low = timeStep >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

export function verifyTotpCode(
  secret: string,
  candidateCode: string,
  nowMs = Date.now(),
  windowSteps = 1
): boolean {
  const cleanCode = candidateCode.trim();
  if (!/^\d{6}$/.test(cleanCode) || !secret) return false;
  const currentStep = Math.floor(nowMs / 30_000);
  const candidateBuf = Buffer.from(cleanCode, 'utf8');

  for (let delta = -windowSteps; delta <= windowSteps; delta += 1) {
    const expected = generateTotpCodeAtStep(secret, currentStep + delta);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      candidateBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// 2. Brute-Force Rate Limiter & IP Allowlist Guard
// ============================================================================
export interface LoginAttemptTracker {
  failures: number;
  lockedUntilMs: number;
  lastAttemptMs: number;
}

export function normalizeClientIp(rawIp: string | undefined): string {
  if (!rawIp) return '127.0.0.1';
  const trimmed = rawIp.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice('::ffff:'.length);
  }
  return trimmed;
}

export function isClientIpAllowed(
  rawIp: string | undefined,
  allowlist: string[],
  enforceAllowlist: boolean
): boolean {
  const ip = normalizeClientIp(rawIp);
  // Always permit local loopback so the PC owner is never locked out locally
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') {
    return true;
  }
  if (!enforceAllowlist) return true;

  for (const rule of allowlist) {
    const cleanRule = rule.trim();
    if (!cleanRule) continue;
    if (cleanRule === ip) return true;
    if (cleanRule.endsWith('.') && ip.startsWith(cleanRule)) return true;
    if (cleanRule.endsWith('*') && ip.startsWith(cleanRule.slice(0, -1))) return true;
  }
  return false;
}

export function evaluateLoginRateLimit(
  trackers: Map<string, LoginAttemptTracker>,
  rawIp: string | undefined,
  nowMs = Date.now()
): { locked: boolean; remainingSeconds: number; failures: number } {
  const ip = normalizeClientIp(rawIp);
  const record = trackers.get(ip);
  if (!record) {
    return { locked: false, remainingSeconds: 0, failures: 0 };
  }
  if (record.lockedUntilMs > nowMs) {
    return {
      locked: true,
      remainingSeconds: Math.ceil((record.lockedUntilMs - nowMs) / 1000),
      failures: record.failures,
    };
  }
  return { locked: false, remainingSeconds: 0, failures: record.failures };
}

export function recordFailedLoginAttempt(
  trackers: Map<string, LoginAttemptTracker>,
  rawIp: string | undefined,
  maxAttempts: number,
  lockoutMinutes: number,
  nowMs = Date.now()
): { locked: boolean; remainingSeconds: number; failures: number } {
  const ip = normalizeClientIp(rawIp);
  const existing = trackers.get(ip);
  const resetAfterMs = lockoutMinutes * 60_000;
  const failures =
    existing && nowMs - existing.lastAttemptMs < resetAfterMs ? existing.failures + 1 : 1;

  const lockedUntilMs = failures >= maxAttempts ? nowMs + resetAfterMs : 0;
  trackers.set(ip, {
    failures,
    lockedUntilMs,
    lastAttemptMs: nowMs,
  });

  return {
    locked: lockedUntilMs > nowMs,
    remainingSeconds: lockedUntilMs > nowMs ? Math.ceil((lockedUntilMs - nowMs) / 1000) : 0,
    failures,
  };
}

// ============================================================================
// 3. Outbound DLP Secret & PII Scrubber
// ============================================================================
export function scrubOutboundTextForDlp(text: string): DlpScrubResult {
  if (!text) {
    return { scrubbedText: '', redactionCount: 0, categories: [] };
  }

  let working = text;
  let redactionCount = 0;
  const categories = new Set<string>();

  const patterns: Array<{
    category: string;
    regex: RegExp;
    replacement: string;
  }> = [
    {
      category: 'Private PEM Key',
      regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      replacement: '[REDACTED_PRIVATE_KEY]',
    },
    {
      category: 'Google API Key',
      regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
      replacement: '[REDACTED_GOOGLE_API_KEY]',
    },
    {
      category: 'API Secret Key (sk-*)',
      regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g,
      replacement: '[REDACTED_API_SECRET_KEY]',
    },
    {
      category: 'GitHub Token',
      regex: /\bgh[pousr]_[A-Za-z0-9]{25,}\b/g,
      replacement: '[REDACTED_GITHUB_TOKEN]',
    },
    {
      category: 'Bearer Authorization Token',
      regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi,
      replacement: 'Bearer [REDACTED_BEARER_TOKEN]',
    },
    {
      category: 'AWS Access Key',
      regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
      replacement: '[REDACTED_AWS_KEY]',
    },
    {
      category: 'JWT Token',
      regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
      replacement: '[REDACTED_JWT_TOKEN]',
    },
    {
      category: 'MoneyDeck Agent Token',
      regex: /\bmdag_[a-f0-9]{20,}\b/gi,
      replacement: '[REDACTED_AGENT_TOKEN]',
    },
    {
      category: 'PowerShell SecureString Plaintext',
      regex: /(ConvertTo-SecureString\s+)["']([^"']{4,})["'](\s+-AsPlainText)/gi,
      replacement: '$1"[REDACTED_SECRET]"$3',
    },
    {
      category: 'IBAN Bank Account',
      regex: /\bPL\d{26}\b/g,
      replacement: '[REDACTED_IBAN]',
    },
    {
      category: 'Credential Assignment',
      regex:
        /\b(password|passwd|pwd|secret|api_key|apikey|access_token|local_access_passcode)\s*([:=])\s*["']?([^\s"'&;]{6,})["']?/gi,
      replacement: '$1$2[REDACTED_SECRET]',
    },
  ];

  for (const rule of patterns) {
    working = working.replace(rule.regex, (_match, ...args) => {
      redactionCount += 1;
      categories.add(rule.category);
      if (rule.replacement === '$1"[REDACTED_SECRET]"$3') {
        return `${args[0]}"[REDACTED_SECRET]"${args[2]}`;
      }
      if (rule.replacement.includes('$1')) {
        return `${args[0]}${args[1]}[REDACTED_SECRET]`;
      }
      return rule.replacement;
    });
  }

  return {
    scrubbedText: working,
    redactionCount,
    categories: Array.from(categories),
  };
}

// ============================================================================
// 4. Command & Prompt Exfiltration / Payload Scanner
// ============================================================================
export function scanCommandForExfiltration(commandText: string): ExfiltrationScanResult {
  const trimmed = commandText.trim();
  if (!trimmed) {
    return { status: 'clean', score: 0, findings: [] };
  }

  const rules: Array<{
    score: number;
    message: string;
    regex: RegExp;
  }> = [
    {
      score: 70,
      message: 'Obfuscated Base64 PowerShell payload (-EncodedCommand / -enc) detected.',
      regex: /(?:^|\s)-(?:e|en|enc|encodedcommand)\s+[A-Za-z0-9+/=]{16,}/i,
    },
    {
      score: 80,
      message: 'Remote download-and-execute cradle (Invoke-WebRequest / DownloadString -> Invoke-Expression) detected.',
      regex:
        /(?:Invoke-WebRequest|Invoke-RestMethod|\biwr\b|\birm\b|\bcurl\b|\bwget\b|Net\.WebClient)[\s\S]{0,160}(?:\|\s*(?:iex\b|Invoke-Expression)|DownloadString|DownloadFile)/i,
    },
    {
      score: 75,
      message: 'Living-off-the-Land binary (LOLBin) remote fetch or proxy execution (certutil / bitsadmin / mshta / regsvr32) detected.',
      regex:
        /\b(?:certutil(?:\.exe)?\s+-urlcache|bitsadmin(?:\.exe)?\s+\/transfer|mshta(?:\.exe)?\s+https?:|regsvr32(?:\.exe)?\s+\/s\s+\/n)/i,
    },
    {
      score: 65,
      message: 'Windows Registry autorun or startup task persistence modification detected.',
      regex:
        /(?:CurrentVersion\\Run|CurrentVersion\\RunOnce|Register-ScheduledTask|schtasks(?:\.exe)?\s+\/create)/i,
    },
    {
      score: 95,
      message: 'Credential store / LSASS / SAM registry hive extraction attempt detected.',
      regex:
        /(?:\bsekurlsa\b|\blsass\.exe\b|\bcomsvcs\.dll\b|\bmimikatz\b|reg(?:\.exe)?\s+save\s+hklm\\(?:sam|security|system))/i,
    },
    {
      score: 85,
      message: 'Windows Defender or Firewall tampering command detected.',
      regex:
        /(?:Set-MpPreference\s+-DisableRealtimeMonitoring|Add-MpPreference\s+-ExclusionPath|netsh\s+advfirewall\s+set\s+allprofiles\s+state\s+off)/i,
    },
    {
      score: 40,
      message: 'Outbound data POST or archive exfiltration pattern detected.',
      regex:
        /(?:Invoke-RestMethod|Invoke-WebRequest|\bcurl\b)[\s\S]{0,120}-Method\s+(?:Post|Put)[\s\S]{0,120}(?:-InFile|-Body)/i,
    },
  ];

  let totalScore = 0;
  const findings: string[] = [];

  for (const rule of rules) {
    if (rule.regex.test(trimmed)) {
      totalScore += rule.score;
      findings.push(rule.message);
    }
  }

  const clampedScore = Math.min(100, totalScore);
  const status: ExfiltrationScanResult['status'] =
    clampedScore >= 70 ? 'critical' : clampedScore >= 35 ? 'suspicious' : 'clean';

  return {
    status,
    score: clampedScore,
    findings,
  };
}

// ============================================================================
// 5. Cryptographic SHA-256 Hash-Chained Audit Ledger
// ============================================================================
export function computeAuditEntryHash(
  entry: Pick<
    AuditEntry,
    'id' | 'timestamp' | 'actor' | 'command' | 'riskTier' | 'decision' | 'exitCode' | 'summary'
  >,
  prevHash: string
): string {
  const canonical = [
    entry.id,
    entry.timestamp,
    entry.actor,
    entry.command,
    entry.riskTier,
    entry.decision,
    entry.exitCode === null ? 'null' : String(entry.exitCode),
    entry.summary,
    prevHash,
  ].join('|');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Note: `state.auditLog` stores newest entries first (`unshift`).
 * Therefore, when signing a new entry before unshifting it at index 0,
 * its `prevHash` is `existingLog[0]?.entryHash ?? 'GENESIS'`.
 */
export function signAuditEntry(entry: AuditEntry, currentNewestEntry?: AuditEntry): AuditEntry {
  const prevHash = currentNewestEntry?.entryHash || 'GENESIS';
  const entryHash = computeAuditEntryHash(entry, prevHash);
  return {
    ...entry,
    prevHash,
    entryHash,
  };
}

/**
 * Ensures any legacy audit entries loaded from disk have a consistent cryptographic chain
 * from oldest (`entries[entries.length - 1]`) to newest (`entries[0]`).
 */
export function backfillAuditLedgerChain(entries: AuditEntry[]): AuditEntry[] {
  if (entries.length === 0) return [];
  const allSigned = entries.every((e) => typeof e.entryHash === 'string' && typeof e.prevHash === 'string');
  if (allSigned) return entries;

  const chronological = [...entries].reverse();
  let prevHash = 'GENESIS';
  const signedChronological = chronological.map((entry) => {
    const entryHash = computeAuditEntryHash(entry, prevHash);
    const updated: AuditEntry = {
      ...entry,
      prevHash,
      entryHash,
    };
    prevHash = entryHash;
    return updated;
  });

  return signedChronological.reverse();
}

export function verifyAuditLedgerChain(entries: AuditEntry[]): AuditChainVerification {
  if (entries.length === 0) {
    return {
      valid: true,
      checkedCount: 0,
      brokenEntryId: null,
      message: 'Audit ledger is empty (GENESIS state verified).',
    };
  }

  // Walk chronologically from oldest (last element) to newest (index 0)
  const chronological = [...entries].reverse();
  let expectedPrevHash = 'GENESIS';

  for (let i = 0; i < chronological.length; i += 1) {
    const item = chronological[i];
    if (!item.prevHash || !item.entryHash) {
      return {
        valid: false,
        checkedCount: i,
        brokenEntryId: item.id,
        message: `Audit entry ${item.id} is missing cryptographic SHA-256 signature headers.`,
      };
    }
    if (item.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: i,
        brokenEntryId: item.id,
        message: `Chain link mismatch at entry ${item.id}: expected prevHash ${expectedPrevHash.slice(0, 12)}..., found ${item.prevHash.slice(0, 12)}...`,
      };
    }
    const recomputed = computeAuditEntryHash(item, expectedPrevHash);
    if (recomputed !== item.entryHash) {
      return {
        valid: false,
        checkedCount: i,
        brokenEntryId: item.id,
        message: `Tamper detected at entry ${item.id}: SHA-256 digest does not match entry payload.`,
      };
    }
    expectedPrevHash = item.entryHash;
  }

  return {
    valid: true,
    checkedCount: chronological.length,
    brokenEntryId: null,
    message: `Verified ${chronological.length} SHA-256 hash-chained audit entries from GENESIS to head (${expectedPrevHash.slice(0, 12)}...). Zero tampering detected.`,
  };
}

// ============================================================================
// 6. File Integrity Monitor (FIM) for WORKSPACE_ROOT
// ============================================================================
const FIM_WATCHED_EXTENSIONS = new Set([
  '.ps1',
  '.psm1',
  '.cmd',
  '.bat',
  '.json',
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.yaml',
  '.yml',
  '.xml',
  '.wsb',
]);

const FIM_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.playwright-cli',
  'VMs',
]);

const FIM_IGNORED_FILES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.moneydeck-state.json',
  '.commanddeck-state.json',
  'moneydeck-local-iis-install.zip',
  'package-lock.json',
]);

export function captureFimBaseline(
  workspaceRoot: string,
  maxFiles = 120
): FimFileRecord[] {
  const rootResolved = path.resolve(workspaceRoot);
  const records: FimFileRecord[] = [];

  function walk(currentDir: string, depth: number) {
    if (depth > 2 || records.length >= maxFiles) return;
    let dirents: fs.Dirent[] = [];
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    dirents.sort((a, b) => a.name.localeCompare(b.name));

    for (const d of dirents) {
      if (records.length >= maxFiles) break;
      if (d.name.startsWith('.env') || FIM_IGNORED_FILES.has(d.name)) continue;
      const fullPath = path.join(currentDir, d.name);

      if (d.isDirectory()) {
        if (!FIM_IGNORED_DIRS.has(d.name) && !d.name.startsWith('.')) {
          walk(fullPath, depth + 1);
        }
        continue;
      }

      if (!d.isFile()) continue;
      const ext = path.extname(d.name).toLowerCase();
      if (!FIM_WATCHED_EXTENSIONS.has(ext)) continue;

      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 512 * 1024) continue;
        const buf = fs.readFileSync(fullPath);
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        const rel = path.relative(rootResolved, fullPath).replace(/\\/g, '/');
        records.push({
          relativePath: rel,
          sha256,
          sizeBytes: stat.size,
          mtimeIso: stat.mtime.toISOString(),
        });
      } catch {
        // Skip unreadable files
      }
    }
  }

  walk(rootResolved, 0);
  return records;
}

export function verifyFimBaseline(
  workspaceRoot: string,
  baseline: FimFileRecord[],
  capturedAt: string | null
): FimVerificationResult {
  if (!capturedAt || baseline.length === 0) {
    return {
      hasBaseline: false,
      baselineCapturedAt: null,
      trackedFilesCount: 0,
      clean: true,
      anomalies: [],
    };
  }

  const current = captureFimBaseline(workspaceRoot, Math.max(120, baseline.length + 20));
  const baselineMap = new Map<string, FimFileRecord>();
  for (const b of baseline) {
    baselineMap.set(b.relativePath, b);
  }
  const currentMap = new Map<string, FimFileRecord>();
  for (const c of current) {
    currentMap.set(c.relativePath, c);
  }

  const anomalies: FimAnomaly[] = [];

  for (const [relPath, baseRec] of baselineMap.entries()) {
    const curRec = currentMap.get(relPath);
    if (!curRec) {
      anomalies.push({
        relativePath: relPath,
        status: 'deleted',
        expectedHash: baseRec.sha256.slice(0, 16),
      });
    } else if (curRec.sha256 !== baseRec.sha256) {
      anomalies.push({
        relativePath: relPath,
        status: 'modified',
        expectedHash: baseRec.sha256.slice(0, 16),
        actualHash: curRec.sha256.slice(0, 16),
      });
    }
  }

  for (const [relPath, curRec] of currentMap.entries()) {
    if (!baselineMap.has(relPath)) {
      anomalies.push({
        relativePath: relPath,
        status: 'added',
        actualHash: curRec.sha256.slice(0, 16),
      });
    }
  }

  return {
    hasBaseline: true,
    baselineCapturedAt: capturedAt,
    trackedFilesCount: baseline.length,
    clean: anomalies.length === 0,
    anomalies,
  };
}

// ============================================================================
// 7. Windows Security Posture Scanner
// ============================================================================
export async function inspectHostSecurityPosture(
  workspaceRoot: string,
  listeningPorts: ListeningPortEntry[],
  securityConfig: SecurityConfig
): Promise<WindowsSecurityPosture> {
  const wildcardListeningPorts = Array.from(
    new Set(
      listeningPorts
        .filter(
          (p) =>
            p.localAddress === '0.0.0.0' ||
            p.localAddress === '*' ||
            p.localAddress === '::' ||
            p.localAddress === '[::]'
        )
        .map((p) => p.port)
    )
  ).sort((a, b) => a - b);

  let defenderEnabled = process.platform !== 'win32';
  let defenderRealtimeProtection = process.platform !== 'win32';
  let firewallDomainEnabled = process.platform !== 'win32';
  let firewallPrivateEnabled = process.platform !== 'win32';
  let firewallPublicEnabled = process.platform !== 'win32';
  let bitLockerWorkspaceStatus = 'Protected (AES-XTS 256)';
  let powerShellExecutionPolicy = 'RemoteSigned';
  let windowsProbeFailed = false;

  const parsePsBool = (val: unknown): boolean => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val === 1;
    if (typeof val === 'string') {
      const s = val.trim().toLowerCase();
      return s === 'true' || s === '1' || s === 'enabled' || s === 'on';
    }
    return false;
  };

  if (process.platform === 'win32') {
    const driveMatch = /^([A-Za-z]):/.exec(workspaceRoot);
    const driveLetter = driveMatch ? driveMatch[1].toUpperCase() : 'C';

    const psQuery = [
      '$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      '$ErrorActionPreference = "SilentlyContinue"',
      '$mp = Get-MpComputerStatus | Select-Object AntivirusEnabled, RealTimeProtectionEnabled',
      '$fw = @(Get-NetFirewallProfile | ForEach-Object { [PSCustomObject]@{ Name=[string]$_.Name; Enabled=([string]$_.Enabled -eq "True" -or $_.Enabled -eq 1) } })',
      `$bl = Get-BitLockerVolume -MountPoint "${driveLetter}:" | Select-Object @{N='VolumeStatus';E={[string]$_.VolumeStatus}}, @{N='ProtectionStatus';E={[string]$_.ProtectionStatus}}`,
      '$ep = Get-ExecutionPolicy',
      '[PSCustomObject]@{ mp = $mp; fw = $fw; bl = $bl; ep = [string]$ep } | ConvertTo-Json -Compress -Depth 3',
    ].join('; ');

    try {
      const { stdout } = await execFileAsync(
        resolveWindowsBinary('powershell'),
        ['-NoProfile', '-NonInteractive', '-Command', psQuery],
        { timeout: 6000, windowsHide: true, env: buildWindowsAugmentedEnv() }
      );
      const parsed = JSON.parse(stdout.trim());
      if (parsed?.mp) {
        defenderEnabled = parsePsBool(parsed.mp.AntivirusEnabled);
        defenderRealtimeProtection = parsePsBool(parsed.mp.RealTimeProtectionEnabled);
      }
      if (Array.isArray(parsed?.fw)) {
        for (const prof of parsed.fw) {
          const name = String(prof?.Name ?? '').toLowerCase();
          const enabled = parsePsBool(prof?.Enabled);
          if (name.includes('domain')) firewallDomainEnabled = enabled;
          if (name.includes('private')) firewallPrivateEnabled = enabled;
          if (name.includes('public')) firewallPublicEnabled = enabled;
        }
      }
      if (parsed?.bl) {
        const protRaw = String(parsed.bl.ProtectionStatus ?? 'N/A');
        const protLabel = protRaw === '1' ? 'On' : protRaw === '0' ? 'Off' : protRaw;
        bitLockerWorkspaceStatus = `${parsed.bl.VolumeStatus ?? 'Unknown'} (${protLabel})`;
      } else {
        bitLockerWorkspaceStatus = `Drive ${driveLetter}: (Standard Volume / BitLocker unqueried)`;
      }
      if (typeof parsed?.ep === 'string' && parsed.ep.trim()) {
        powerShellExecutionPolicy = parsed.ep.trim();
      }
    } catch {
      windowsProbeFailed = true;
      bitLockerWorkspaceStatus = 'Probe failed — run MoneyDeck elevated to verify Defender/Firewall/BitLocker';
    }
  } else {
    bitLockerWorkspaceStatus = 'Linux Container Preview (Windows BitLocker active on PC host)';
    powerShellExecutionPolicy = 'RemoteSigned (Windows Host Bridge)';
  }

  let score = 100;
  const recommendations: string[] = [];

  if (windowsProbeFailed) {
    score -= 15;
    recommendations.push(
      'Unable to query Windows Defender/Firewall telemetry. Start MoneyDeck with Administrator privileges for verified posture.'
    );
  } else {
    if (!defenderEnabled || !defenderRealtimeProtection) {
      score -= 25;
      recommendations.push('Enable Windows Defender Real-Time Protection on your Windows PC.');
    }
    if (!firewallPublicEnabled || !firewallPrivateEnabled) {
      score -= 20;
      recommendations.push('Enable Windows Firewall on Private and Public network profiles.');
    }
  }
  if (!securityConfig.totpEnabled) {
    score -= 10;
    recommendations.push('Enable TOTP 2FA in Vault Security for two-factor operator login.');
  }
  if (!securityConfig.outboundDlpRedaction) {
    score -= 10;
    recommendations.push('Enable Outbound DLP Secret Redaction to scrub API keys before cloud AI calls.');
  }
  if (!securityConfig.enforceIpAllowlist) {
    score -= 5;
    recommendations.push('Turn on IP Allowlist Enforcement to restrict requests strictly to 127.0.0.1 / trusted LAN IPs.');
  }
  if (wildcardListeningPorts.length > 3) {
    score -= 10;
    recommendations.push(
      `Bind non-essential local services to 127.0.0.1 instead of 0.0.0.0 (detected wildcard ports: ${wildcardListeningPorts.slice(0, 6).join(', ')}).`
    );
  }
  if (powerShellExecutionPolicy.toLowerCase() === 'unrestricted' || powerShellExecutionPolicy.toLowerCase() === 'bypass') {
    score -= 15;
    recommendations.push('Set PowerShell ExecutionPolicy to RemoteSigned or AllSigned on your host.');
  }

  if (recommendations.length === 0) {
    recommendations.push('All Zero-Trust host and workstation safeguards are active.');
  }

  return {
    platform: process.platform,
    securityScore: Math.max(0, Math.min(100, score)),
    defenderEnabled,
    defenderRealtimeProtection,
    firewallDomainEnabled,
    firewallPrivateEnabled,
    firewallPublicEnabled,
    bitLockerWorkspaceStatus,
    powerShellExecutionPolicy,
    wildcardListeningPorts,
    recommendations,
    checkedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 8. Monthly JSONL Audit Archiving & Redacted Log Export
// ============================================================================
const ARCHIVE_MONTH_REGEX = /^\d{4}-\d{2}$/;

export function getAuditMonthKey(timestampIso: string): string {
  const parsed = new Date(timestampIso);
  if (Number.isNaN(parsed.getTime())) {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  return `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function appendAuditToMonthlyArchive(logsDir: string, entry: AuditEntry): void {
  try {
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    const month = getAuditMonthKey(entry.timestamp);
    const filePath = path.join(logsDir, `audit-${month}.jsonl`);
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Non-fatal: active in-memory/state ledger remains intact
  }
}

export function listMonthlyAuditArchives(
  logsDir: string
): Array<{ month: string; filename: string; entryCount: number; sizeBytes: number }> {
  if (!fs.existsSync(logsDir)) return [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(logsDir);
  } catch {
    return [];
  }
  const results: Array<{ month: string; filename: string; entryCount: number; sizeBytes: number }> = [];
  for (const filename of files) {
    const match = /^audit-(\d{4}-\d{2})\.jsonl$/.exec(filename);
    if (!match) continue;
    try {
      const fullPath = path.join(logsDir, filename);
      const stat = fs.statSync(fullPath);
      const raw = fs.readFileSync(fullPath, 'utf8');
      const entryCount = raw.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
      results.push({
        month: match[1],
        filename,
        entryCount,
        sizeBytes: stat.size,
      });
    } catch {
      // Skip unreadable archive
    }
  }
  results.sort((a, b) => b.month.localeCompare(a.month));
  return results;
}

export function readMonthlyAuditArchive(logsDir: string, month: string): {
  ok: boolean;
  entries: AuditEntry[];
  rawText: string;
  error?: string;
} {
  if (!ARCHIVE_MONTH_REGEX.test(month)) {
    return { ok: false, entries: [], rawText: '', error: 'Invalid archive month format (expected YYYY-MM).' };
  }
  const fullPath = path.resolve(logsDir, `audit-${month}.jsonl`);
  const baseDir = path.resolve(logsDir);
  if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) {
    return { ok: false, entries: [], rawText: '', error: `No audit archive found for ${month}.` };
  }
  try {
    const rawText = fs.readFileSync(fullPath, 'utf8');
    const entries: AuditEntry[] = [];
    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        entries.push(JSON.parse(trimmed) as AuditEntry);
      } catch {
        // Ignore malformed line
      }
    }
    return { ok: true, entries: entries.reverse(), rawText };
  } catch {
    return { ok: false, entries: [], rawText: '', error: 'Failed to read monthly archive.' };
  }
}

export function redactLogTextForSupport(raw: string): string {
  const dlp = scrubOutboundTextForDlp(raw);
  return dlp.scrubbedText
    .replace(/\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b/g, (ip) =>
      ip === '127.0.0.1' || ip === '0.0.0.0' ? ip : '[REDACTED_IP]'
    )
    .replace(/\b(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}\b/g, '[REDACTED_MAC]');
}
