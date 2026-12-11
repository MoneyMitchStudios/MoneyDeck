import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DockerContainerInfo,
  DockerContainerStat,
  DockerImageInfo,
  DockerOverview,
  GitFileChange,
  GitStatusSummary,
  ListeningPortEntry,
  ServiceEntry,
} from '../types/moneydeck.ts';

import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

function execOpts(extra?: Record<string, unknown>) {
  return {
    timeout: 12_000,
    maxBuffer: 512 * 1024,
    windowsHide: true,
    env: buildWindowsAugmentedEnv(),
    ...extra,
  };
}
const EXEC_OPTS = {
  timeout: 12_000,
  maxBuffer: 512 * 1024,
  windowsHide: true,
};

export const VALID_SERVICE_NAME_RE = /^[A-Za-z0-9._@-]{1,80}$/;
export const VALID_CONTAINER_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
export const VALID_BRANCH_NAME_RE = /^[A-Za-z0-9._/-]{1,120}$/;

export function isSafeServiceName(name: string): boolean {
  return VALID_SERVICE_NAME_RE.test(name.trim());
}

export function isSafeContainerRef(ref: string): boolean {
  return VALID_CONTAINER_ID_RE.test(ref.trim());
}

export function isSafeGitBranch(branch: string): boolean {
  const trimmed = branch.trim();
  if (!VALID_BRANCH_NAME_RE.test(trimmed)) return false;
  if (trimmed.startsWith('-') || trimmed.includes('..') || trimmed.endsWith('/')) return false;
  return true;
}

export function isSafeGitRelPath(workspaceRoot: string, relPath: string): string | null {
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('\0')) return null;
  const base = path.resolve(workspaceRoot);
  const candidate = path.resolve(base, trimmed);
  if (candidate !== base && !candidate.startsWith(base + path.sep)) {
    return null;
  }
  return path.relative(base, candidate).replace(/\\/g, '/');
}

export function parseGitPorcelainV1(output: string): GitFileChange[] {
  const files: GitFileChange[] = [];
  const lines = output.split(/\r?\n/);
  for (const raw of lines) {
    if (raw.length < 4) continue;
    const x = raw[0];
    const y = raw[1];
    let filePath = raw.slice(3).trim();
    if (filePath.includes(' -> ')) {
      filePath = filePath.split(' -> ').pop()!.trim();
    }
    if (!filePath) continue;
    const untracked = x === '?' && y === '?';
    const staged = !untracked && x !== ' ';
    files.push({
      path: filePath,
      indexStatus: x,
      workTreeStatus: y,
      staged,
      untracked,
    });
  }
  return files;
}

export function parseLinuxSsOutput(output: string): ListeningPortEntry[] {
  const entries: ListeningPortEntry[] = [];
  const lines = output.split(/\r?\n/).slice(1);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 5) continue;

    const firstUpper = parts[0].toUpperCase();
    const hasNetid = firstUpper === 'TCP' || firstUpper === 'UDP' || firstUpper === 'TCP6' || firstUpper === 'UDP6';
    const proto = hasNetid ? firstUpper : 'TCP';
    const state = hasNetid ? parts[1] : firstUpper;
    const localAddrPort = hasNetid ? parts[4] : parts[3];
    if (!localAddrPort) continue;

    const lastColon = localAddrPort.lastIndexOf(':');
    if (lastColon === -1) continue;
    const localAddress = localAddrPort.slice(0, lastColon).replace(/^\[|\]$/g, '');
    const port = Number(localAddrPort.slice(lastColon + 1));
    if (!Number.isFinite(port)) continue;

    const rest = parts.slice(hasNetid ? 6 : 5).join(' ');
    const procMatch = rest.match(/\("([^"]+)",pid=(\d+)/);
    entries.push({
      protocol: proto,
      localAddress,
      port,
      pid: procMatch ? Number(procMatch[2]) : null,
      processName: procMatch ? procMatch[1] : 'system',
      state,
    });
  }
  return entries.sort((a, b) => a.port - b.port);
}

export function parseProcNetTcp(content: string): ListeningPortEntry[] {
  const entries: ListeningPortEntry[] = [];
  const lines = content.split(/\r?\n/).slice(1);
  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const stateHex = cols[3];
    if (stateHex !== '0A') continue; // 0A == LISTEN
    const [ipHex, portHex] = cols[1].split(':');
    if (!ipHex || !portHex) continue;
    const port = parseInt(portHex, 16);
    if (!Number.isFinite(port)) continue;
    let addr = '0.0.0.0';
    if (ipHex.length === 8) {
      const octets = [
        parseInt(ipHex.slice(6, 8), 16),
        parseInt(ipHex.slice(4, 6), 16),
        parseInt(ipHex.slice(2, 4), 16),
        parseInt(ipHex.slice(0, 2), 16),
      ];
      addr = octets.join('.');
    }
    entries.push({
      protocol: 'TCP',
      localAddress: addr,
      port,
      pid: null,
      processName: port === 3000 ? 'node (MoneyDeck)' : 'listener',
      state: 'LISTEN',
    });
  }
  return entries.sort((a, b) => a.port - b.port);
}

export function parseDockerPsJsonLines(output: string): DockerContainerInfo[] {
  const containers: DockerContainerInfo[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const item = JSON.parse(trimmed) as {
        ID?: string;
        Names?: string;
        Image?: string;
        State?: string;
        Status?: string;
        Ports?: string;
      };
      containers.push({
        id: String(item.ID ?? '').slice(0, 12),
        name: String(item.Names ?? 'unnamed'),
        image: String(item.Image ?? ''),
        state: String(item.State ?? 'unknown'),
        status: String(item.Status ?? ''),
        ports: String(item.Ports ?? ''),
      });
    } catch {
      // Skip malformed line
    }
  }
  return containers;
}

export function parseDockerImagesJsonLines(output: string): DockerImageInfo[] {
  const images: DockerImageInfo[] = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const item = JSON.parse(trimmed) as {
        Repository?: string;
        Tag?: string;
        ID?: string;
        Size?: string;
      };
      images.push({
        repository: String(item.Repository ?? '<none>'),
        tag: String(item.Tag ?? '<none>'),
        id: String(item.ID ?? '').slice(0, 12),
        size: String(item.Size ?? '0B'),
      });
    } catch {
      // Skip malformed line
    }
  }
  return images;
}

export async function listSystemServices(): Promise<{
  platform: string;
  canControl: boolean;
  services: ServiceEntry[];
  note?: string;
}> {
  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    try {
      const { stdout } = await execFileAsync(
        psBin,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Service | Select-Object Name,DisplayName,@{N='Status';E={[string]$_.State}},@{N='StartType';E={[string]$_.StartMode}} | ConvertTo-Json -Compress",
        ],
        execOpts({ maxBuffer: 2 * 1024 * 1024 })
      );
      const parsed = JSON.parse(stdout || '[]');
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const statusMap: Record<number, ServiceEntry['status']> = {
        1: 'Stopped',
        4: 'Running',
        7: 'Paused',
      };
      const startTypeMap: Record<string, string> = {
        Auto: 'Automatic',
        Manual: 'Manual',
        Disabled: 'Disabled',
        '2': 'Automatic',
        '3': 'Manual',
        '4': 'Disabled',
      };
      const services: ServiceEntry[] = arr
        .filter((s) => s && typeof s.Name === 'string')
        .map((s) => {
          const rawStart = String(s.StartType ?? 'Manual');
          return {
            name: String(s.Name),
            displayName: String(s.DisplayName ?? s.Name),
            status:
              typeof s.Status === 'number'
                ? statusMap[s.Status] ?? 'Unknown'
                : (String(s.Status) as ServiceEntry['status']) || 'Unknown',
            startType: startTypeMap[rawStart] ?? rawStart,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
      return { platform: 'win32', canControl: true, services };
    } catch {
      return {
        platform: 'win32',
        canControl: false,
        services: [],
        note: 'Unable to query Windows services. Run MoneyDeck service with appropriate local privileges.',
      };
    }
  }

  // Linux preview host: inspect systemd if present, else return live processes / MoneyDeck runtime
  try {
    const { stdout } = await execFileAsync(
      'systemctl',
      ['list-units', '--type=service', '--no-pager', '--no-legend', '--plain'],
      EXEC_OPTS
    );
    const services: ServiceEntry[] = stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(0, 40)
      .map((line) => {
        const cols = line.trim().split(/\s+/);
        const name = (cols[0] ?? 'service').replace(/\.service$/, '');
        const sub = cols[3] ?? 'unknown';
        return {
          name,
          displayName: cols.slice(4).join(' ') || name,
          status: sub === 'running' ? 'Running' : sub === 'dead' ? 'Stopped' : 'Unknown',
          startType: cols[1] ?? 'loaded',
        };
      });
    return {
      platform: process.platform,
      canControl: false,
      services,
      note: 'Read-only Linux preview host. Windows service control (W3SVC, MoneyDeckNode, Docker, Ollama) activates natively on your Windows PC.',
    };
  } catch {
    return {
      platform: process.platform,
      canControl: false,
      services: [],
      note: 'No systemd service manager detected on this host. Full Windows services (Get-Service) activate automatically on Windows.',
    };
  }
}

export async function controlSystemService(
  serviceName: string,
  action: 'start' | 'stop' | 'restart'
): Promise<{ ok: boolean; message: string }> {
  if (!isSafeServiceName(serviceName)) {
    return { ok: false, message: 'Invalid service name format.' };
  }
  if (process.platform !== 'win32') {
    return {
      ok: false,
      message: `Service ${action} for "${serviceName}" requires running MoneyDeck locally on Windows.`,
    };
  }
  const cmdlet =
    action === 'start' ? 'Start-Service' : action === 'stop' ? 'Stop-Service' : 'Restart-Service';
  const psBin = resolveWindowsBinary('powershell');
  try {
    await execFileAsync(
      psBin,
      ['-NoProfile', '-NonInteractive', '-Command', `${cmdlet} -Name '${serviceName}' -ErrorAction Stop`],
      execOpts()
    );
    return { ok: true, message: `Service "${serviceName}" ${action} command completed.` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Service control failed.';
    return { ok: false, message: msg };
  }
}

export async function listListeningPorts(): Promise<{
  ports: ListeningPortEntry[];
  note?: string;
}> {
  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    try {
      const { stdout } = await execFileAsync(
        psBin,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object -First 60 LocalAddress,LocalPort,OwningProcess,State | ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; [PSCustomObject]@{ LocalAddress=[string]$_.LocalAddress; LocalPort=[int]$_.LocalPort; OwningProcess=[int]$_.OwningProcess; ProcessName=if($p){[string]$p.ProcessName}else{"PID $($_.OwningProcess)"} } } | ConvertTo-Json -Compress',
        ],
        execOpts()
      );
      const parsed = JSON.parse(stdout || '[]');
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const ports: ListeningPortEntry[] = arr
        .filter((p) => p && typeof p.LocalPort === 'number')
        .map((p) => ({
          protocol: 'TCP',
          localAddress: String(p.LocalAddress ?? '0.0.0.0'),
          port: Number(p.LocalPort),
          pid: typeof p.OwningProcess === 'number' ? p.OwningProcess : null,
          processName: String(p.ProcessName || `PID ${p.OwningProcess ?? '?'}`),
          state: 'LISTEN',
        }))
        .sort((a, b) => a.port - b.port);
      return { ports };
    } catch {
      return { ports: [], note: 'Unable to inspect Windows TCP listeners.' };
    }
  }

  try {
    const { stdout } = await execFileAsync('ss', ['-tlnp'], EXEC_OPTS);
    const ports = parseLinuxSsOutput(stdout);
    if (ports.length > 0) return { ports };
  } catch {
    // Fallback to /proc/net/tcp
  }

  try {
    if (fs.existsSync('/proc/net/tcp')) {
      const tcp = fs.readFileSync('/proc/net/tcp', 'utf8');
      const ports = parseProcNetTcp(tcp);
      return { ports };
    }
  } catch {
    // Ignore
  }

  return {
    ports: [
      {
        protocol: 'TCP',
        localAddress: '127.0.0.1',
        port: Number(process.env.PORT ?? 3000),
        pid: process.pid,
        processName: 'node (MoneyDeck)',
        state: 'LISTEN',
      },
    ],
  };
}

export async function getGitStatus(workspaceRoot: string): Promise<GitStatusSummary> {
  const cwd = path.resolve(workspaceRoot);
  const gitBin = resolveWindowsBinary('git');
  const opts = execOpts({ cwd });
  try {
    await execFileAsync(gitBin, ['rev-parse', '--is-inside-work-tree'], opts);
  } catch {
    return {
      isGitRepo: false,
      branch: '',
      upstream: null,
      ahead: 0,
      behind: 0,
      files: [],
      recentCommits: [],
      branches: [],
      note: `Workspace (${cwd}) is not currently initialized as a Git repository.`,
    };
  }

  const [branchRes, statusRes, logRes, branchesRes] = await Promise.all([
    execFileAsync(gitBin, ['rev-parse', '--abbrev-ref', 'HEAD'], opts).catch(() => ({
      stdout: 'HEAD',
    })),
    execFileAsync(gitBin, ['status', '--porcelain=v1'], opts).catch(() => ({
      stdout: '',
    })),
    execFileAsync(gitBin, ['log', '-n', '8', '--pretty=format:%h|%s|%an|%cr'], opts).catch(() => ({
      stdout: '',
    })),
    execFileAsync(gitBin, ['branch', '--format=%(refname:short)'], opts).catch(() => ({
      stdout: '',
    })),
  ]);

  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  try {
    const up = await execFileAsync(
      gitBin,
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
      opts
    );
    upstream = up.stdout.trim() || null;
    if (upstream) {
      const ab = await execFileAsync(gitBin, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'], opts);
      const [a, b] = ab.stdout.trim().split(/\s+/).map(Number);
      ahead = Number.isFinite(a) ? a : 0;
      behind = Number.isFinite(b) ? b : 0;
    }
  } catch {
    // No upstream configured
  }

  const recentCommits = logRes.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [hash, subject, author, date] = line.split('|');
      return {
        hash: hash ?? '',
        subject: subject ?? '',
        author: author ?? '',
        date: date ?? '',
      };
    });

  const branches = branchesRes.stdout
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  return {
    isGitRepo: true,
    branch: branchRes.stdout.trim() || 'main',
    upstream,
    ahead,
    behind,
    files: parseGitPorcelainV1(statusRes.stdout),
    recentCommits,
    branches,
  };
}

export async function getGitDiff(
  workspaceRoot: string,
  filePath?: string,
  staged?: boolean
): Promise<string> {
  const cwd = path.resolve(workspaceRoot);
  const args = ['diff', '--no-color'];
  if (staged) args.push('--cached');
  if (filePath && filePath.trim()) {
    const safe = isSafeGitRelPath(cwd, filePath);
    if (!safe) {
      throw new Error('File path must stay inside the confined workspace root.');
    }
    args.push('--', safe);
  }
  const { stdout } = await execFileAsync(resolveWindowsBinary('git'), args, execOpts({ cwd }));
  return stdout.slice(0, 40_000);
}

export async function runGitAction(
  workspaceRoot: string,
  params: {
    action: 'stage' | 'unstage' | 'stage-all' | 'commit' | 'checkout' | 'pull' | 'push';
    filePath?: string;
    message?: string;
    branch?: string;
  }
): Promise<{ ok: boolean; output: string }> {
  const cwd = path.resolve(workspaceRoot);
  let args: string[] = [];

  if (params.action === 'stage') {
    const safe = isSafeGitRelPath(cwd, params.filePath ?? '');
    if (!safe) return { ok: false, output: 'Invalid file path.' };
    args = ['add', '--', safe];
  } else if (params.action === 'unstage') {
    const safe = isSafeGitRelPath(cwd, params.filePath ?? '');
    if (!safe) return { ok: false, output: 'Invalid file path.' };
    args = ['reset', 'HEAD', '--', safe];
  } else if (params.action === 'stage-all') {
    args = ['add', '-A'];
  } else if (params.action === 'commit') {
    const msg = (params.message ?? '').trim();
    if (!msg || msg.length > 500) {
      return { ok: false, output: 'Commit message must be between 1 and 500 characters.' };
    }
    args = ['commit', '-m', msg];
  } else if (params.action === 'checkout') {
    const branch = (params.branch ?? '').trim();
    if (!isSafeGitBranch(branch)) {
      return { ok: false, output: 'Invalid branch name.' };
    }
    args = ['checkout', branch];
  } else if (params.action === 'pull') {
    args = ['pull', '--ff-only'];
  } else if (params.action === 'push') {
    args = ['push'];
  } else {
    return { ok: false, output: 'Unsupported git action.' };
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      resolveWindowsBinary('git'),
      args,
      execOpts({ cwd })
    );
    return {
      ok: true,
      output: [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') || `git ${params.action} succeeded.`,
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: [e.stderr?.trim(), e.stdout?.trim(), e.message].filter(Boolean)[0] ?? 'Git command failed.',
    };
  }
}

export async function getDockerOverview(): Promise<DockerOverview> {
  const dockerBin = resolveWindowsBinary('docker');
  const opts = execOpts();
  try {
    const verRes = await execFileAsync(
      dockerBin,
      ['version', '--format', '{{.Server.Version}}'],
      opts
    );
    const [psRes, imgRes, dfRes] = await Promise.all([
      execFileAsync(dockerBin, ['ps', '-a', '--format', '{{json .}}'], opts).catch(() => ({
        stdout: '',
      })),
      execFileAsync(dockerBin, ['images', '--format', '{{json .}}'], opts).catch(() => ({
        stdout: '',
      })),
      execFileAsync(
        dockerBin,
        ['system', 'df', '--format', '{{.Type}}: {{.TotalCount}} ({{.Size}})'],
        opts
      ).catch(() => ({ stdout: '' })),
    ]);

    return {
      available: true,
      version: verRes.stdout.trim() || 'detected',
      containers: parseDockerPsJsonLines(psRes.stdout),
      images: parseDockerImagesJsonLines(imgRes.stdout).slice(0, 30),
      diskUsageSummary: dfRes.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .join(' · '),
    };
  } catch {
    return {
      available: false,
      containers: [],
      images: [],
      note: 'Docker Engine is not reachable on this host. Start Docker Desktop on your Windows PC to manage containers, images, and live logs.',
    };
  }
}

export async function getDockerLogs(containerRef: string, tail = 80): Promise<{
  ok: boolean;
  logs: string;
}> {
  if (!isSafeContainerRef(containerRef)) {
    return { ok: false, logs: 'Invalid container ID or name.' };
  }
  const safeTail = Math.max(10, Math.min(300, Math.floor(tail)));
  try {
    const { stdout, stderr } = await execFileAsync(
      resolveWindowsBinary('docker'),
      ['logs', '--tail', String(safeTail), containerRef.trim()],
      execOpts()
    );
    return {
      ok: true,
      logs: [stdout, stderr].filter(Boolean).join('\n').slice(-20_000) || '(no log output)',
    };
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string };
    return { ok: false, logs: e.stderr?.trim() || e.message || 'Unable to read container logs.' };
  }
}

export async function runDockerAction(
  containerRef: string,
  action: 'start' | 'stop' | 'restart'
): Promise<{ ok: boolean; message: string }> {
  if (!isSafeContainerRef(containerRef)) {
    return { ok: false, message: 'Invalid container ID or name.' };
  }
  try {
    await execFileAsync(resolveWindowsBinary('docker'), [action, containerRef.trim()], execOpts());
    return { ok: true, message: `Container "${containerRef}" ${action} succeeded.` };
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string };
    return { ok: false, message: e.stderr?.trim() || e.message || `docker ${action} failed.` };
  }
}

export async function killHostProcessByPid(pid: number): Promise<{ ok: boolean; message: string }> {
  if (!Number.isInteger(pid) || pid <= 4 || pid > 4_194_304) {
    return { ok: false, message: 'Invalid or protected system PID.' };
  }
  if (pid === process.pid || pid === process.ppid) {
    return { ok: false, message: 'Cannot terminate the active MoneyDeck server process.' };
  }
  try {
    if (process.platform === 'win32') {
      await execFileAsync(resolveWindowsBinary('taskkill'), ['/PID', String(pid), '/F'], execOpts());
    } else {
      process.kill(pid, 'SIGTERM');
    }
    return { ok: true, message: `Terminated process PID ${pid}.` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to terminate PID ${pid}.`,
    };
  }
}

export async function getDockerStats(): Promise<{ stats: DockerContainerStat[]; note?: string }> {
  try {
    const { stdout } = await execFileAsync(
      resolveWindowsBinary('docker'),
      ['stats', '--no-stream', '--format', '{{json .}}'],
      execOpts({ timeout: 8000 })
    );
    const stats: DockerContainerStat[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const item = JSON.parse(trimmed) as Record<string, unknown>;
        stats.push({
          name: String(item.Name ?? 'unknown'),
          cpuPct: String(item.CPUPerc ?? '0%'),
          memUsage: String(item.MemUsage ?? '0B / 0B'),
          memPct: String(item.MemPerc ?? '0%'),
          netIo: String(item.NetIO ?? '0B / 0B'),
        });
      } catch {
        // skip
      }
    }
    return { stats };
  } catch {
    return { stats: [], note: 'Docker stats unavailable (Docker Engine stopped or no running containers).' };
  }
}

export async function runDockerComposeAction(
  workspaceRoot: string,
  action: 'up' | 'down' | 'restart'
): Promise<{ ok: boolean; output: string }> {
  const cwd = path.resolve(workspaceRoot);
  const composeFiles = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'];
  const found = composeFiles.some((f) => fs.existsSync(path.join(cwd, f)));
  if (!found) {
    return {
      ok: false,
      output: `No docker-compose.yml or compose.yml found in workspace root (${cwd}).`,
    };
  }
  const args = action === 'up' ? ['compose', 'up', '-d'] : ['compose', action];
  try {
    const { stdout, stderr } = await execFileAsync(
      resolveWindowsBinary('docker'),
      args,
      execOpts({ cwd, timeout: 45_000 })
    );
    return {
      ok: true,
      output: [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') || `docker compose ${action} completed.`,
    };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    return {
      ok: false,
      output: [e.stderr?.trim(), e.stdout?.trim(), e.message].filter(Boolean)[0] || `docker compose ${action} failed.`,
    };
  }
}

export function spawnDockerLogsStream(
  containerRef: string,
  tail: number,
  onLine: (line: string) => void,
  onClose: () => void
): { stop: () => void } | { error: string } {
  if (!isSafeContainerRef(containerRef)) {
    return { error: 'Invalid container ID or name.' };
  }
  const safeTail = Math.max(10, Math.min(200, Math.floor(tail)));
  const child = spawn(
    resolveWindowsBinary('docker'),
    ['logs', '-f', '--tail', String(safeTail), containerRef.trim()],
    { windowsHide: true, env: buildWindowsAugmentedEnv() }
  );
  const emitLines = (chunk: Buffer) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/)) {
      if (line.length > 0) onLine(line);
    }
  };
  child.stdout?.on('data', emitLines);
  child.stderr?.on('data', emitLines);
  child.on('error', (err) => {
    onLine(`[stream error] ${err.message}`);
    onClose();
  });
  child.on('close', onClose);
  return {
    stop: () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    },
  };
}
