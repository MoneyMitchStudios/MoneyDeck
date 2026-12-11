import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { PolicyEvaluation, ShellExecutionResult } from '../types/moneydeck.ts';
import {
  buildWindowsAugmentedEnv,
  resolveWindowsBinary,
  shouldRunAsTempPs1Script,
  type WindowsToolName,
} from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

const EXEC_TIMEOUT_MS = 10_000;
const EXEC_MAX_BUFFER = 256 * 1024;

const PS_UTF8_PREFIX =
  '$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ';

function writeTempPs1Script(scriptBody: string): string {
  const tempPath = path.join(
    os.tmpdir(),
    `moneydeck-cmd-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.ps1`
  );
  // UTF-8 BOM + UTF-8 output encoding ensures Windows PowerShell 5.1 parses and outputs Polish/Unicode cleanly
  fs.writeFileSync(tempPath, `\uFEFF${PS_UTF8_PREFIX}\r\n${scriptBody}\r\n`, 'utf8');
  return tempPath;
}

function cleanupTempFile(filePath: string | null): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

export function resolveConfinedCwd(workspaceRoot: string, requestedCwd?: string): string {
  const base = path.resolve(workspaceRoot);
  if (!requestedCwd || !requestedCwd.trim()) {
    return base;
  }
  const candidate = path.resolve(base, requestedCwd);
  if (candidate === base || candidate.startsWith(base + path.sep)) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  return base;
}

function formatDirectoryTable(dirPath: string): string {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).slice(0, 60);
  const lines = [
    `    Directory: ${dirPath}`,
    '',
    'Mode                 LastWriteTime         Length Name',
    '----                 -------------         ------ ----',
  ];

  for (const entry of entries) {
    try {
      const fullPath = path.join(dirPath, entry.name);
      const stat = fs.statSync(fullPath);
      const mode = entry.isDirectory() ? 'd----' : '-a---';
      const modified = stat.mtime.toISOString().replace('T', ' ').slice(0, 16);
      const size = entry.isDirectory() ? '' : String(stat.size);
      lines.push(`${mode.padEnd(20)} ${modified.padEnd(21)} ${size.padStart(6)} ${entry.name}`);
    } catch {
      // Skip unreadable entries
    }
  }
  return lines.join('\n');
}

function formatSystemInfo(): string {
  const totalGb = (os.totalmem() / 1024 ** 3).toFixed(2);
  const freeGb = (os.freemem() / 1024 ** 3).toFixed(2);
  const uptimeHrs = (os.uptime() / 3600).toFixed(1);
  const cpus = os.cpus();

  return [
    `HostName               : ${os.hostname()}`,
    `OsPlatform             : ${os.platform()} (${os.release()})`,
    `OsArchitecture         : ${os.arch()}`,
    `Processor              : ${cpus[0]?.model ?? 'Unknown'} (${cpus.length} cores)`,
    `TotalPhysicalMemoryGB  : ${totalGb} GB`,
    `FreePhysicalMemoryGB   : ${freeGb} GB`,
    `SystemUptimeHours      : ${uptimeHrs} h`,
    `NodeRuntime            : ${process.version}`,
  ].join('\n');
}

function killProcessTree(child: ChildProcess | null): void {
  if (!child) return;
  if (process.platform === 'win32' && typeof child.pid === 'number' && child.pid > 0) {
    try {
      const killer = spawn(
        resolveWindowsBinary('taskkill'),
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' }
      );
      killer.unref();
      return;
    } catch {
      // Fallback to child.kill below
    }
  }
  try {
    child.kill('SIGTERM');
  } catch {
    // Ignore already-exited process errors
  }
}

const KNOWN_WIN_TOOLS: Record<string, WindowsToolName> = {
  pwsh: 'pwsh',
  powershell: 'powershell',
  git: 'git',
  node: 'node',
  npm: 'npm',
  'npm.cmd': 'npm',
  wsl: 'wsl',
  cmd: 'cmd',
  taskkill: 'taskkill',
};

async function runSafeExecFile(
  file: string,
  args: string[],
  cwd: string,
  timeoutMs = EXEC_TIMEOUT_MS,
  env?: NodeJS.ProcessEnv
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const isWin = process.platform === 'win32';
  let execBin = file;
  let execArgs = args;

  if (isWin) {
    const knownTool = KNOWN_WIN_TOOLS[file.toLowerCase()];
    const resolved = knownTool ? resolveWindowsBinary(knownTool) : file;
    if (/\.(cmd|bat)$/i.test(resolved)) {
      execBin = resolveWindowsBinary('cmd');
      execArgs = ['/d', '/s', '/c', resolved, ...args];
    } else {
      execBin = resolved;
    }
  }

  try {
    const { stdout, stderr } = await execFileAsync(execBin, execArgs, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: EXEC_MAX_BUFFER,
      windowsHide: true,
      env: env ?? (isWin ? buildWindowsAugmentedEnv() : undefined),
    });
    return {
      stdout: stdout.trimEnd(),
      stderr: stderr.trimEnd(),
      exitCode: 0,
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    return {
      stdout: typeof e.stdout === 'string' ? e.stdout.trimEnd() : '',
      stderr:
        typeof e.stderr === 'string' && e.stderr.trim()
          ? e.stderr.trimEnd()
          : e.message ?? 'Command execution failed.',
      exitCode: typeof e.code === 'number' ? e.code : 1,
    };
  }
}

export async function executePowerShellCommand(params: {
  id: string;
  command: string;
  cwd: string;
  workspaceRoot: string;
  evaluation: PolicyEvaluation;
  actor: string;
  allowLocalPowerShell: boolean;
  timeoutMs?: number;
}): Promise<ShellExecutionResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(5_000, Math.min(180_000, params.timeoutMs ?? EXEC_TIMEOUT_MS));
  const safeCwd = resolveConfinedCwd(params.workspaceRoot, params.cwd);
  const trimmed = params.command.trim();
  const lower = trimmed.toLowerCase();
  const isWindows = process.platform === 'win32';

  // 1. Native Windows PowerShell execution (only on real local Windows host with explicit opt-in)
  if (isWindows && params.allowLocalPowerShell) {
    const pwshBin = resolveWindowsBinary('pwsh');
    let tempScriptPath: string | null = null;
    try {
      const psArgs = shouldRunAsTempPs1Script(trimmed)
        ? (() => {
            tempScriptPath = writeTempPs1Script(trimmed);
            return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tempScriptPath];
          })()
        : ['-NoProfile', '-NonInteractive', '-Command', `${PS_UTF8_PREFIX}${trimmed}`];
      const res = await runSafeExecFile(
        pwshBin,
        psArgs,
        safeCwd,
        timeoutMs,
        buildWindowsAugmentedEnv()
      );
      return {
        id: params.id,
        command: trimmed,
        cwd: safeCwd,
        stdout: res.stdout,
        stderr: res.stderr,
        exitCode: res.exitCode,
        durationMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
        executionEngine: 'windows-powershell',
        evaluation: params.evaluation,
        actor: params.actor,
      };
    } finally {
      cleanupTempFile(tempScriptPath);
    }
  }

  // 2. Structured Safe Host Allowlist (works cleanly on Windows, macOS, and Linux preview container)
  if (lower === 'get-date' || lower === 'date') {
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: new Date().toLocaleString('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'get-location' || lower === 'pwd') {
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: `Path\n----\n${safeCwd}`,
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'get-childitem' || lower === 'ls' || lower === 'dir' || lower.startsWith('get-childitem ')) {
    const argMatch = trimmed.match(/^(?:get-childitem|ls|dir)\s+([^\s;|&$<>]+)$/i);
    const targetDir = argMatch ? resolveConfinedCwd(safeCwd, argMatch[1]) : safeCwd;
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: formatDirectoryTable(targetDir),
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'get-computerinfo' || lower === 'systeminfo' || lower === 'uname -a') {
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: formatSystemInfo(),
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'whoami') {
    const info = os.userInfo();
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: `${os.hostname()}\\${info.username}`,
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'node -v' || lower === 'node --version') {
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: process.version,
      stderr: '',
      exitCode: 0,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'npm -v' || lower === 'npm --version') {
    const res = await runSafeExecFile(isWindows ? 'npm.cmd' : 'npm', ['-v'], safeCwd);
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      ...res,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'git status' || lower === 'git status -s') {
    const args = lower.endsWith('-s') ? ['status', '-s'] : ['status'];
    const res = await runSafeExecFile('git', args, safeCwd);
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      ...res,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'git branch' || lower === 'git log -n 5 --oneline' || lower === 'git log -n 5') {
    const args =
      lower === 'git branch'
        ? ['branch']
        : ['log', '-n', '5', '--oneline'];
    const res = await runSafeExecFile('git', args, safeCwd);
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      ...res,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower.startsWith('get-process') || lower === 'ps') {
    const res = isWindows
      ? await runSafeExecFile(
          resolveWindowsBinary('pwsh'),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 18 Id,ProcessName,@{N='MemMB';E={[math]::Round($_.WorkingSet64/1MB,1)}} | Format-Table -AutoSize",
          ],
          safeCwd
        )
      : await runSafeExecFile('ps', ['-eo', 'pid,pcpu,pmem,comm'], safeCwd);
    const lines = res.stdout.split('\n').slice(0, 22).join('\n');
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: lines || 'No process rows returned.',
      stderr: res.stderr,
      exitCode: res.exitCode,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower === 'get-volume' || lower === 'df -h' || lower === 'df') {
    const res = isWindows
      ? await runSafeExecFile(
          resolveWindowsBinary('pwsh'),
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,VolumeName,@{N='SizeGB';E={[math]::Round($_.Size/1GB,1)}},@{N='FreeGB';E={[math]::Round($_.FreeSpace/1GB,1)}} | Format-Table -AutoSize",
          ],
          safeCwd
        )
      : await runSafeExecFile('df', ['-h'], safeCwd);
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      ...res,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  if (lower.startsWith('get-content ')) {
    const relTarget = trimmed.slice('get-content '.length).trim().replace(/^['"]|['"]$/g, '');
    const candidate = path.resolve(safeCwd, relTarget);
    if (
      (candidate === safeCwd || candidate.startsWith(safeCwd + path.sep)) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
    ) {
      const text = fs.readFileSync(candidate, 'utf8').slice(0, 8000);
      return {
        id: params.id,
        command: trimmed,
        cwd: safeCwd,
        stdout: text,
        stderr: '',
        exitCode: 0,
        durationMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
        executionEngine: 'host-allowlist',
        evaluation: params.evaluation,
        actor: params.actor,
      };
    }
    return {
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: '',
      stderr: `Get-Content: Path '${relTarget}' not found inside confined workspace root.`,
      exitCode: 1,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: 'host-allowlist',
      evaluation: params.evaluation,
      actor: params.actor,
    };
  }

  // 3. Honest error when native Windows PowerShell is unavailable or disabled
  const bridgeNote = isWindows
    ? 'Local PowerShell execution is disabled (ALLOW_LOCAL_POWERSHELL=false). Set ALLOW_LOCAL_POWERSHELL=true in .env or launch via start-moneydeck.ps1 to execute natively.'
    : `Host OS is ${os.platform()} — native Windows PowerShell commands outside the host allowlist cannot run here. Run MoneyDeck on your Windows PC via start-moneydeck.ps1.`;

  return {
    id: params.id,
    command: trimmed,
    cwd: safeCwd,
    stdout: '',
    stderr: bridgeNote,
    exitCode: 126,
    durationMs: Date.now() - startedAt,
    timestamp: new Date().toISOString(),
    executionEngine: 'windows-compat-bridge',
    evaluation: params.evaluation,
    actor: params.actor,
  };
}

export interface ActiveStreamJob {
  id: string;
  kill: () => boolean;
}

export function startStreamingPowerShellCommand(params: {
  id: string;
  command: string;
  cwd: string;
  workspaceRoot: string;
  evaluation: PolicyEvaluation;
  actor: string;
  allowLocalPowerShell: boolean;
  timeoutMs?: number;
  shellType?: 'powershell' | 'wsl';
  wslDistro?: string;
  onChunk: (stream: 'stdout' | 'stderr', text: string) => void;
  onComplete: (result: ShellExecutionResult) => void;
}): ActiveStreamJob {
  const startedAt = Date.now();
  const timeoutMs = Math.max(5_000, Math.min(180_000, params.timeoutMs ?? 30_000));
  const safeCwd = resolveConfinedCwd(params.workspaceRoot, params.cwd);
  const trimmed = params.command.trim();
  const isWindows = process.platform === 'win32';

  let killed = false;
  let finished = false;
  let child: ChildProcess | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tempScriptPath: string | null = null;
  let stdoutBuf = '';
  let stderrBuf = '';

  const finalize = (
    exitCode: number,
    engine: ShellExecutionResult['executionEngine']
  ) => {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    cleanupTempFile(tempScriptPath);
    tempScriptPath = null;
    params.onComplete({
      id: params.id,
      command: trimmed,
      cwd: safeCwd,
      stdout: stdoutBuf.trimEnd(),
      stderr: stderrBuf.trimEnd(),
      exitCode,
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
      executionEngine: engine,
      evaluation: params.evaluation,
      actor: params.actor,
    });
  };

  if (isWindows && params.allowLocalPowerShell) {
    const isWsl = params.shellType === 'wsl';
    const safeDistro =
      params.wslDistro && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/.test(params.wslDistro.trim())
        ? params.wslDistro.trim()
        : '';
    const bin = isWsl ? resolveWindowsBinary('wsl') : resolveWindowsBinary('pwsh');
    let spawnArgs: string[];
    if (isWsl) {
      spawnArgs = [...(safeDistro ? ['-d', safeDistro] : []), '--', 'bash', '-lc', trimmed];
    } else if (shouldRunAsTempPs1Script(trimmed)) {
      tempScriptPath = writeTempPs1Script(trimmed);
      spawnArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tempScriptPath];
    } else {
      spawnArgs = ['-NoProfile', '-NonInteractive', '-Command', `${PS_UTF8_PREFIX}${trimmed}`];
    }
    child = spawn(bin, spawnArgs, {
      cwd: safeCwd,
      windowsHide: true,
      env: buildWindowsAugmentedEnv(),
    });

    timer = setTimeout(() => {
      if (child && !finished) {
        killed = true;
        killProcessTree(child);
        const msg = `\n[Terminated: exceeded ${Math.round(timeoutMs / 1000)}s timeout]\n`;
        stderrBuf += msg;
        params.onChunk('stderr', msg);
      }
    }, timeoutMs);

    child.stdout?.on('data', (buf: Buffer) => {
      const text = buf.toString('utf8');
      if (stdoutBuf.length < EXEC_MAX_BUFFER) stdoutBuf += text;
      params.onChunk('stdout', text);
    });
    child.stderr?.on('data', (buf: Buffer) => {
      const text = buf.toString('utf8');
      if (stderrBuf.length < EXEC_MAX_BUFFER) stderrBuf += text;
      params.onChunk('stderr', text);
    });
    child.on('error', (err) => {
      stderrBuf += err.message;
      params.onChunk('stderr', err.message);
      finalize(1, 'windows-powershell');
    });
    child.on('close', (code) => {
      finalize(killed ? 130 : (code ?? 0), 'windows-powershell');
    });

    return {
      id: params.id,
      kill: () => {
        if (!child || finished) return false;
        killed = true;
        const msg = '\n[Process terminated by operator]\n';
        stderrBuf += msg;
        params.onChunk('stderr', msg);
        killProcessTree(child);
        return true;
      },
    };
  }

  // Non-Windows or sandbox allowlist: execute and stream lines progressively
  let cancelTimer: ReturnType<typeof setTimeout> | null = null;
  executePowerShellCommand({
    id: params.id,
    command: trimmed,
    cwd: safeCwd,
    workspaceRoot: params.workspaceRoot,
    evaluation: params.evaluation,
    actor: params.actor,
    allowLocalPowerShell: params.allowLocalPowerShell,
    timeoutMs,
  })
    .then((res) => {
      if (killed || finished) return;
      const outLines = res.stdout ? res.stdout.split('\n') : [];
      const errLines = res.stderr ? res.stderr.split('\n') : [];
      let idx = 0;

      const emitNext = () => {
        if (killed || finished) return;
        if (idx < outLines.length) {
          const chunk = outLines.slice(idx, idx + 4).join('\n') + (idx + 4 < outLines.length ? '\n' : '');
          idx += 4;
          stdoutBuf += chunk;
          params.onChunk('stdout', chunk);
          cancelTimer = setTimeout(emitNext, 25);
          return;
        }
        if (errLines.length > 0) {
          const errText = errLines.join('\n');
          stderrBuf += errText;
          params.onChunk('stderr', errText);
        }
        finalize(res.exitCode, res.executionEngine);
      };

      emitNext();
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Execution failed.';
      stderrBuf += msg;
      params.onChunk('stderr', msg);
      finalize(1, 'host-allowlist');
    });

  return {
    id: params.id,
    kill: () => {
      if (finished) return false;
      killed = true;
      if (cancelTimer) clearTimeout(cancelTimer);
      const msg = '\n[Process terminated by operator]\n';
      stderrBuf += msg;
      params.onChunk('stderr', msg);
      finalize(130, 'host-allowlist');
      return true;
    },
  };
}

