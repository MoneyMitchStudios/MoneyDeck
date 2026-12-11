import crypto from 'node:crypto';
import { createZipBuffer } from './zipBuilder.ts';
import type {
  ManagedServerOs,
  ManagedServerRecord,
  ManagedServerSummary,
  ManagedServerTelemetry,
  ServerAgentTask,
  ServerInstallerBundleInfo,
} from '../types/moneydeck.ts';

const ONLINE_THRESHOLD_MS = 45_000;
const MAX_TASKS_PER_SERVER = 25;
const MAX_OUTPUT_CHARS = 8000;

export function isValidServerId(id: string): boolean {
  return /^srv-[a-z0-9-]{4,36}$/i.test(id.trim());
}

export function normalizeServerOs(raw: unknown): ManagedServerOs {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v === 'windows' || v === 'win32') return 'windows';
  if (v === 'linux') return 'linux';
  if (v === 'macos' || v === 'darwin') return 'macos';
  return 'unknown';
}

export function sanitizeServerInput(raw: {
  name?: unknown;
  host?: unknown;
  os?: unknown;
  role?: unknown;
  tags?: unknown;
}): {
  ok: true;
  name: string;
  host: string;
  os: ManagedServerOs;
  role: string;
  tags: string[];
} | { ok: false; error: string } {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 64) : '';
  const host = typeof raw.host === 'string' ? raw.host.trim().slice(0, 128) : '';
  if (!name || name.length < 2) {
    return { ok: false, error: 'Server name must be at least 2 characters.' };
  }
  if (!host || /[\s\r\n]/.test(host)) {
    return { ok: false, error: 'Valid host or IP address is required (no spaces).' };
  }
  const role =
    typeof raw.role === 'string' && raw.role.trim()
      ? raw.role.trim().slice(0, 48)
      : 'Infrastructure Node';
  const tagsRaw = Array.isArray(raw.tags)
    ? raw.tags
    : typeof raw.tags === 'string'
      ? raw.tags.split(',')
      : [];
  const tags = tagsRaw
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.trim().slice(0, 24))
    .filter(Boolean)
    .slice(0, 8);

  return {
    ok: true,
    name,
    host,
    os: normalizeServerOs(raw.os),
    role,
    tags,
  };
}

export function generateAgentToken(): string {
  return `mdag_${crypto.randomBytes(24).toString('hex')}`;
}

export function maskAgentToken(token: string): string {
  const trimmed = (token || '').trim();
  if (trimmed.length <= 8) return 'mdag_****';
  return `${trimmed.slice(0, 5)}...${trimmed.slice(-4)}`;
}

export function verifyAgentBearerToken(
  expectedToken: string,
  authHeader: string | undefined
): boolean {
  if (!expectedToken || !authHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const presented = match[1].trim();
  if (!presented) return false;

  const expectedBuf = Buffer.from(expectedToken, 'utf8');
  const presentedBuf = Buffer.from(presented, 'utf8');
  if (expectedBuf.length !== presentedBuf.length) {
    // Still run timingSafeEqual against same-length dummy to avoid leaking length trivially
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, presentedBuf);
}

export function isServerOnline(
  lastSeenAt: string | null | undefined,
  nowMs: number = Date.now(),
  thresholdMs: number = ONLINE_THRESHOLD_MS
): boolean {
  if (!lastSeenAt) return false;
  const seenMs = Date.parse(lastSeenAt);
  if (!Number.isFinite(seenMs)) return false;
  return nowMs - seenMs <= thresholdMs;
}

export function toManagedServerSummary(
  rec: ManagedServerRecord,
  nowMs: number = Date.now()
): ManagedServerSummary {
  return {
    id: rec.id,
    name: rec.name,
    host: rec.host,
    os: rec.os,
    role: rec.role,
    tags: Array.isArray(rec.tags) ? rec.tags : [],
    tokenPreview: maskAgentToken(rec.agentToken),
    enrolled: Boolean(rec.enrolled),
    online: isServerOnline(rec.lastSeenAt, nowMs),
    lastSeenAt: rec.lastSeenAt ?? null,
    telemetry: rec.telemetry ?? null,
    tasks: Array.isArray(rec.tasks) ? rec.tasks.slice(0, 20) : [],
    createdAt: rec.createdAt,
  };
}

function clampNum(val: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeTelemetry(raw: unknown): ManagedServerTelemetry {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const disksRaw = Array.isArray(obj.disks) ? obj.disks : [];
  const disks = disksRaw
    .slice(0, 8)
    .map((d) => {
      const item = d && typeof d === 'object' ? (d as Record<string, unknown>) : {};
      return {
        mount: typeof item.mount === 'string' ? item.mount.slice(0, 48) : '/',
        freeGb: Math.round(clampNum(item.freeGb, 0, 1_000_000) * 10) / 10,
        totalGb: Math.round(clampNum(item.totalGb, 0, 1_000_000) * 10) / 10,
        usedPct: Math.round(clampNum(item.usedPct, 0, 100)),
      };
    });

  const ipRaw = Array.isArray(obj.ipAddresses) ? obj.ipAddresses : [];
  const ipAddresses = ipRaw
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().slice(0, 64))
    .filter(Boolean)
    .slice(0, 8);

  return {
    hostname:
      typeof obj.hostname === 'string' && obj.hostname.trim()
        ? obj.hostname.trim().slice(0, 96)
        : 'unknown-host',
    platform:
      typeof obj.platform === 'string' && obj.platform.trim()
        ? obj.platform.trim().slice(0, 32)
        : 'unknown',
    arch:
      typeof obj.arch === 'string' && obj.arch.trim()
        ? obj.arch.trim().slice(0, 24)
        : 'x64',
    osVersion:
      typeof obj.osVersion === 'string' && obj.osVersion.trim()
        ? obj.osVersion.trim().slice(0, 96)
        : '',
    cpuModel:
      typeof obj.cpuModel === 'string' && obj.cpuModel.trim()
        ? obj.cpuModel.trim().slice(0, 96)
        : 'CPU',
    cpuPct: Math.round(clampNum(obj.cpuPct, 0, 100) * 10) / 10,
    ramPct: Math.round(clampNum(obj.ramPct, 0, 100) * 10) / 10,
    totalMemGb: Math.round(clampNum(obj.totalMemGb, 0, 65536) * 100) / 100,
    freeMemGb: Math.round(clampNum(obj.freeMemGb, 0, 65536) * 100) / 100,
    uptimeSeconds: Math.floor(clampNum(obj.uptimeSeconds, 0, 1_000_000_000)),
    gpuName:
      typeof obj.gpuName === 'string' && obj.gpuName.trim()
        ? obj.gpuName.trim().slice(0, 120)
        : undefined,
    disks,
    ipAddresses,
    agentVersion:
      typeof obj.agentVersion === 'string' && obj.agentVersion.trim()
        ? obj.agentVersion.trim().slice(0, 32)
        : '1.0.0',
    reportedAt: new Date().toISOString(),
  };
}

export function queueTaskOnServer(
  rec: ManagedServerRecord,
  command: string,
  label?: string
): ServerAgentTask {
  const cleanCmd = command.trim().slice(0, 2000);
  const cleanLabel =
    label && label.trim()
      ? label.trim().slice(0, 80)
      : cleanCmd.split(/\r?\n/)[0].slice(0, 60) || 'Remote Task';

  const task: ServerAgentTask = {
    id: `tsk-${crypto.randomUUID().slice(0, 8)}`,
    command: cleanCmd,
    label: cleanLabel,
    status: 'queued',
    createdAt: new Date().toISOString(),
    completedAt: null,
    exitCode: null,
    stdout: '',
    stderr: '',
  };

  rec.tasks = [task, ...(Array.isArray(rec.tasks) ? rec.tasks : [])].slice(
    0,
    MAX_TASKS_PER_SERVER
  );
  return task;
}

export function applyAgentCheckin(
  rec: ManagedServerRecord,
  telemetryRaw: unknown,
  nowIso: string = new Date().toISOString()
): ServerAgentTask[] {
  const telemetry = sanitizeTelemetry(telemetryRaw);
  rec.enrolled = true;
  rec.lastSeenAt = nowIso;
  rec.telemetry = telemetry;
  if (rec.os === 'unknown') {
    rec.os = normalizeServerOs(telemetry.platform);
  }

  const dispatched: ServerAgentTask[] = [];
  for (const task of rec.tasks ?? []) {
    if (task.status === 'queued') {
      task.status = 'running';
      dispatched.push(task);
    }
  }
  return dispatched;
}

export function applyAgentTaskResult(
  rec: ManagedServerRecord,
  payload: {
    taskId: string;
    exitCode?: unknown;
    stdout?: unknown;
    stderr?: unknown;
  },
  nowIso: string = new Date().toISOString()
): ServerAgentTask | null {
  const task = (rec.tasks ?? []).find((t) => t.id === payload.taskId);
  if (!task) return null;

  const code = Number.isInteger(Number(payload.exitCode)) ? Number(payload.exitCode) : 0;
  task.exitCode = code;
  task.status = code === 0 ? 'completed' : 'failed';
  task.completedAt = nowIso;
  task.stdout =
    typeof payload.stdout === 'string' ? payload.stdout.slice(0, MAX_OUTPUT_CHARS) : '';
  task.stderr =
    typeof payload.stderr === 'string' ? payload.stderr.slice(0, MAX_OUTPUT_CHARS) : '';
  rec.lastSeenAt = nowIso;
  return task;
}

export function normalizeControllerUrl(rawUrl: string, fallbackOrigin: string): string {
  const candidate = (rawUrl || fallbackOrigin || 'http://127.0.0.1:3000').trim();
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return fallbackOrigin.replace(/\/+$/, '');
    }
    return parsed.origin;
  } catch {
    return fallbackOrigin.replace(/\/+$/, '');
  }
}

export function buildAgentScriptSource(): string {
  return [
    '#!/usr/bin/env node',
    '// MoneyDeck Cross-Platform Client Agent v2.0.0 (Zero External Dependencies)',
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import os from 'node:os';",
    "import { execFile } from 'node:child_process';",
    "import { fileURLToPath } from 'node:url';",
    '',
    'const AGENT_VERSION = "2.0.0";',
    'const __dirname = path.dirname(fileURLToPath(import.meta.url));',
    '',
    'const DESTRUCTIVE_DENYLIST = [',
    '  /\\brm\\s+-[a-z]*r[a-z]*f\\s+\\/(?:\\s|$)/i,',
    '  /\\bformat-volume\\b/i,',
    '  /\\bclear-disk\\b/i,',
    '  /\\bcipher\\s+\\/w:/i,',
    '  /\\bbcdedit\\s+\\/delete\\b/i,',
    '  /\\bdd\\s+if=.*of=\\/dev\\/(?:sd|nvme|vd)/i,',
    '  /\\bmkfs\\./i,',
    '];',
    '',
    'function resolveConfigPath() {',
    '  const idx = process.argv.indexOf("--config");',
    '  if (idx !== -1 && process.argv[idx + 1]) {',
    '    return path.resolve(process.argv[idx + 1]);',
    '  }',
    '  return path.join(__dirname, "agent.config.json");',
    '}',
    '',
    'const configPath = resolveConfigPath();',
    'if (!fs.existsSync(configPath)) {',
    '  console.error(`[MoneyDeckAgent] Config missing: ${configPath}`);',
    '  process.exit(1);',
    '}',
    'const config = JSON.parse(fs.readFileSync(configPath, "utf8"));',
    'const controllerUrl = String(config.controllerUrl || "").replace(/\\/+$/, "");',
    'const serverId = String(config.serverId || "");',
    'const agentToken = String(config.agentToken || "");',
    'const pollIntervalMs = Math.max(4000, Number(config.pollIntervalMs || 10000));',
    '',
    'let prevCpuTicks = os.cpus().map((c) => {',
    '  const total = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;',
    '  return { idle: c.times.idle, total };',
    '});',
    '',
    'function sampleCpuPct() {',
    '  const curr = os.cpus().map((c) => {',
    '    const total = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;',
    '    return { idle: c.times.idle, total };',
    '  });',
    '  let idleDelta = 0;',
    '  let totalDelta = 0;',
    '  for (let i = 0; i < curr.length; i++) {',
    '    const p = prevCpuTicks[i] || curr[i];',
    '    idleDelta += Math.max(0, curr[i].idle - p.idle);',
    '    totalDelta += Math.max(0, curr[i].total - p.total);',
    '  }',
    '  prevCpuTicks = curr;',
    '  if (totalDelta <= 0) return 0;',
    '  return Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10;',
    '}',
    '',
    'function execBin(bin, args, timeoutMs = 8000) {',
    '  return new Promise((resolve) => {',
    '    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {',
    '      const code = err && typeof err.code === "number" ? err.code : err ? 1 : 0;',
    '      resolve({ exitCode: code, stdout: String(stdout || ""), stderr: String(stderr || (err?.message || "")) });',
    '    });',
    '  });',
    '}',
    '',
    'function encodePs(script) {',
    '  const prefix = "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false);\\n";',
    '  return Buffer.from(prefix + script, "utf16le").toString("base64");',
    '}',
    '',
    'async function collectDisks() {',
    '  if (process.platform === "win32") {',
    '    const ps = \'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,FreeSpace,Size | ConvertTo-Json -Compress\';',
    '    const r = await execBin("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePs(ps)], 6000);',
    '    if (r.exitCode !== 0 || !r.stdout.trim()) return [];',
    '    try {',
    '      const parsed = JSON.parse(r.stdout.trim());',
    '      const arr = Array.isArray(parsed) ? parsed : [parsed];',
    '      return arr.filter(Boolean).map((d) => {',
    '        const totalGb = Number(d.Size || 0) / (1024 ** 3);',
    '        const freeGb = Number(d.FreeSpace || 0) / (1024 ** 3);',
    '        const usedPct = totalGb > 0 ? Math.round(((totalGb - freeGb) / totalGb) * 100) : 0;',
    '        return { mount: String(d.DeviceID || "C:"), freeGb: Math.round(freeGb * 10) / 10, totalGb: Math.round(totalGb * 10) / 10, usedPct };',
    '      });',
    '    } catch { return []; }',
    '  }',
    '  const r = await execBin("df", ["-kP"], 5000);',
    '  if (r.exitCode !== 0) return [];',
    '  const disks = [];',
    '  for (const line of r.stdout.split(/\\r?\\n/).slice(1)) {',
    '    const parts = line.trim().split(/\\s+/);',
    '    if (parts.length < 6) continue;',
    '    if (/^(tmpfs|devtmpfs|overlay|squashfs)$/i.test(parts[0])) continue;',
    '    const totalKb = Number(parts[1]);',
    '    const availKb = Number(parts[3]);',
    '    const pct = Number(String(parts[4]).replace("%", "")) || 0;',
    '    if (!Number.isFinite(totalKb) || totalKb <= 0) continue;',
    '    disks.push({',
    '      mount: parts[5],',
    '      freeGb: Math.round((availKb / (1024 * 1024)) * 10) / 10,',
    '      totalGb: Math.round((totalKb / (1024 * 1024)) * 10) / 10,',
    '      usedPct: Math.min(100, Math.max(0, Math.round(pct))),',
    '    });',
    '  }',
    '  return disks.slice(0, 6);',
    '}',
    '',
    'async function detectGpuName() {',
    '  const nv = await execBin("nvidia-smi", ["--query-gpu=name", "--format=csv,noheader"], 3500);',
    '  if (nv.exitCode === 0 && nv.stdout.trim()) {',
    '    return nv.stdout.trim().split(/\\r?\\n/)[0].trim();',
    '  }',
    '  return undefined;',
    '}',
    '',
    'async function gatherTelemetry() {',
    '  const totalMem = os.totalmem();',
    '  const freeMem = os.freemem();',
    '  const ramPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 1000) / 10 : 0;',
    '  const nets = os.networkInterfaces();',
    '  const ipAddresses = [];',
    '  for (const list of Object.values(nets)) {',
    '    for (const addr of list || []) {',
    '      if (!addr.internal && addr.family === "IPv4") ipAddresses.push(addr.address);',
    '    }',
    '  }',
    '  const [disks, gpuName] = await Promise.all([collectDisks(), detectGpuName()]);',
    '  return {',
    '    hostname: os.hostname(),',
    '    platform: process.platform,',
    '    arch: process.arch,',
    '    osVersion: os.release(),',
    '    cpuModel: os.cpus()[0]?.model || "CPU",',
    '    cpuPct: sampleCpuPct(),',
    '    ramPct,',
    '    totalMemGb: Math.round((totalMem / (1024 ** 3)) * 100) / 100,',
    '    freeMemGb: Math.round((freeMem / (1024 ** 3)) * 100) / 100,',
    '    uptimeSeconds: Math.floor(os.uptime()),',
    '    gpuName,',
    '    disks,',
    '    ipAddresses,',
    '    agentVersion: AGENT_VERSION,',
    '  };',
    '}',
    '',
    'async function runRemoteTask(task) {',
    '  const command = String(task.command || "").trim();',
    '  let result;',
    '  if (DESTRUCTIVE_DENYLIST.some((re) => re.test(command))) {',
    '    result = { exitCode: 126, stdout: "", stderr: "[MoneyDeckAgent] Blocked by local agent safety denylist." };',
    '  } else if (process.platform === "win32") {',
    '    result = await execBin(',
    '      "powershell.exe",',
    '      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePs(command)],',
    '      45_000',
    '    );',
    '  } else {',
    '    result = await execBin("/bin/bash", ["-lc", command], 45_000);',
    '  }',
    '  try {',
    '    await fetch(`${controllerUrl}/api/fleet/agent/task-result`, {',
    '      method: "POST",',
    '      headers: {',
    '        "Content-Type": "application/json",',
    '        "X-MoneyDeck-Agent-Id": serverId,',
    '        "Authorization": `Bearer ${agentToken}`,',
    '      },',
    '      body: JSON.stringify({',
    '        taskId: task.id,',
    '        exitCode: result.exitCode,',
    '        stdout: result.stdout.slice(0, 8000),',
    '        stderr: result.stderr.slice(0, 8000),',
    '      }),',
    '    });',
    '  } catch (err) {',
    '    console.error(`[MoneyDeckAgent] Failed to report task ${task.id}:`, err?.message || err);',
    '  }',
    '}',
    '',
    'let heartbeatInFlight = false;',
    'async function heartbeatLoop() {',
    '  if (heartbeatInFlight) return;',
    '  heartbeatInFlight = true;',
    '  try {',
    '    const telemetry = await gatherTelemetry();',
    '    const res = await fetch(`${controllerUrl}/api/fleet/agent/checkin`, {',
    '      method: "POST",',
    '      headers: {',
    '        "Content-Type": "application/json",',
    '        "X-MoneyDeck-Agent-Id": serverId,',
    '        "Authorization": `Bearer ${agentToken}`,',
    '      },',
    '      body: JSON.stringify({ telemetry }),',
    '    });',
    '    if (!res.ok) {',
    '      console.error(`[MoneyDeckAgent] Check-in HTTP ${res.status}`);',
    '    } else {',
    '      const data = await res.json();',
    '      if (Array.isArray(data.tasks) && data.tasks.length > 0) {',
    '        for (const task of data.tasks) {',
    '          await runRemoteTask(task);',
    '        }',
    '      }',
    '    }',
    '  } catch (err) {',
    '    console.error("[MoneyDeckAgent] Heartbeat error:", err?.message || err);',
    '  } finally {',
    '    heartbeatInFlight = false;',
    '  }',
    '}',
    '',
    'console.log(`[MoneyDeckAgent v${AGENT_VERSION}] Started for ${serverId} -> ${controllerUrl}`);',
    'heartbeatLoop();',
    'setInterval(heartbeatLoop, pollIntervalMs);',
    '',
  ].join('\n');
}

export function buildServerInstallerBundleInfo(
  server: ManagedServerRecord,
  controllerUrl: string
): ServerInstallerBundleInfo {
  const cleanUrl = controllerUrl.replace(/\/+$/, '');
  const configObj = {
    serverId: server.id,
    serverName: server.name,
    controllerUrl: cleanUrl,
    agentToken: server.agentToken,
    pollIntervalMs: 10000,
  };
  const configJson = JSON.stringify(configObj, null, 2);
  const agentSource = buildAgentScriptSource();

  const agentB64 = Buffer.from(agentSource, 'utf8').toString('base64');
  const configB64 = Buffer.from(configJson, 'utf8').toString('base64');

  const windowsScript = [
    `<# MoneyDeck Client Agent v2.0.0 Installer for ${server.name} (${server.id}) #>`,
    '$ErrorActionPreference = "Stop"',
    '$InstallDir = "C:\\ProgramData\\MoneyDeckAgent"',
    'New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null',
    `$AgentBytes = [Convert]::FromBase64String("${agentB64}")`,
    '[System.IO.File]::WriteAllBytes((Join-Path $InstallDir "moneydeck-agent.mjs"), $AgentBytes)',
    `$ConfigBytes = [Convert]::FromBase64String("${configB64}")`,
    '$ConfigPath = Join-Path $InstallDir "agent.config.json"',
    '[System.IO.File]::WriteAllBytes($ConfigPath, $ConfigBytes)',
    '# Lock agent.config.json strictly to SYSTEM (S-1-5-18) and Administrators (S-1-5-32-544)',
    'icacls $ConfigPath /inheritance:r /grant:r "*S-1-5-18:(F)" "*S-1-5-32-544:(F)" | Out-Null',
    '$NodeBin = (Get-Command node -ErrorAction Stop).Source',
    '$NodeArgs = "`"$InstallDir\\moneydeck-agent.mjs`""',
    'try { $nodeMajor = [int]((& $NodeBin -v) -replace "^v(\\d+).*","$1"); if ($nodeMajor -ge 22) { $NodeArgs = "--use-system-ca " + $NodeArgs } } catch {}',
    '$Action = New-ScheduledTaskAction -Execute $NodeBin -Argument $NodeArgs -WorkingDirectory $InstallDir',
    '$Trigger = New-ScheduledTaskTrigger -AtStartup',
    '$Principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest',
    'Register-ScheduledTask -TaskName "MoneyDeckAgent" -Action $Action -Trigger $Trigger -Principal $Principal -Force | Out-Null',
    'Start-ScheduledTask -TaskName "MoneyDeckAgent"',
    'Write-Host "MoneyDeckAgent v2.0.0 installed and started -> ' + cleanUrl + '" -ForegroundColor Green',
    '',
  ].join('\r\n');

  const linuxScript = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `# MoneyDeck Client Agent v2.0.0 Installer for ${server.name} (${server.id})`,
    'INSTALL_DIR="/opt/moneydeck-agent"',
    'mkdir -p "$INSTALL_DIR"',
    'b64dec() { base64 --decode 2>/dev/null || base64 -D; }',
    `cat <<'EOF_AGENT' | b64dec > "$INSTALL_DIR/moneydeck-agent.mjs"\n${agentB64}\nEOF_AGENT`,
    `cat <<'EOF_CONFIG' | b64dec > "$INSTALL_DIR/agent.config.json"\n${configB64}\nEOF_CONFIG`,
    'chmod 600 "$INSTALL_DIR/agent.config.json"',
    'NODE_BIN="$(command -v node)"',
    'if [ -z "$NODE_BIN" ]; then echo "Node.js 18+ is required on target server." >&2; exit 1; fi',
    'if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then',
    '  cat <<EOF_SVC > /etc/systemd/system/moneydeck-agent.service',
    '[Unit]',
    'Description=MoneyDeck Remote Server Agent v2.0.0',
    'After=network-online.target',
    '',
    '[Service]',
    'Type=simple',
    'WorkingDirectory=/opt/moneydeck-agent',
    'ExecStart=$NODE_BIN /opt/moneydeck-agent/moneydeck-agent.mjs',
    'Restart=always',
    'RestartSec=5',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    'EOF_SVC',
    '  systemctl daemon-reload',
    '  systemctl enable --now moneydeck-agent',
    'else',
    '  nohup "$NODE_BIN" "$INSTALL_DIR/moneydeck-agent.mjs" > "$INSTALL_DIR/agent.log" 2>&1 &',
    'fi',
    `echo "MoneyDeckAgent v2.0.0 installed and reporting to ${cleanUrl}"`,
    '',
  ].join('\n');

  // Compact PowerShell one-liner that downloads the ZIP bundle or runs inline without hitting cmd.exe 8191-char ceiling
  const windowsOneLiner = `# Download the Agent ZIP bundle from MoneyDeck UI, then run in Elevated PowerShell:\nExpand-Archive .\\moneydeck-agent-${server.id}.zip C:\\ProgramData\\MoneyDeckAgent -Force; powershell -ExecutionPolicy Bypass -File C:\\ProgramData\\MoneyDeckAgent\\install-windows.ps1`;

  const linuxOneLiner = `mkdir -p /opt/moneydeck-agent && (printf '%s' '${configB64}' | (base64 --decode 2>/dev/null || base64 -D)) > /opt/moneydeck-agent/agent.config.json && chmod 600 /opt/moneydeck-agent/agent.config.json && echo "Config ready — run sudo bash ./install-linux.sh from the downloaded Agent ZIP bundle."`;

  return {
    serverId: server.id,
    serverName: server.name,
    controllerUrl: cleanUrl,
    agentToken: server.agentToken,
    windowsOneLiner,
    linuxOneLiner,
    windowsScript,
    linuxScript,
    agentSource,
    configJson,
  };
}

export function buildServerInstallerZip(
  server: ManagedServerRecord,
  controllerUrl: string
): Buffer {
  const info = buildServerInstallerBundleInfo(server, controllerUrl);
  const readme = [
    `MoneyDeck Client Agent Bundle — ${server.name} (${server.id})`,
    `Controller URL: ${info.controllerUrl}`,
    '',
    '1. Prerequisites: Node.js 18+ installed on the target server.',
    '2. Windows Server / PC (Admin PowerShell):',
    '   powershell -ExecutionPolicy Bypass -File .\\install-windows.ps1',
    '   (Or run `node moneydeck-agent.mjs` directly for foreground test mode.)',
    '',
    '3. Linux / macOS Server (sudo bash):',
    '   sudo bash ./install-linux.sh',
    '   (Or run `node moneydeck-agent.mjs` directly for foreground test mode.)',
    '',
    '4. Security Note:',
    '   Keep agent.config.json restricted; it contains this server\'s unique Bearer token.',
    '',
  ].join('\r\n');

  return createZipBuffer([
    { name: 'moneydeck-agent.mjs', data: Buffer.from(info.agentSource, 'utf8') },
    { name: 'agent.config.json', data: Buffer.from(info.configJson, 'utf8') },
    { name: 'install-windows.ps1', data: Buffer.from(info.windowsScript, 'utf8') },
    { name: 'install-linux.sh', data: Buffer.from(info.linuxScript, 'utf8') },
    { name: 'README-AGENT.txt', data: Buffer.from(readme, 'utf8') },
  ]);
}
