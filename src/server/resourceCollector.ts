import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import type {
  CoreUsage,
  DiskVolumeTelemetry,
  GpuTelemetry,
  NetworkInterfaceSummary,
  ProcessSnapshot,
  ResourceSnapshot,
} from '../types/moneydeck.ts';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

export interface CpuTickSample {
  idle: number;
  total: number;
  speed: number;
}

export function captureCpuTicks(): CpuTickSample[] {
  return os.cpus().map((cpu) => {
    const t = cpu.times;
    const total = t.user + t.nice + t.sys + t.irq + t.idle;
    return { idle: t.idle, total, speed: cpu.speed };
  });
}

export function calculateCpuUsageFromTicks(
  prev: CpuTickSample[] | null,
  curr: CpuTickSample[]
): { totalPct: number; cores: CoreUsage[] } {
  if (!prev || prev.length !== curr.length) {
    // First sample: derive baseline from cumulative ticks
    const cores: CoreUsage[] = curr.map((c, idx) => {
      const busy = Math.max(0, c.total - c.idle);
      const pct = c.total > 0 ? Math.min(100, Math.max(0, Math.round((busy / c.total) * 100))) : 0;
      return { core: idx, usagePct: pct, speedMhz: c.speed };
    });
    const avg =
      cores.length > 0
        ? Math.round(cores.reduce((sum, item) => sum + item.usagePct, 0) / cores.length)
        : 0;
    return { totalPct: avg, cores };
  }

  let totalBusyDelta = 0;
  let totalAllDelta = 0;
  const cores: CoreUsage[] = curr.map((c, idx) => {
    const p = prev[idx];
    const totalDelta = Math.max(0, c.total - p.total);
    const idleDelta = Math.max(0, c.idle - p.idle);
    const busyDelta = Math.max(0, totalDelta - idleDelta);
    totalBusyDelta += busyDelta;
    totalAllDelta += totalDelta;
    const pct =
      totalDelta > 0 ? Math.min(100, Math.max(0, Math.round((busyDelta / totalDelta) * 100))) : 0;
    return { core: idx, usagePct: pct, speedMhz: c.speed };
  });

  const totalPct =
    totalAllDelta > 0
      ? Math.min(100, Math.max(0, Math.round((totalBusyDelta / totalAllDelta) * 100)))
      : 0;

  return { totalPct, cores };
}

export function parseLinuxProcNetDev(content: string): { rxBytes: number; txBytes: number } {
  let rxBytes = 0;
  let txBytes = 0;
  const lines = content.split('\n').slice(2);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes(':')) continue;
    const [ifaceRaw, rest] = trimmed.split(':');
    const iface = ifaceRaw.trim();
    if (iface === 'lo') continue;
    const cols = rest.trim().split(/\s+/);
    if (cols.length >= 9) {
      const rx = Number(cols[0]);
      const tx = Number(cols[8]);
      if (Number.isFinite(rx)) rxBytes += rx;
      if (Number.isFinite(tx)) txBytes += tx;
    }
  }
  return { rxBytes, txBytes };
}

export function calculateNetworkRates(
  prev: { rxBytes: number; txBytes: number; ts: number } | null,
  curr: { rxBytes: number; txBytes: number; ts: number }
): { rxBytesPerSec: number; txBytesPerSec: number } {
  if (!prev) return { rxBytesPerSec: 0, txBytesPerSec: 0 };
  const elapsedSec = (curr.ts - prev.ts) / 1000;
  if (elapsedSec <= 0.05) return { rxBytesPerSec: 0, txBytesPerSec: 0 };
  const rxDelta = Math.max(0, curr.rxBytes - prev.rxBytes);
  const txDelta = Math.max(0, curr.txBytes - prev.txBytes);
  return {
    rxBytesPerSec: Math.round(rxDelta / elapsedSec),
    txBytesPerSec: Math.round(txDelta / elapsedSec),
  };
}

export function parseDfPosixOutput(
  stdout: string,
  workspaceRoot: string
): DiskVolumeTelemetry[] {
  const lines = stdout.trim().split('\n').slice(1);
  const seenMounts = new Set<string>();
  const disks: DiskVolumeTelemetry[] = [];

  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6) continue;
    const fsName = parts[0];
    const totalKb = Number(parts[1]);
    const usedKb = Number(parts[2]);
    const availKb = Number(parts[3]);
    const mount = parts.slice(5).join(' ');

    if (!Number.isFinite(totalKb) || totalKb <= 0) continue;
    if (fsName === 'tmpfs' || fsName === 'devtmpfs' || fsName === 'shm' || mount.startsWith('/proc') || mount.startsWith('/sys')) {
      continue;
    }
    if (seenMounts.has(mount)) continue;
    seenMounts.add(mount);

    const totalGb = Number((totalKb / (1024 * 1024)).toFixed(1));
    const usedGb = Number((usedKb / (1024 * 1024)).toFixed(1));
    const freeGb = Number((availKb / (1024 * 1024)).toFixed(1));
    const usedPct = totalKb > 0 ? Math.min(100, Math.max(0, Math.round((usedKb / totalKb) * 100))) : 0;

    disks.push({
      mount,
      label: fsName.length > 22 ? `${fsName.slice(0, 19)}...` : fsName,
      totalGb,
      usedGb,
      freeGb,
      usedPct,
      isWorkspaceDrive: workspaceRoot === mount || workspaceRoot.startsWith(mount === '/' ? '/' : `${mount}/`),
    });
  }

  return disks.slice(0, 8);
}

export function parseNvidiaSmiCsv(stdout: string): GpuTelemetry | null {
  const firstLine = stdout.trim().split('\n')[0]?.trim();
  if (!firstLine) return null;
  const cols = firstLine.split(',').map((s) => s.trim());
  if (cols.length < 4) return null;
  const name = cols[0] || 'NVIDIA GPU';
  const util = Number(cols[1]);
  const memUsed = Number(cols[2]);
  const memTotal = Number(cols[3]);
  const temp = cols[4] !== undefined ? Number(cols[4]) : NaN;
  const power = cols[5] !== undefined ? Number(cols[5]) : NaN;

  const utilizationPct = Number.isFinite(util) ? Math.min(100, Math.max(0, Math.round(util))) : 0;
  const memoryUsedMb = Number.isFinite(memUsed) ? Math.max(0, Math.round(memUsed)) : 0;
  const memoryTotalMb = Number.isFinite(memTotal) ? Math.max(0, Math.round(memTotal)) : 0;
  const memoryUsedPct =
    memoryTotalMb > 0 ? Math.min(100, Math.max(0, Math.round((memoryUsedMb / memoryTotalMb) * 100))) : 0;

  return {
    available: true,
    source: 'nvidia-smi',
    name,
    utilizationPct,
    memoryUsedMb,
    memoryTotalMb,
    memoryUsedPct,
    temperatureC: Number.isFinite(temp) ? Math.round(temp) : null,
    powerWatts: Number.isFinite(power) ? Number(power.toFixed(1)) : null,
  };
}

function getNetworkInterfacesSummary(): NetworkInterfaceSummary[] {
  const ifaces = os.networkInterfaces();
  const list: NetworkInterfaceSummary[] = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4') {
        list.push({
          name,
          address: addr.address,
          family: addr.family,
          internal: addr.internal,
        });
      }
    }
  }
  return list.slice(0, 6);
}

// Stateful rolling telemetry cache to keep 1s polling sub-millisecond
let lastCpuTicks: CpuTickSample[] | null = null;
let lastNetSample: { rxBytes: number; txBytes: number; ts: number } | null = null;
let lastNetBytes: { rxBytes: number; txBytes: number } = { rxBytes: 0, txBytes: 0 };

let slowCache: {
  ts: number;
  gpu: GpuTelemetry;
  disks: DiskVolumeTelemetry[];
  topProcesses: ProcessSnapshot[];
} | null = null;

let slowRefreshInFlight = false;

async function safeExec(file: string, args: string[], timeoutMs = 2500): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(file, args, {
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      windowsHide: true,
      env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
    });
    return stdout;
  } catch {
    return null;
  }
}

export interface Win32VideoControllerEntry {
  Name?: string;
  DriverVersion?: string;
  AdapterRAM?: number;
  PNPDeviceID?: string;
}

export function selectPreferredWin32VideoController(
  adapters: Win32VideoControllerEntry[]
): Win32VideoControllerEntry | null {
  if (!Array.isArray(adapters) || adapters.length === 0) return null;
  const scoreAdapter = (a: Win32VideoControllerEntry): number => {
    const name = String(a?.Name || '').toLowerCase();
    const pnp = String(a?.PNPDeviceID || '').toUpperCase();
    if (!name) return -100;
    if (/microsoft basic|remote display|parsec|virtual|meta|iddcx/i.test(name)) return -50;
    if (name.includes('nvidia') || pnp.includes('VEN_10DE')) return 400;
    if (name.includes('amd') || name.includes('radeon') || pnp.includes('VEN_1002')) return 300;
    if (name.includes('intel') || pnp.includes('VEN_8086')) return 150;
    return 50;
  };
  const ranked = [...adapters]
    .map((adapter) => ({ adapter, score: scoreAdapter(adapter) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.adapter ?? null;
}

async function collectGpuTelemetry(): Promise<GpuTelemetry> {
  const nvidiaBin = resolveWindowsBinary('nvidia-smi');
  const nvidiaOut = await safeExec(nvidiaBin, [
    '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw',
    '--format=csv,noheader,nounits',
  ]);
  if (nvidiaOut) {
    const parsed = parseNvidiaSmiCsv(nvidiaOut);
    if (parsed) return parsed;
  }

  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    // Query ALL Win32_VideoController instances and prioritize discrete GPU (NVIDIA/AMD) over integrated Intel
    const psScript = [
      '$ErrorActionPreference = "SilentlyContinue";',
      '$gpus = @(Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, PNPDeviceID);',
      '$util = 0;',
      'try { $s = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object { $_.Name -like "*engtype_3D*" }; if ($s) { $util = [math]::Round(($s | Measure-Object UtilizationPercentage -Sum).Sum) } } catch {}',
      '[PSCustomObject]@{ gpus = $gpus; util = [math]::Min(100, [math]::Max(0, $util)) } | ConvertTo-Json -Compress -Depth 3',
    ].join(' ');
    const winOut = await safeExec(psBin, ['-NoProfile', '-NonInteractive', '-Command', psScript], 3500);
    if (winOut) {
      try {
        const parsed = JSON.parse(winOut.trim()) as {
          gpus?: Win32VideoControllerEntry[] | Win32VideoControllerEntry;
          util?: number;
        };
        const rawList = Array.isArray(parsed.gpus)
          ? parsed.gpus
          : parsed.gpus
            ? [parsed.gpus]
            : [];
        const chosen = selectPreferredWin32VideoController(rawList);
        if (chosen?.Name) {
          const ramBytes =
            typeof chosen.AdapterRAM === 'number' && chosen.AdapterRAM > 0 ? chosen.AdapterRAM : 0;
          const totalMb = ramBytes > 0 ? Math.round(ramBytes / (1024 * 1024)) : 0;
          const allNames = rawList
            .map((g) => String(g.Name || '').trim())
            .filter((n) => n && !/microsoft basic/i.test(n));
          const displayName =
            allNames.length > 1
              ? `${chosen.Name} (+${allNames.length - 1} iGPU/Adapter)`
              : String(chosen.Name);
          return {
            available: true,
            source: 'windows-counter',
            name: displayName,
            utilizationPct: typeof parsed.util === 'number' ? Math.min(100, Math.max(0, parsed.util)) : 0,
            memoryUsedMb: 0,
            memoryTotalMb: totalMb,
            memoryUsedPct: 0,
            temperatureC: null,
            powerWatts: null,
            note: 'Measured via Windows CIM GPU 3D Engine counter',
          };
        }
      } catch {
        // Fall through
      }
    }
  }

  return {
    available: false,
    source: 'none',
    name: process.platform === 'win32' ? 'No Supported GPU Sensor Detected' : 'No Physical GPU Detected',
    utilizationPct: 0,
    memoryUsedMb: 0,
    memoryTotalMb: 0,
    memoryUsedPct: 0,
    temperatureC: null,
    powerWatts: null,
    note:
      process.platform === 'win32'
        ? 'Install NVIDIA drivers (nvidia-smi) or enable Windows GPU counters.'
        : 'Live GPU load, VRAM, temp, and wattage activate automatically on your local Windows PC.',
  };
}

async function collectDiskTelemetry(workspaceRoot: string): Promise<DiskVolumeTelemetry[]> {
  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    const psScript =
      'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { [PSCustomObject]@{ mount = $_.DeviceID; label = $_.VolumeName; totalGb = [math]::Round($_.Size / 1GB, 1); freeGb = [math]::Round($_.FreeSpace / 1GB, 1) } } | ConvertTo-Json -Compress';
    const out = await safeExec(psBin, ['-NoProfile', '-NonInteractive', '-Command', psScript], 3000);
    if (out && out.trim()) {
      try {
        const raw = JSON.parse(out.trim());
        const arr = Array.isArray(raw) ? raw : [raw];
        const wsDrive = workspaceRoot.slice(0, 2).toUpperCase();
        return arr
          .filter((d) => d && typeof d.totalGb === 'number' && d.totalGb > 0)
          .map((d) => {
            const mount = String(d.mount ?? '');
            const totalGb = Number(d.totalGb);
            const freeGb = Number(d.freeGb ?? 0);
            const usedGb = Number(Math.max(0, totalGb - freeGb).toFixed(1));
            const usedPct = totalGb > 0 ? Math.min(100, Math.max(0, Math.round((usedGb / totalGb) * 100))) : 0;
            return {
              mount,
              label: d.label ? String(d.label) : 'Local Disk',
              totalGb,
              usedGb,
              freeGb,
              usedPct,
              isWorkspaceDrive: mount.toUpperCase() === wsDrive,
            };
          });
      } catch {
        // Fall through
      }
    }
    return [];
  }

  const dfOut = await safeExec('df', ['-kP']);
  const parsedDisks = dfOut ? parseDfPosixOutput(dfOut, workspaceRoot) : [];
  if (parsedDisks.length > 0) return parsedDisks;

  try {
    const stat = fs.statfsSync(workspaceRoot);
    const blockSize = Number(stat.bsize || 4096);
    const totalBytes = Number(stat.blocks) * blockSize;
    const freeBytes = Number(stat.bavail) * blockSize;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const totalGb = Number((totalBytes / 1024 ** 3).toFixed(1));
    const freeGb = Number((freeBytes / 1024 ** 3).toFixed(1));
    const usedGb = Number((usedBytes / 1024 ** 3).toFixed(1));
    const usedPct = totalGb > 0 ? Math.min(100, Math.max(0, Math.round((usedGb / totalGb) * 100))) : 0;
    if (totalGb > 0) {
      return [
        {
          mount: workspaceRoot,
          label: 'Workspace Volume',
          totalGb,
          usedGb,
          freeGb,
          usedPct,
          isWorkspaceDrive: true,
        },
      ];
    }
  } catch {
    // Ignore statfs fallback error
  }
  return [];
}

async function collectTopProcesses(): Promise<ProcessSnapshot[]> {
  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    const psScript = [
      '$ErrorActionPreference = "SilentlyContinue";',
      '$cores = [math]::Max(1, [Environment]::ProcessorCount);',
      '$perf = @{};',
      'try { Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -gt 0 } | ForEach-Object { $perf[[int]$_.IDProcess] = [math]::Round(($_.PercentProcessorTime / $cores), 1) } } catch {}',
      'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 12 | ForEach-Object { $c = if ($perf.ContainsKey($_.Id)) { [double]$perf[$_.Id] } else { 0 }; [PSCustomObject]@{ pid = $_.Id; name = $_.ProcessName; cpuPct = [math]::Min(100, $c); memoryMb = [math]::Round($_.WorkingSet64 / 1MB, 1) } } | ConvertTo-Json -Compress',
    ].join(' ');
    const out = await safeExec(psBin, ['-NoProfile', '-NonInteractive', '-Command', psScript], 3200);
    if (out && out.trim()) {
      try {
        const raw = JSON.parse(out.trim());
        const arr = Array.isArray(raw) ? raw : [raw];
        return arr.map((p) => ({
          pid: Number(p.pid ?? 0),
          name: String(p.name ?? 'process'),
          cpuPct: Number(p.cpuPct ?? 0),
          memoryMb: Number(p.memoryMb ?? 0),
        }));
      } catch {
        return [];
      }
    }
    return [];
  }

  const psOut = await safeExec('ps', ['-eo', 'pid,pcpu,rss,comm', '--sort=-rss']);
  if (!psOut) return [];
  const lines = psOut.trim().split('\n').slice(1, 13);
  const procs: ProcessSnapshot[] = [];
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const pid = Number(parts[0]);
    const cpuPct = Number(parts[1]);
    const rssKb = Number(parts[2]);
    const name = parts.slice(3).join(' ');
    if (!Number.isFinite(pid)) continue;
    procs.push({
      pid,
      name,
      cpuPct: Number.isFinite(cpuPct) ? Number(cpuPct.toFixed(1)) : 0,
      memoryMb: Number.isFinite(rssKb) ? Number((rssKb / 1024).toFixed(1)) : 0,
    });
  }
  return procs;
}

async function collectNetworkBytes(): Promise<{ rxBytes: number; txBytes: number }> {
  if (process.platform === 'linux') {
    try {
      const content = fs.readFileSync('/proc/net/dev', 'utf8');
      return parseLinuxProcNetDev(content);
    } catch {
      return { rxBytes: 0, txBytes: 0 };
    }
  }

  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    const psScript =
      '$s = Get-NetAdapterStatistics -ErrorAction SilentlyContinue; [PSCustomObject]@{ rx = ($s | Measure-Object ReceivedBytes -Sum).Sum; tx = ($s | Measure-Object SentBytes -Sum).Sum } | ConvertTo-Json -Compress';
    const out = await safeExec(psBin, ['-NoProfile', '-NonInteractive', '-Command', psScript], 2500);
    if (out && out.trim()) {
      try {
        const parsed = JSON.parse(out.trim()) as { rx?: number; tx?: number };
        return {
          rxBytes: Number(parsed.rx ?? 0) || 0,
          txBytes: Number(parsed.tx ?? 0) || 0,
        };
      } catch {
        return { rxBytes: 0, txBytes: 0 };
      }
    }
  }

  return { rxBytes: 0, txBytes: 0 };
}

async function refreshSlowCache(workspaceRoot: string): Promise<void> {
  if (slowRefreshInFlight) return;
  slowRefreshInFlight = true;
  try {
    const [gpu, disks, topProcesses, winNet] = await Promise.all([
      collectGpuTelemetry(),
      collectDiskTelemetry(workspaceRoot),
      collectTopProcesses(),
      process.platform === 'win32' ? collectNetworkBytes() : Promise.resolve(null),
    ]);
    if (winNet) {
      lastNetBytes = winNet;
    }
    slowCache = { ts: Date.now(), gpu, disks, topProcesses };
  } finally {
    slowRefreshInFlight = false;
  }
}

export async function collectResourceSnapshot(
  workspaceRoot: string,
  options?: { forceFreshSlow?: boolean }
): Promise<ResourceSnapshot> {
  const now = Date.now();
  const currTicks = captureCpuTicks();
  const cpuUsage = calculateCpuUsageFromTicks(lastCpuTicks, currTicks);
  lastCpuTicks = currTicks;

  if (process.platform === 'linux') {
    lastNetBytes = await collectNetworkBytes();
  } else if (!slowCache) {
    lastNetBytes = await collectNetworkBytes();
  }

  const currNet = { ...lastNetBytes, ts: now };
  const netRates = calculateNetworkRates(lastNetSample, currNet);
  lastNetSample = currNet;

  if (!slowCache || options?.forceFreshSlow) {
    await refreshSlowCache(workspaceRoot);
  } else if (now - slowCache.ts > 1500) {
    // Non-blocking background refresh so fast ticks never stall
    void refreshSlowCache(workspaceRoot);
  }

  const activeSlow = slowCache ?? {
    ts: now,
    gpu: {
      available: false,
      source: 'none' as const,
      name: 'No Physical GPU Detected',
      utilizationPct: 0,
      memoryUsedMb: 0,
      memoryTotalMb: 0,
      memoryUsedPct: 0,
      temperatureC: null,
      powerWatts: null,
    },
    disks: [],
    topProcesses: [],
  };

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const usedPct = totalMem > 0 ? Math.min(100, Math.max(0, Math.round((usedMem / totalMem) * 100))) : 0;
  const memUsage = process.memoryUsage();
  const cpus = os.cpus();
  const load = os.loadavg();

  return {
    timestamp: new Date(now).toISOString(),
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    uptimeSeconds: Math.round(os.uptime()),
    cpu: {
      model: cpus[0]?.model ?? 'Local Processor',
      totalPct: cpuUsage.totalPct,
      loadAvg1m: Number((load[0] ?? 0).toFixed(2)),
      loadAvg5m: Number((load[1] ?? 0).toFixed(2)),
      loadAvg15m: Number((load[2] ?? 0).toFixed(2)),
      cores: cpuUsage.cores,
    },
    memory: {
      totalGb: Number((totalMem / 1024 ** 3).toFixed(2)),
      usedGb: Number((usedMem / 1024 ** 3).toFixed(2)),
      freeGb: Number((freeMem / 1024 ** 3).toFixed(2)),
      usedPct,
      processRssMb: Math.round(memUsage.rss / (1024 * 1024)),
      processHeapUsedMb: Math.round(memUsage.heapUsed / (1024 * 1024)),
    },
    gpu: activeSlow.gpu,
    disks: activeSlow.disks,
    network: {
      rxBytesPerSec: netRates.rxBytesPerSec,
      txBytesPerSec: netRates.txBytesPerSec,
      totalRxMb: Number((lastNetBytes.rxBytes / (1024 * 1024)).toFixed(1)),
      totalTxMb: Number((lastNetBytes.txBytes / (1024 * 1024)).toFixed(1)),
      interfaces: getNetworkInterfacesSummary(),
    },
    topProcesses: activeSlow.topProcesses,
  };
}

