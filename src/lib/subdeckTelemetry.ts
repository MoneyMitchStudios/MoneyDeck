import type {
  AdbOverview,
  AgentConfig,
  AiUsageTelemetry,
  ApiConnectionConfig,
  AppPermission,
  AuditEntry,
  ExecutionMode,
  NetworkRadarOverview,
  ReasoningPreset,
  ResourceSnapshot,
  SavedScript,
  ScheduledJob,
  ShellExecutionResult,
  SystemMetrics,
  WorkspaceProfile,
} from '../types/moneydeck';

export type SubdeckCanvasMode =
  | 'shell-wave'
  | 'disk-stack'
  | 'cron-dial'
  | 'ai-mesh'
  | 'agent-constellation'
  | 'process-bars'
  | 'vm-slices'
  | 'adb-bridge'
  | 'net-throughput'
  | 'audit-chain'
  | 'win-updates'
  | 'win-tweaker'
  | 'win-registry'
  | 'win-gaming'
  | 'runtime-pulse';

export interface SubdeckMetricBar {
  label: string;
  value: string;
  pct: number;
}

export type MatrixCellLevel = 'hot' | 'warm' | 'ok' | 'dim' | 'err' | 'idle';

export interface SubdeckMatrixCell {
  level: MatrixCellLevel;
  tooltip: string;
}

export interface SubdeckVisualModel {
  canvasMode: SubdeckCanvasMode;
  gaugePct: number;
  gaugeLabel: string;
  bars: SubdeckMetricBar[];
  matrixTitle: string;
  matrixRightTag: string;
  cells: SubdeckMatrixCell[];
  footerLeft: string;
  footerRight: string;
}

export interface SubdeckTelemetryInput {
  sectionId: string;
  systemMetrics: SystemMetrics | null;
  resourceSnap: ResourceSnapshot | null;
  executionMode: ExecutionMode;
  workspaces: WorkspaceProfile[];
  activeWorkspaceId: string;
  agents: AgentConfig[];
  scripts: SavedScript[];
  jobs: ScheduledJob[];
  apps: AppPermission[];
  auditEntries: AuditEntry[];
  connections: ApiConnectionConfig[];
  aiUsage: AiUsageTelemetry | null;
  commandHistory: ShellExecutionResult[];
  radarOverview: NetworkRadarOverview | null;
  adbOverview: AdbOverview | null;
  maskedHost: string;
  reasoningPreset?: ReasoningPreset;
  managedServersTotal?: number;
  managedServersOnline?: number;
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function formatRateCompact(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 B/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatCompactNum(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

function modeShortLabel(mode: ExecutionMode): string {
  if (mode === 'safe-allowlist') return 'SAFE';
  if (mode === 'approval-required') return 'APPROVAL';
  return 'FULL';
}

function pad32(cells: SubdeckMatrixCell[], idleTooltip: string): SubdeckMatrixCell[] {
  const out = cells.slice(0, 32);
  while (out.length < 32) {
    out.push({ level: 'idle', tooltip: idleTooltip });
  }
  return out;
}

export function buildSubdeckVisualModel(input: SubdeckTelemetryInput): SubdeckVisualModel {
  const {
    sectionId,
    systemMetrics,
    resourceSnap,
    executionMode,
    workspaces,
    activeWorkspaceId,
    agents,
    scripts,
    jobs,
    apps,
    auditEntries,
    connections,
    aiUsage,
    commandHistory,
    radarOverview,
    adbOverview,
    maskedHost,
    reasoningPreset = 'balanced',
    managedServersTotal = 0,
    managedServersOnline = 0,
  } = input;

  const cpuPct = clampPct(
    resourceSnap
      ? resourceSnap.cpu.totalPct
      : ((systemMetrics?.loadAvg1m ?? 0) / Math.max(1, systemMetrics?.cpuCount ?? 1)) * 100
  );
  const ramPct = clampPct(resourceSnap?.memory.usedPct ?? systemMetrics?.usedMemoryPct ?? 0);
  const cores = resourceSnap?.cpu.cores ?? [];
  const coreCount = cores.length || systemMetrics?.cpuCount || 0;
  const topProcs = resourceSnap?.topProcesses ?? [];
  const disks = resourceSnap?.disks ?? [];
  const primaryDisk = disks.find((d) => d.isWorkspaceDrive) ?? disks[0] ?? null;

  const activeWs = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null;
  const activeAgents = agents.filter((a) => a.active).length;
  const scopedApps = apps.filter((a) => a.accessLevel !== 'blocked').length;
  const enabledJobs = jobs.filter((j) => j.enabled).length;
  const enabledConns = connections.filter((c) => c.enabled).length;

  const policyScore =
    executionMode === 'safe-allowlist' ? 100 : executionMode === 'approval-required' ? 85 : 60;
  const modeShort = modeShortLabel(executionMode);

  switch (sectionId) {
    case 'workbench': {
      const totalCmds = commandHistory.length;
      const okCmds = commandHistory.filter((c) => c.exitCode === 0).length;
      const avgMs =
        totalCmds > 0
          ? Math.round(commandHistory.reduce((s, c) => s + (c.durationMs || 0), 0) / totalCmds)
          : 0;
      const okRate = totalCmds > 0 ? clampPct((okCmds / totalCmds) * 100) : policyScore;

      // Top 16 cells = recent shell executions (exit status); bottom 16 = real CPU cores + RAM allocation
      const cmdCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const entry = commandHistory[commandHistory.length - 1 - i];
        if (!entry) return { level: 'idle', tooltip: `Shell slot #${i + 1}: idle` };
        return {
          level: entry.exitCode === 0 ? 'ok' : 'err',
          tooltip: `exit ${entry.exitCode} · ${entry.durationMs}ms · ${entry.actor}`,
        };
      });
      const ramSlots = Math.round((ramPct / 100) * 16);
      const sysCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        if (i < cores.length) {
          const u = clampPct(cores[i].usagePct);
          return {
            level: u >= 75 ? 'hot' : u >= 35 ? 'warm' : u > 5 ? 'dim' : 'idle',
            tooltip: `CPU Core C${cores[i].core}: ${u}%`,
          };
        }
        const used = i < ramSlots;
        return {
          level: used ? 'warm' : 'idle',
          tooltip: used ? `Host RAM used (${ramPct}%)` : 'Host RAM free',
        };
      });

      return {
        canvasMode: 'shell-wave',
        gaugePct: okRate,
        gaugeLabel: totalCmds > 0 ? 'SHELL OK' : 'POLICY',
        bars: [
          { label: 'CMDS RUN', value: `${totalCmds}`, pct: clampPct(totalCmds * 10) },
          { label: 'AVG LATENCY', value: `${avgMs} ms`, pct: clampPct((avgMs / 1000) * 100) },
          { label: 'HOST CPU', value: `${cpuPct}%`, pct: cpuPct },
          { label: 'POLICY GATE', value: modeShort, pct: policyScore },
        ],
        matrixTitle: `EXECUTION PIPELINE (${totalCmds} RUNS)`,
        matrixRightTag: `GATE: ${modeShort}`,
        cells: [...cmdCells, ...sysCells],
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: `${cpuPct}% CPU · ${ramPct}% RAM`,
      };
    }

    case 'workspace': {
      const diskPct = clampPct(primaryDisk?.usedPct ?? 0);
      const diskFilled = Math.round((diskPct / 100) * 24);
      const wsCells: SubdeckMatrixCell[] = Array.from({ length: 8 }, (_, i) => {
        const ws = workspaces[i];
        if (!ws) return { level: 'idle', tooltip: `Workspace slot #${i + 1}: empty` };
        return {
          level: ws.id === activeWorkspaceId ? 'hot' : 'ok',
          tooltip: `Workspace: ${ws.name}`,
        };
      });
      const diskCells: SubdeckMatrixCell[] = Array.from({ length: 24 }, (_, i) => {
        if (!primaryDisk) return { level: 'idle', tooltip: 'Awaiting disk telemetry' };
        const used = i < diskFilled;
        return {
          level: !used ? 'idle' : i >= 20 ? 'hot' : 'warm',
          tooltip: `${primaryDisk.mount}: ${primaryDisk.usedGb.toFixed(1)} / ${primaryDisk.totalGb.toFixed(0)} GB (${diskPct}%)`,
        };
      });

      return {
        canvasMode: 'disk-stack',
        gaugePct: primaryDisk ? diskPct : workspaces.length > 0 ? 100 : 0,
        gaugeLabel: primaryDisk ? 'DISK USED' : 'VAULTS',
        bars: [
          {
            label: 'DISK USAGE',
            value: primaryDisk ? `${diskPct}%` : 'SCAN',
            pct: diskPct,
          },
          {
            label: 'DISK FREE',
            value: primaryDisk ? `${primaryDisk.freeGb.toFixed(1)} GB` : '—',
            pct: primaryDisk ? clampPct(100 - diskPct) : 0,
          },
          {
            label: 'WORKSPACES',
            value: `${workspaces.length} DIR`,
            pct: clampPct(workspaces.length * 25),
          },
          {
            label: 'VOLUMES',
            value: `${disks.length} MNT`,
            pct: clampPct(disks.length * 25),
          },
        ],
        matrixTitle: primaryDisk
          ? `STORAGE BLOCKS (${primaryDisk.usedGb.toFixed(0)}/${primaryDisk.totalGb.toFixed(0)} GB)`
          : `WORKSPACE VAULTS (${workspaces.length})`,
        matrixRightTag: activeWs?.name.slice(0, 12).toUpperCase() || 'ROOT',
        cells: [...wsCells, ...diskCells],
        footerLeft: `VOLUMES: ${disks.length}`,
        footerRight: primaryDisk ? `${primaryDisk.freeGb.toFixed(1)} GB FREE` : `${workspaces.length} VAULTS`,
      };
    }

    case 'scripts': {
      const totalAuto = scripts.length + jobs.length;
      const enabledRatio =
        jobs.length > 0 ? clampPct((enabledJobs / jobs.length) * 100) : scripts.length > 0 ? 100 : 0;
      const cells: SubdeckMatrixCell[] = [];
      scripts.slice(0, 16).forEach((sc) => {
        cells.push({
          level: sc.pinned ? 'hot' : 'warm',
          tooltip: `Macro: ${sc.name}${sc.pinned ? ' (Pinned)' : ''}`,
        });
      });
      while (cells.length < 16) {
        cells.push({ level: 'idle', tooltip: 'Available macro slot' });
      }
      jobs.slice(0, 16).forEach((j) => {
        cells.push({
          level: j.enabled ? 'ok' : 'dim',
          tooltip: `Watchdog: ${j.name} (${j.enabled ? 'Active' : 'Paused'})`,
        });
      });

      return {
        canvasMode: 'cron-dial',
        gaugePct: enabledRatio,
        gaugeLabel: 'WATCHDOGS',
        bars: [
          { label: 'SAVED MACROS', value: `${scripts.length}`, pct: clampPct(scripts.length * 10) },
          { label: 'ACTIVE JOBS', value: `${enabledJobs}/${jobs.length}`, pct: enabledRatio },
          { label: 'HOST CPU', value: `${cpuPct}%`, pct: cpuPct },
          { label: 'AUDIT LOGS', value: `${auditEntries.length}`, pct: clampPct(auditEntries.length * 5) },
        ],
        matrixTitle: `AUTOMATION SLOTS (${totalAuto} LOADED)`,
        matrixRightTag: `${enabledJobs} ARMED`,
        cells: pad32(cells, 'Available watchdog slot'),
        footerLeft: `PINNED: ${scripts.filter((s) => s.pinned).length}`,
        footerRight: `${scripts.length} MACROS · ${jobs.length} JOBS`,
      };
    }

    case 'ai-studio': {
      const totalReqs = aiUsage?.totalRequests ?? 0;
      const totalToks = aiUsage?.totalEstTokens ?? 0;
      const avgAiMs = totalReqs > 0 ? Math.round((aiUsage?.totalLatencyMs ?? 0) / totalReqs) : 0;
      const connPct =
        connections.length > 0 ? clampPct((enabledConns / connections.length) * 100) : 0;
      const connCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const c = connections[i];
        if (!c) return { level: 'idle', tooltip: `Provider slot #${i + 1}: empty` };
        return {
          level: c.enabled ? (c.isBuiltIn ? 'hot' : 'ok') : 'dim',
          tooltip: `${c.name} (${c.provider}) · ${c.enabled ? 'Enabled' : 'Disabled'}`,
        };
      });
      const reqCellsCount = Math.min(16, totalReqs);
      const reqCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < reqCellsCount ? 'warm' : 'idle',
        tooltip:
          i < reqCellsCount
            ? `Recorded AI request #${i + 1} (${formatCompactNum(totalToks)} est. tokens)`
            : 'Token throughput headroom',
      }));

      return {
        canvasMode: 'ai-mesh',
        gaugePct: connPct,
        gaugeLabel: 'PROVIDERS',
        bars: [
          { label: 'PROVIDERS', value: `${enabledConns}/${connections.length}`, pct: connPct },
          { label: 'REQUESTS', value: `${totalReqs}`, pct: clampPct(totalReqs * 10) },
          { label: 'EST TOKENS', value: formatCompactNum(totalToks), pct: clampPct((totalToks / 50000) * 100) },
          {
            label: 'DEPTH / LAT',
            value: `${reasoningPreset.toUpperCase()} · ${avgAiMs}ms`,
            pct: reasoningPreset === 'max' ? 100 : reasoningPreset === 'deep' ? 80 : reasoningPreset === 'balanced' ? 55 : 30,
          },
        ],
        matrixTitle: `AI ROUTER & ${reasoningPreset.toUpperCase()} AUDIT (${enabledConns} LIVE)`,
        matrixRightTag: `${formatCompactNum(totalToks)} TOK`,
        cells: [...connCells, ...reqCells],
        footerLeft: `REQUESTS: ${totalReqs} · ${reasoningPreset.toUpperCase()}`,
        footerRight: avgAiMs > 0 ? `AVG ${avgAiMs} MS` : `${enabledConns} PROVIDERS`,
      };
    }

    case 'agents': {
      const agentPct = agents.length > 0 ? clampPct((activeAgents / agents.length) * 100) : 0;
      const scopedPct = apps.length > 0 ? clampPct((scopedApps / apps.length) * 100) : 0;
      const agentCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const a = agents[i];
        if (!a) return { level: 'idle', tooltip: `Agent slot #${i + 1}: unassigned` };
        return {
          level: a.active ? 'ok' : 'dim',
          tooltip: `Agent: ${a.name} (${a.active ? 'Active' : 'Standby'})`,
        };
      });
      const appCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const app = apps[i];
        if (!app) return { level: 'idle', tooltip: `App scope slot #${i + 1}` };
        return {
          level:
            app.accessLevel === 'blocked'
              ? 'err'
              : app.accessLevel === 'full-access'
                ? 'hot'
                : 'warm',
          tooltip: `App: ${app.name} (${app.accessLevel})`,
        };
      });

      return {
        canvasMode: 'agent-constellation',
        gaugePct: agentPct,
        gaugeLabel: 'AGENTS',
        bars: [
          { label: 'ACTIVE AGENTS', value: `${activeAgents}/${agents.length}`, pct: agentPct },
          { label: 'SCOPED APPS', value: `${scopedApps}/${apps.length}`, pct: scopedPct },
          { label: 'AI REQUESTS', value: `${aiUsage?.totalRequests ?? 0}`, pct: clampPct((aiUsage?.totalRequests ?? 0) * 10) },
          { label: 'POLICY GATE', value: modeShort, pct: policyScore },
        ],
        matrixTitle: `FLEET & APP SCOPES (${activeAgents} ON)`,
        matrixRightTag: `${scopedApps}/${apps.length} APPS`,
        cells: [...agentCells, ...appCells],
        footerLeft: `CREW: ${agents.length} PROFILES`,
        footerRight: `${activeAgents} ACTIVE · ${modeShort}`,
      };
    }

    case 'ops':
    case 'sysops': {
      const maxProcMb = Math.max(1, ...topProcs.map((p) => p.memoryMb));
      const procCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const p = topProcs[i];
        if (!p) return { level: 'idle', tooltip: `Process slot #${i + 1}: idle` };
        const share = clampPct((p.memoryMb / maxProcMb) * 100);
        return {
          level: share >= 75 ? 'hot' : share >= 35 ? 'warm' : 'ok',
          tooltip: `${p.name} (PID ${p.pid}): ${Math.round(p.memoryMb)} MB`,
        };
      });
      const coreCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        if (i < cores.length) {
          const u = clampPct(cores[i].usagePct);
          return {
            level: u >= 75 ? 'hot' : u >= 35 ? 'warm' : u > 5 ? 'dim' : 'idle',
            tooltip: `Core C${cores[i].core}: ${u}%`,
          };
        }
        const ramUsed = i - cores.length < Math.round((ramPct / 100) * Math.max(1, 16 - cores.length));
        return {
          level: ramUsed ? 'warm' : 'idle',
          tooltip: ramUsed ? `System RAM (${ramPct}%)` : 'Free RAM',
        };
      });

      return {
        canvasMode: 'process-bars',
        gaugePct: cpuPct,
        gaugeLabel: 'CPU LOAD',
        bars: [
          { label: 'CPU LOAD', value: `${cpuPct}% (${coreCount}C)`, pct: cpuPct },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
          {
            label: 'TOP PROCESS',
            value: topProcs[0] ? `${Math.round(topProcs[0].memoryMb)} MB` : '—',
            pct: topProcs[0] ? clampPct((topProcs[0].memoryMb / 1024) * 100) : 0,
          },
          { label: 'PROCS LIVE', value: `${topProcs.length}`, pct: clampPct(topProcs.length * 10) },
        ],
        matrixTitle: `LIVE PROCESSES & CORES (${topProcs.length})`,
        matrixRightTag: `${coreCount} CORES`,
        cells: [...procCells, ...coreCells],
        footerLeft: topProcs[0] ? `TOP: ${topProcs[0].name}` : `HOST: ${maskedHost}`,
        footerRight: `${cpuPct}% CPU · ${ramPct}% RAM`,
      };
    }

    case 'virt':
    case 'virtualization': {
      const freeRamPct = clampPct(100 - ramPct);
      const freeRamGb = resourceSnap?.memory.freeGb ?? systemMetrics?.freeMemoryGb ?? 0;
      const totalRamGb = resourceSnap?.memory.totalGb ?? systemMetrics?.totalMemoryGb ?? 0;

      const coreCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const c = cores[i];
        if (!c) return { level: 'idle', tooltip: `vCPU slot #${i + 1}: unallocated` };
        const u = clampPct(c.usagePct);
        return {
          level: u >= 75 ? 'hot' : u >= 35 ? 'warm' : 'ok',
          tooltip: `Host Core C${c.core}: ${u}% busy`,
        };
      });
      const freeSlots = Math.round((freeRamPct / 100) * 16);
      const ramHeadroomCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < freeSlots ? 'ok' : 'warm',
        tooltip:
          i < freeSlots
            ? `Available VM RAM headroom (${freeRamGb.toFixed(1)} GB free)`
            : `Host-allocated RAM (${ramPct}%)`,
      }));

      return {
        canvasMode: 'vm-slices',
        gaugePct: freeRamPct,
        gaugeLabel: 'VM HEADROOM',
        bars: [
          { label: 'FREE RAM', value: `${freeRamGb.toFixed(1)} GB`, pct: freeRamPct },
          { label: 'LOGICAL CPUS', value: `${coreCount} vCPU`, pct: clampPct(coreCount * 12) },
          { label: 'HOST CPU', value: `${cpuPct}%`, pct: cpuPct },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
        ],
        matrixTitle: `HYPERVISOR CORES & RAM (${freeRamGb.toFixed(1)}G FREE)`,
        matrixRightTag: `${coreCount} vCPU`,
        cells: [...coreCells, ...ramHeadroomCells],
        footerLeft: `POOL: ${totalRamGb.toFixed(1)} GB`,
        footerRight: `${freeRamPct}% VM HEADROOM`,
      };
    }

    case 'adb':
    case 'android-adb': {
      const devices = adbOverview?.devices ?? [];
      const avgBat =
        devices.length > 0
          ? clampPct(devices.reduce((s, d) => s + (d.batteryPct || 0), 0) / devices.length)
          : adbOverview?.adbInstalled
            ? 100
            : 0;
      const cells: SubdeckMatrixCell[] = [];
      devices.slice(0, 8).forEach((d) => {
        cells.push({
          level: d.state === 'device' ? 'ok' : 'warm',
          tooltip: `${d.model} (${d.transport.toUpperCase()}) · ${d.batteryPct}%`,
        });
      });
      while (cells.length < 16) {
        cells.push({ level: 'idle', tooltip: 'ADB USB/Wi-Fi device slot' });
      }
      // Second row shows avg battery fill or host readiness
      const batSlots = Math.round((avgBat / 100) * 16);
      for (let i = 0; i < 16; i++) {
        cells.push({
          level: devices.length > 0 && i < batSlots ? (avgBat < 20 ? 'err' : 'ok') : 'idle',
          tooltip:
            devices.length > 0 ? `Connected device battery avg: ${avgBat}%` : 'Awaiting ADB device',
        });
      }

      return {
        canvasMode: 'adb-bridge',
        gaugePct: avgBat,
        gaugeLabel: devices.length > 0 ? 'BATTERY' : adbOverview?.adbInstalled ? 'ADB READY' : 'NO ADB',
        bars: [
          {
            label: 'ADB BINARY',
            value: adbOverview?.adbInstalled ? 'ACTIVE' : 'MISSING',
            pct: adbOverview?.adbInstalled ? 100 : 0,
          },
          { label: 'DEVICES', value: `${devices.length} LINKED`, pct: clampPct(devices.length * 33) },
          {
            label: 'WIFI ADB',
            value: `${devices.filter((d) => d.transport === 'wifi').length}`,
            pct: clampPct(devices.filter((d) => d.transport === 'wifi').length * 50),
          },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
        ],
        matrixTitle: `ADB BRIDGE SLOTS (${devices.length} DEVICES)`,
        matrixRightTag: adbOverview?.adbInstalled ? 'HOST ADB' : 'STANDBY',
        cells,
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: devices.length > 0 ? `AVG BAT: ${avgBat}%` : 'NO DEVICES ATTACHED',
      };
    }

    case 'network-radar': {
      const aps = radarOverview?.wifiNetworks ?? [];
      const lan = radarOverview?.lanDevices ?? [];
      const sockets = radarOverview?.activeConnections ?? [];
      const rxBps = resourceSnap?.network.rxBytesPerSec ?? 0;
      const txBps = resourceSnap?.network.txBytesPerSec ?? 0;
      const bestSignal = aps.length > 0 ? clampPct(Math.max(...aps.map((a) => a.signalPct))) : 0;
      const socketGauge = sockets.length > 0 ? clampPct(Math.min(100, sockets.length * 2.5)) : 0;

      // Row 1 (16 cells): real Wi-Fi APs (signal strength) + LAN hosts; Row 2 (16 cells): live TCP socket load
      const rfCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        if (i < aps.length) {
          const ap = aps[i];
          return {
            level: ap.securityWarning ? 'err' : ap.isConnected ? 'hot' : 'ok',
            tooltip: `Wi-Fi AP CH${ap.channel}: ${ap.signalPct}% (${ap.rssiDbm} dBm)`,
          };
        }
        const lanIdx = i - aps.length;
        if (lanIdx >= 0 && lanIdx < lan.length) {
          return {
            level: 'warm',
            tooltip: `LAN Neighbor (${lan[lanIdx].vendor || lan[lanIdx].deviceType})`,
          };
        }
        return { level: 'idle', tooltip: 'RF/LAN scan slot (empty)' };
      });

      const activeSocketSlots = Math.min(16, Math.ceil(sockets.length / 3));
      const sockCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < activeSocketSlots ? 'ok' : 'idle',
        tooltip:
          i < activeSocketSlots
            ? `Active TCP sockets (${sockets.length} total)`
            : 'Socket capacity',
      }));

      const fleetPct =
        managedServersTotal > 0
          ? clampPct((managedServersOnline / managedServersTotal) * 100)
          : 0;

      return {
        canvasMode: 'net-throughput',
        gaugePct: aps.length > 0 ? bestSignal : managedServersTotal > 0 ? fleetPct : socketGauge,
        gaugeLabel: aps.length > 0 ? 'RF LINK' : managedServersTotal > 0 ? 'FLEET' : 'SOCKETS',
        bars: [
          { label: 'WI-FI APs', value: `${aps.length} APs`, pct: clampPct(aps.length * 12) },
          { label: 'LAN HOSTS', value: `${lan.length} ARP`, pct: clampPct(lan.length * 12) },
          {
            label: 'SERVERS',
            value: `${managedServersOnline}/${managedServersTotal} ON`,
            pct: fleetPct,
          },
          {
            label: 'NET I/O',
            value: formatRateCompact(rxBps + txBps),
            pct: clampPct(((rxBps + txBps) / (512 * 1024)) * 100),
          },
        ],
        matrixTitle: `RF, FLEET & SOCKETS (${sockets.length})`,
        matrixRightTag: `${managedServersOnline}/${managedServersTotal} SRV · ${lan.length} LAN`,
        cells: [...rfCells, ...sockCells],
        footerLeft: `RX ${formatRateCompact(rxBps)} · ${aps.length} AP`,
        footerRight: `TX ${formatRateCompact(txBps)}`,
      };
    }

    case 'security':
    case 'policies': {
      const blockedAudit = auditEntries.filter((e) => e.decision === 'blocked').length;
      const auditCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const entry = auditEntries[i];
        if (!entry) return { level: 'idle', tooltip: `Audit hash slot #${i + 1}` };
        return {
          level:
            entry.decision === 'blocked'
              ? 'err'
              : entry.decision === 'approved-and-executed'
                ? 'hot'
                : 'ok',
          tooltip: `${entry.command.slice(0, 32)} · ${entry.decision}`,
        };
      });
      const appCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        const a = apps[i];
        if (!a) return { level: 'idle', tooltip: `App policy slot #${i + 1}` };
        return {
          level:
            a.accessLevel === 'blocked' ? 'err' : a.accessLevel === 'full-access' ? 'hot' : 'ok',
          tooltip: `${a.name}: ${a.accessLevel}`,
        };
      });

      return {
        canvasMode: 'audit-chain',
        gaugePct: policyScore,
        gaugeLabel: 'ZERO-TRUST',
        bars: [
          { label: 'POLICY MODE', value: modeShort, pct: policyScore },
          { label: 'SCOPED APPS', value: `${scopedApps}/${apps.length}`, pct: apps.length > 0 ? clampPct((scopedApps / apps.length) * 100) : 0 },
          { label: 'AUDIT HASHES', value: `${auditEntries.length}`, pct: clampPct(auditEntries.length * 5) },
          { label: 'BLOCKED', value: `${blockedAudit}`, pct: clampPct(blockedAudit * 20) },
        ],
        matrixTitle: `SHA-256 AUDIT & POLICY (${auditEntries.length})`,
        matrixRightTag: `MODE: ${modeShort}`,
        cells: [...auditCells, ...appCells],
        footerLeft: `LEDGER: ${auditEntries.length} BLOCKS`,
        footerRight: `${blockedAudit} BLOCKED · ${modeShort}`,
      };
    }

    case 'win-updates': {
      const diskPct = clampPct(primaryDisk?.usedPct ?? 0);
      const coreCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        if (i < cores.length) {
          const u = clampPct(cores[i].usagePct);
          return {
            level: u >= 75 ? 'hot' : u >= 35 ? 'warm' : 'ok',
            tooltip: `Driver/WinGet Probe Thread C${cores[i].core}: ${u}%`,
          };
        }
        return { level: 'dim', tooltip: `WinGet / WUA Catalog Slot #${i + 1}` };
      });
      const sourceCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < 12 ? 'ok' : 'idle',
        tooltip:
          i < 12
            ? 'Detected Host Devices · Intel DSA · NVIDIA WHQL · MS Catalog · WinGet · Choco · Scoop'
            : 'Standby mirror slot',
      }));

      return {
        canvasMode: 'win-updates',
        gaugePct: policyScore,
        gaugeLabel: 'HW SYNC',
        bars: [
          { label: 'HOST CPU', value: `${cpuPct}%`, pct: cpuPct },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
          { label: 'OS VOLUME', value: primaryDisk ? `${diskPct}%` : '—', pct: diskPct },
          { label: 'HW FEEDS', value: 'MULTI-GPU+7', pct: 100 },
        ],
        matrixTitle: `INSTALLED DRIVERS & HW MATCH (${coreCount}C)`,
        matrixRightTag: 'HW-ONLY SYNC',
        cells: [...coreCells, ...sourceCells],
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: `MULTI-GPU · 7+ FEEDS`,
      };
    }

    case 'win-tweaker': {
      const diskPct = clampPct(primaryDisk?.usedPct ?? 0);
      const policySlots = Math.round((policyScore / 100) * 16);
      const guardrailCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < policySlots ? 'ok' : 'idle',
        tooltip: i < policySlots ? `Win10/11 Tweak Safety Slot #${i + 1}` : 'Safety margin',
      }));
      const coreCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        if (i < cores.length) {
          const u = clampPct(cores[i].usagePct);
          return {
            level: u >= 75 ? 'hot' : u >= 35 ? 'warm' : 'dim',
            tooltip: `OS Service Core C${cores[i].core}: ${u}%`,
          };
        }
        return { level: 'idle', tooltip: `Telemetry Policy Slot #${i + 1}` };
      });

      return {
        canvasMode: 'win-tweaker',
        gaugePct: policyScore,
        gaugeLabel: 'TWEAK GUARD',
        bars: [
          { label: 'POLICY GATE', value: modeShort, pct: policyScore },
          { label: 'REG SNAPSHOT', value: 'AUTO .REG', pct: 100 },
          { label: 'HOST CPU', value: `${cpuPct}%`, pct: cpuPct },
          { label: 'OS VOLUME', value: primaryDisk ? `${diskPct}%` : '—', pct: diskPct },
        ],
        matrixTitle: `OS TWEAKER MATRIX (${modeShort})`,
        matrixRightTag: '1-CLICK UNDO',
        cells: [...guardrailCells, ...coreCells],
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: `AUTO .REG · ${modeShort}`,
      };
    }

    case 'win-registry': {
      const diskPct = clampPct(primaryDisk?.usedPct ?? 0);
      const freeDiskPct = clampPct(100 - diskPct);
      const hiveCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < 12 ? (i < 4 ? 'hot' : 'ok') : 'dim',
        tooltip: i < 4 ? 'Protected Root Hive (HKLM/HKCU)' : 'Reversible Backup Vault Slot',
      }));
      const diskSlots = Math.round((freeDiskPct / 100) * 16);
      const vaultCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < diskSlots ? 'ok' : 'warm',
        tooltip: primaryDisk ? `Snapshot Storage Headroom (${primaryDisk.freeGb.toFixed(1)} GB free)` : 'Backup Vault Ready',
      }));

      return {
        canvasMode: 'win-registry',
        gaugePct: primaryDisk ? freeDiskPct : 100,
        gaugeLabel: 'VAULT READY',
        bars: [
          { label: 'VAULT FREE', value: primaryDisk ? `${primaryDisk.freeGb.toFixed(1)} GB` : 'READY', pct: primaryDisk ? freeDiskPct : 100 },
          { label: 'POLICY GATE', value: modeShort, pct: policyScore },
          { label: 'CLSID GUARD', value: 'PROTECTED', pct: 100 },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
        ],
        matrixTitle: `REGISTRY VAULT & .REG (${auditEntries.length} EVT)`,
        matrixRightTag: 'RESTORE SAFE',
        cells: [...hiveCells, ...vaultCells],
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: primaryDisk ? `${primaryDisk.freeGb.toFixed(1)} GB FREE` : 'HIVES LOCKED',
      };
    }

    case 'win-gaming': {
      const gpuPct = clampPct(resourceSnap?.gpu?.utilizationPct ?? 0);
      const gpuLabel = resourceSnap?.gpu?.available ? `${gpuPct}%` : 'HOST';
      const coreCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => {
        if (i < cores.length) {
          const u = clampPct(cores[i].usagePct);
          return {
            level: u >= 75 ? 'hot' : u >= 35 ? 'warm' : 'ok',
            tooltip: `Game Thread Core C${cores[i].core}: ${u}%`,
          };
        }
        return { level: 'idle', tooltip: `MMCSS Scheduler Slot #${i + 1}` };
      });
      const latencySlots = Math.max(4, Math.round(((100 - ramPct) / 100) * 16));
      const frameCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < latencySlots ? 'ok' : 'warm',
        tooltip: i < latencySlots ? 'DWM / HAGS Low-Latency Frame Headroom' : 'System Memory Pressure',
      }));

      return {
        canvasMode: 'win-gaming',
        gaugePct: clampPct(100 - Math.round((cpuPct + ramPct) / 2)),
        gaugeLabel: 'FPS HEADROOM',
        bars: [
          { label: 'CPU LOAD', value: `${cpuPct}%`, pct: cpuPct },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
          { label: 'GPU ENGINE', value: gpuLabel, pct: resourceSnap?.gpu?.available ? gpuPct : 50 },
          { label: 'ROLLBACK', value: 'AUTO .PS1', pct: 100 },
        ],
        matrixTitle: `FPS, GPU & AUTO-VAULT (${coreCount} CORES)`,
        matrixRightTag: '1-CLICK UNDO',
        cells: [...coreCells, ...frameCells],
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: `${cpuPct}% CPU · VAULT READY`,
      };
    }

    case 'audit':
    case 'settings':
    default: {
      const nodeRss = resourceSnap?.memory?.processRssMb ?? systemMetrics?.processRssMb ?? 0;
      const heapUsed = resourceSnap?.memory?.processHeapUsedMb ?? 0;
      const heapRefMax = Math.max(128, nodeRss);
      const heapPct = clampPct((heapUsed / heapRefMax) * 100);
      const heapSlots = Math.round((heapPct / 100) * 16);
      const ramSlots = Math.round((ramPct / 100) * 16);

      const heapCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < heapSlots ? 'ok' : 'idle',
        tooltip: `Node V8 Heap: ${Math.round(heapUsed)} MB / RSS ${Math.round(nodeRss)} MB`,
      }));
      const ramCells: SubdeckMatrixCell[] = Array.from({ length: 16 }, (_, i) => ({
        level: i < ramSlots ? (i > 12 ? 'hot' : 'warm') : 'idle',
        tooltip: `System RAM: ${ramPct}% used`,
      }));

      return {
        canvasMode: 'runtime-pulse',
        gaugePct: clampPct(100 - ramPct),
        gaugeLabel: 'HEADROOM',
        bars: [
          { label: 'NODE RSS', value: `${Math.round(nodeRss)} MB`, pct: clampPct((nodeRss / 1024) * 100) },
          { label: 'V8 HEAP', value: `${Math.round(heapUsed)} MB`, pct: heapPct },
          { label: 'HOST RAM', value: `${ramPct}%`, pct: ramPct },
          { label: 'CPU LOAD', value: `${cpuPct}%`, pct: cpuPct },
        ],
        matrixTitle: `RUNTIME HEAP & RAM (${Math.round(nodeRss)} MB)`,
        matrixRightTag: `TLS :3000`,
        cells: [...heapCells, ...ramCells],
        footerLeft: `HOST: ${maskedHost}`,
        footerRight: `${Math.round(heapUsed)}M HEAP · ${ramPct}% RAM`,
      };
    }
  }
}
