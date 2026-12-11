import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronUp, Crosshair } from 'lucide-react';
import { api } from '../lib/api';
import { useIsDarkTheme } from '../lib/useIsDarkTheme';
import { usePrivacy } from '../lib/PrivacyContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import { PanelAiAuditDrawer } from './PanelAiAuditDrawer';
import {
  buildSubdeckVisualModel,
  type MatrixCellLevel,
  type SubdeckCanvasMode,
} from '../lib/subdeckTelemetry';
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

interface FeldmanSubdeckBannerProps {
  token: string;
  sectionId: string;
  sectionIndex: string;
  sectionLabel: string;
  sectionBreadcrumb: string;
  systemMetrics: SystemMetrics | null;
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
  defaultReasoningPreset?: ReasoningPreset;
  onSendCommandToWorkbench?: (command: string, label?: string) => void;
  onAuditUpdated?: () => void;
  onOpen3dHud: () => void;
}

function getCellColorClass(level: MatrixCellLevel): string {
  switch (level) {
    case 'hot':
      return 'bg-[#0369A1] dark:bg-[#FFB000]';
    case 'warm':
      return 'bg-[#38BDF8] dark:bg-[#FF6B00]';
    case 'ok':
      return 'bg-[#0EA5E9] dark:bg-[#3FB950]';
    case 'dim':
      return 'bg-[#BAE6FD] dark:bg-[#7A3E12]';
    case 'err':
      return 'bg-[#EF4444] dark:bg-[#F85149]';
    case 'idle':
    default:
      return 'bg-[#EEF2F6] dark:bg-[#1B120B]';
  }
}

export function FeldmanSubdeckBanner({
  token,
  sectionId,
  sectionIndex,
  sectionLabel,
  sectionBreadcrumb,
  systemMetrics,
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
  defaultReasoningPreset = 'balanced',
  onSendCommandToWorkbench,
  onAuditUpdated,
  onOpen3dHud,
}: FeldmanSubdeckBannerProps) {
  const [aiAuditOpen, setAiAuditOpen] = useState(false);
  const [miniHudExpanded, setMiniHudExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('moneydeck_subdeck_expanded_v1') === '1';
    } catch {
      return false;
    }
  });
  const [fleetCounts, setFleetCounts] = useState<{ total: number; online: number }>({
    total: 0,
    online: 0,
  });

  const toggleMiniHud = () => {
    setMiniHudExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('moneydeck_subdeck_expanded_v1', next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDark = useIsDarkTheme();
  const { mHost } = usePrivacy();
  const telemetry = useTelemetryStore();

  const resourceSnap: ResourceSnapshot | null = telemetry.latestResource;
  const radarOverview: NetworkRadarOverview | null = telemetry.networkRadar;
  const adbOverview: AdbOverview | null = telemetry.adbOverview;

  useEffect(() => {
    if (sectionId !== 'network-radar') return;
    let cancelled = false;
    void api
      .getFleetServers(token)
      .then((res) => {
        if (!cancelled) {
          setFleetCounts({
            total: res.servers.length,
            online: res.servers.filter((s) => s.online).length,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sectionId, token]);

  // Rolling real RX/TX history (for network-radar mini-scope) and CPU history (for workbench/sysops)
  const netRateHistoryRef = useRef<number[]>([]);
  const cpuHistoryRef = useRef<number[]>([]);

  useEffect(() => {
    if (!resourceSnap) return;
    const totalRate =
      (resourceSnap.network.rxBytesPerSec || 0) + (resourceSnap.network.txBytesPerSec || 0);
    netRateHistoryRef.current = [...netRateHistoryRef.current.slice(-17), totalRate];
    cpuHistoryRef.current = [...cpuHistoryRef.current.slice(-17), resourceSnap.cpu.totalPct];
  }, [resourceSnap]);

  const activeWs =
    workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const model = useMemo(
    () =>
      buildSubdeckVisualModel({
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
        maskedHost: mHost(resourceSnap?.hostname ?? systemMetrics?.hostname) || '—',
        reasoningPreset: defaultReasoningPreset,
        managedServersTotal: fleetCounts.total,
        managedServersOnline: fleetCounts.online,
      }),
    [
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
      mHost,
      defaultReasoningPreset,
      fleetCounts,
    ]
  );

  const computedHeapPct = resourceSnap?.memory
    ? Math.min(
        100,
        Math.round(
          ((resourceSnap.memory.processHeapUsedMb ?? 0) /
            Math.max(128, resourceSnap.memory.processRssMb ?? 128)) *
            100
        )
      )
    : 0;

  // Store all live telemetry inputs in a ref so the 25fps mini-canvas never tears down on polls
  const liveRef = useRef({
    canvasMode: model.canvasMode as SubdeckCanvasMode,
    isDark,
    cpuPct: resourceSnap?.cpu.totalPct ?? 0,
    ramPct: resourceSnap?.memory.usedPct ?? systemMetrics?.usedMemoryPct ?? 0,
    cores: resourceSnap?.cpu.cores ?? [],
    disks: resourceSnap?.disks ?? [],
    topProcs: resourceSnap?.topProcesses ?? [],
    heapPct: computedHeapPct,
    scriptsCount: scripts.length,
    enabledJobs: jobs.filter((j) => j.enabled).length,
    totalJobs: jobs.length,
    connections,
    totalRequests: aiUsage?.totalRequests ?? 0,
    agents,
    auditCount: auditEntries.length,
    blockedCount: auditEntries.filter((e) => e.decision === 'blocked').length,
    policyScore:
      executionMode === 'safe-allowlist' ? 100 : executionMode === 'approval-required' ? 85 : 60,
    commandHistory,
    adbDevices: adbOverview?.devices ?? [],
    adbInstalled: adbOverview?.adbInstalled ?? false,
    wifiCount: radarOverview?.wifiNetworks.length ?? 0,
    lanCount: radarOverview?.lanDevices.length ?? 0,
    socketsCount: radarOverview?.activeConnections.length ?? 0,
    workspacesCount: workspaces.length,
  });

  liveRef.current = {
    canvasMode: model.canvasMode,
    isDark,
    cpuPct: resourceSnap?.cpu.totalPct ?? 0,
    ramPct: resourceSnap?.memory.usedPct ?? systemMetrics?.usedMemoryPct ?? 0,
    cores: resourceSnap?.cpu.cores ?? [],
    disks: resourceSnap?.disks ?? [],
    topProcs: resourceSnap?.topProcesses ?? [],
    heapPct: computedHeapPct,
    scriptsCount: scripts.length,
    enabledJobs: jobs.filter((j) => j.enabled).length,
    totalJobs: jobs.length,
    connections,
    totalRequests: aiUsage?.totalRequests ?? 0,
    agents,
    auditCount: auditEntries.length,
    blockedCount: auditEntries.filter((e) => e.decision === 'blocked').length,
    policyScore:
      executionMode === 'safe-allowlist' ? 100 : executionMode === 'approval-required' ? 85 : 60,
    commandHistory,
    adbDevices: adbOverview?.devices ?? [],
    adbInstalled: adbOverview?.adbInstalled ?? false,
    wifiCount: radarOverview?.wifiNetworks.length ?? 0,
    lanCount: radarOverview?.lanDevices.length ?? 0,
    socketsCount: radarOverview?.activeConnections.length ?? 0,
    workspacesCount: workspaces.length,
  };

  // Dedicated per-page live mini-visualization renderer (runs only when expanded)
  useEffect(() => {
    if (!miniHudExpanded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let phase = 0;
    let lastTs = 0;

    const renderFrame = (now = 0) => {
      if (document.hidden) {
        animId = window.requestAnimationFrame(renderFrame);
        return;
      }
      if (lastTs && now - lastTs < 40) {
        animId = window.requestAnimationFrame(renderFrame);
        return;
      }
      lastTs = now;

      const s = liveRef.current;
      phase += 0.03 + (s.cpuPct / 100) * 0.03;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const pal = s.isDark
        ? {
            primary: '#FF8A00',
            primarySoft: 'rgba(255, 138, 0, 0.25)',
            ok: '#3FB950',
            okSoft: 'rgba(63, 185, 80, 0.24)',
            err: '#F85149',
            dim: 'rgba(158, 130, 100, 0.35)',
            grid: 'rgba(255, 138, 0, 0.12)',
            bright: '#FFD166',
          }
        : {
            primary: '#0284C7',
            primarySoft: 'rgba(2, 132, 199, 0.18)',
            ok: '#0369A1',
            okSoft: 'rgba(14, 165, 233, 0.22)',
            err: '#DC2626',
            dim: 'rgba(100, 116, 139, 0.32)',
            grid: 'rgba(2, 132, 199, 0.14)',
            bright: '#0EA5E9',
          };

      const cx = w / 2;
      const cy = h / 2;

      switch (s.canvasMode) {
        case 'shell-wave': {
          // Workbench: real shell execution durations + live CPU oscilloscope bars
          const samples =
            s.commandHistory.length > 0
              ? s.commandHistory.slice(-10).map((c) => ({
                  val: Math.min(1, Math.max(0.14, (c.durationMs || 80) / 800)),
                  ok: c.exitCode === 0,
                }))
              : (cpuHistoryRef.current.length > 0
                  ? cpuHistoryRef.current.slice(-10)
                  : [s.cpuPct || 12]
                ).map((pct) => ({ val: Math.min(1, Math.max(0.1, pct / 100)), ok: true }));

          // Baseline grid
          ctx.strokeStyle = pal.grid;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(4, h - 10);
          ctx.lineTo(w - 4, h - 10);
          ctx.moveTo(4, h * 0.5);
          ctx.lineTo(w - 4, h * 0.5);
          ctx.stroke();

          const barW = Math.max(4, Math.floor((w - 14) / 10) - 2);
          const scanIdx = Math.floor((phase * 2.5) % Math.max(1, samples.length));
          samples.forEach((pt, idx) => {
            const x = 7 + idx * (barW + 2);
            const barH = Math.max(4, pt.val * (h - 22));
            ctx.fillStyle = !pt.ok
              ? pal.err
              : idx === scanIdx
                ? pal.bright
                : pal.primary;
            ctx.fillRect(x, h - 10 - barH, barW, barH);
          });
          // Live cursor line
          const scanX = 7 + ((phase * 14) % (w - 14));
          ctx.strokeStyle = pal.ok;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(scanX, 6);
          ctx.lineTo(scanX, h - 10);
          ctx.stroke();
          break;
        }

        case 'disk-stack': {
          // Files & Editor: real disk volume platters + allocation ring
          const disks = s.disks.length > 0 ? s.disks.slice(0, 3) : [{ usedPct: s.ramPct }];
          const platterSpacing = 14;
          const startY = cy + ((disks.length - 1) * platterSpacing) / 2;
          disks.forEach((d, idx) => {
            const py = startY - idx * platterSpacing;
            const fillRatio = Math.max(0.05, Math.min(1, (d.usedPct || 0) / 100));
            ctx.beginPath();
            ctx.ellipse(cx, py, 28, 9, 0, 0, Math.PI * 2);
            ctx.fillStyle = pal.primarySoft;
            ctx.fill();
            ctx.strokeStyle = pal.dim;
            ctx.lineWidth = 1;
            ctx.stroke();

            // Real used percentage arc on platter rim
            ctx.beginPath();
            ctx.ellipse(
              cx,
              py,
              28,
              9,
              0,
              -Math.PI / 2,
              -Math.PI / 2 + Math.PI * 2 * fillRatio
            );
            ctx.strokeStyle = fillRatio > 0.85 ? pal.err : pal.primary;
            ctx.lineWidth = 2.2;
            ctx.stroke();
          });
          // Read/write head sweep arm
          const headAngle = Math.sin(phase * 1.1) * 0.55;
          ctx.strokeStyle = pal.ok;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cx + 28, cy + 16);
          ctx.lineTo(cx + Math.cos(headAngle) * 14, startY - (disks.length - 1) * platterSpacing);
          ctx.stroke();
          break;
        }

        case 'cron-dial': {
          // Macros & Watchdogs: live scheduler clock dial with real macro & watchdog markers
          const radius = 25;
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.strokeStyle = pal.grid;
          ctx.lineWidth = 1.4;
          ctx.stroke();

          // Real saved macro ticks around perimeter
          const ticks = Math.min(16, Math.max(1, s.scriptsCount));
          for (let i = 0; i < ticks; i++) {
            const a = (i / ticks) * Math.PI * 2 - Math.PI / 2;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a) * (radius - 4), cy + Math.sin(a) * (radius - 4));
            ctx.lineTo(cx + Math.cos(a) * (radius + 2), cy + Math.sin(a) * (radius + 2));
            ctx.strokeStyle = pal.primary;
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }

          // Active watchdog orbiting nodes
          const jobsCount = Math.min(8, s.totalJobs);
          for (let i = 0; i < jobsCount; i++) {
            const a = (i / Math.max(1, jobsCount)) * Math.PI * 2 + phase * 0.5;
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * 15, cy + Math.sin(a) * 15, 2.3, 0, Math.PI * 2);
            ctx.fillStyle = i < s.enabledJobs ? pal.ok : pal.dim;
            ctx.fill();
          }

          // Sweeping cron hand
          const handA = phase * 0.9 - Math.PI / 2;
          ctx.strokeStyle = pal.bright;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(handA) * (radius - 3), cy + Math.sin(handA) * (radius - 3));
          ctx.stroke();
          break;
        }

        case 'ai-mesh': {
          // AI Studio: real provider nodes connected to central AI router hub
          const providers = s.connections.slice(0, 8);
          const count = Math.max(1, providers.length);
          providers.forEach((conn, i) => {
            const a = (i / count) * Math.PI * 2 + phase * 0.25;
            const nx = cx + Math.cos(a) * 24;
            const ny = cy + Math.sin(a) * 21;
            ctx.strokeStyle = conn.enabled ? pal.primarySoft : pal.grid;
            ctx.lineWidth = conn.enabled ? 1.2 : 0.7;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(nx, ny);
            ctx.stroke();

            // Traveling token packet pulse on enabled provider links
            if (conn.enabled) {
              const t = (phase * 0.6 + i * 0.33) % 1;
              ctx.fillStyle = pal.bright;
              ctx.fillRect(cx + (nx - cx) * t - 1.2, cy + (ny - cy) * t - 1.2, 2.4, 2.4);
            }

            ctx.beginPath();
            ctx.arc(nx, ny, conn.isBuiltIn ? 4 : 3, 0, Math.PI * 2);
            ctx.fillStyle = conn.enabled ? (conn.isBuiltIn ? pal.primary : pal.ok) : pal.dim;
            ctx.fill();
          });

          // Central router hub
          ctx.beginPath();
          ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
          ctx.fillStyle = pal.primarySoft;
          ctx.fill();
          ctx.strokeStyle = pal.primary;
          ctx.lineWidth = 1.4;
          ctx.stroke();
          break;
        }

        case 'agent-constellation': {
          // Agent Hub: real agent nodes orbiting central orchestrator
          const list = s.agents.slice(0, 12);
          const count = Math.max(1, list.length);
          ctx.beginPath();
          ctx.arc(cx, cy, 23, 0, Math.PI * 2);
          ctx.strokeStyle = pal.grid;
          ctx.lineWidth = 1;
          ctx.stroke();

          list.forEach((ag, i) => {
            const a = (i / count) * Math.PI * 2 + phase * 0.35;
            const r = i % 2 === 0 ? 23 : 14;
            const nx = cx + Math.cos(a) * r;
            const ny = cy + Math.sin(a) * r;
            ctx.strokeStyle = ag.active ? pal.okSoft : pal.grid;
            ctx.lineWidth = 0.9;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(nx, ny);
            ctx.stroke();

            ctx.fillStyle = ag.active ? pal.ok : pal.dim;
            ctx.fillRect(nx - 2.2, ny - 2.2, 4.4, 4.4);
          });

          ctx.fillStyle = pal.primary;
          ctx.beginPath();
          ctx.arc(cx, cy, 4, 0, Math.PI * 2);
          ctx.fill();
          break;
        }

        case 'process-bars': {
          // Services & Docker: real top OS processes memory spectrum equalizer
          const procs = s.topProcs.slice(0, 8);
          const maxMb = Math.max(1, ...procs.map((p) => p.memoryMb));
          ctx.strokeStyle = pal.grid;
          ctx.beginPath();
          ctx.moveTo(4, h - 9);
          ctx.lineTo(w - 4, h - 9);
          ctx.stroke();

          const barW = 6;
          const gap = 3;
          const totalW = Math.max(1, procs.length) * (barW + gap) - gap;
          const startX = Math.max(5, (w - totalW) / 2);
          procs.forEach((p, idx) => {
            const ratio = Math.max(0.1, Math.min(1, p.memoryMb / maxMb));
            const pulse = 1 + Math.sin(phase * 2 + idx) * 0.04;
            const bh = Math.min(h - 18, ratio * (h - 20) * pulse);
            const x = startX + idx * (barW + gap);
            ctx.fillStyle = ratio > 0.7 ? pal.primary : pal.ok;
            ctx.fillRect(x, h - 9 - bh, barW, bh);
          });
          break;
        }

        case 'vm-slices': {
          // VMs & WSL2: real per-core CPU + RAM headroom hypervisor slices
          const coreList = s.cores.length > 0 ? s.cores.slice(0, 8) : [{ core: 0, usagePct: s.cpuPct }];
          const rowH = Math.max(4, Math.floor((h - 16) / coreList.length) - 2);
          coreList.forEach((c, i) => {
            const y = 8 + i * (rowH + 2);
            const wMax = w - 16;
            const fillW = Math.max(3, (Math.min(100, c.usagePct) / 100) * wMax);
            ctx.fillStyle = pal.grid;
            ctx.fillRect(8, y, wMax, rowH);
            ctx.fillStyle = c.usagePct > 75 ? pal.err : c.usagePct > 40 ? pal.primary : pal.ok;
            ctx.fillRect(8, y, fillW, rowH);
          });
          // Subtle hypervisor scan pulse
          const sy = 8 + ((phase * 9) % (h - 16));
          ctx.strokeStyle = pal.bright;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(6, sy);
          ctx.lineTo(w - 6, sy);
          ctx.stroke();
          break;
        }

        case 'adb-bridge': {
          // Android ADB: host bridge node + real connected device battery/link nodes
          ctx.strokeStyle = s.adbInstalled ? pal.ok : pal.dim;
          ctx.lineWidth = 1.3;
          ctx.strokeRect(10, cy - 12, 16, 24);
          ctx.fillStyle = s.adbInstalled ? pal.okSoft : pal.grid;
          ctx.fillRect(10, cy - 12, 16, 24);

          const devCount = Math.min(3, s.adbDevices.length);
          if (devCount === 0) {
            // Standby bridge signal wave
            for (let r = 8; r <= 24; r += 8) {
              const alpha = 0.25 + 0.5 * Math.abs(Math.sin(phase - r * 0.1));
              ctx.strokeStyle = s.isDark
                ? `rgba(255, 138, 0, ${alpha.toFixed(2)})`
                : `rgba(2, 132, 199, ${alpha.toFixed(2)})`;
              ctx.beginPath();
              ctx.arc(32, cy, r, -0.7, 0.7);
              ctx.stroke();
            }
          } else {
            s.adbDevices.slice(0, 3).forEach((d, idx) => {
              const dy = cy + (idx - (devCount - 1) / 2) * 18;
              ctx.strokeStyle = pal.ok;
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(26, cy);
              ctx.lineTo(54, dy);
              ctx.stroke();
              // Device battery bar
              ctx.strokeStyle = pal.primary;
              ctx.strokeRect(54, dy - 6, 18, 12);
              const batW = Math.max(2, ((d.batteryPct || 0) / 100) * 14);
              ctx.fillStyle = d.batteryPct < 20 ? pal.err : pal.ok;
              ctx.fillRect(56, dy - 4, batW, 8);
            });
          }
          break;
        }

        case 'net-throughput': {
          // Wi-Fi & LAN Radar: live rolling RX+TX network waveform + active TCP socket ring
          const rates = netRateHistoryRef.current.length > 0 ? netRateHistoryRef.current : [0];
          const maxRate = Math.max(1024, ...rates);
          ctx.strokeStyle = pal.grid;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(4, h - 10);
          ctx.lineTo(w - 4, h - 10);
          ctx.stroke();

          ctx.beginPath();
          rates.forEach((val, idx) => {
            const x = 5 + (idx / Math.max(1, rates.length - 1)) * (w - 10);
            const y = h - 10 - (Math.min(maxRate, val) / maxRate) * (h - 24);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = pal.ok;
          ctx.lineWidth = 1.6;
          ctx.stroke();

          // Orbiting socket pulse dots proportional to real open sockets
          const dotCount = Math.min(8, Math.max(1, Math.ceil(s.socketsCount / 8)));
          for (let i = 0; i < dotCount; i++) {
            const a = (i / dotCount) * Math.PI * 2 + phase * 0.7;
            ctx.fillStyle = pal.primary;
            ctx.fillRect(cx + Math.cos(a) * 18 - 1.5, cy - 4 + Math.sin(a) * 12 - 1.5, 3, 3);
          }
          break;
        }

        case 'audit-chain': {
          // Zero-Trust & Audit: SHA-256 linked hash blocks + concentric perimeter shield
          const blocks = 4;
          const bw = 11;
          const startX = 11;
          for (let i = 0; i < blocks; i++) {
            const bx = startX + i * 16;
            const by = cy - 6 + Math.sin(phase + i * 0.9) * 3;
            if (i > 0) {
              ctx.strokeStyle = pal.primary;
              ctx.lineWidth = 1.2;
              ctx.beginPath();
              ctx.moveTo(bx - 5, cy);
              ctx.lineTo(bx, by + 6);
              ctx.stroke();
            }
            const filled = i < Math.max(1, Math.min(blocks, s.auditCount));
            ctx.fillStyle = s.blockedCount > 0 && i === blocks - 1 ? pal.err : filled ? pal.primarySoft : pal.grid;
            ctx.fillRect(bx, by, bw, 12);
            ctx.strokeStyle = filled ? pal.primary : pal.dim;
            ctx.lineWidth = 1.2;
            ctx.strokeRect(bx, by, bw, 12);
          }
          // Shield arc
          ctx.strokeStyle = pal.ok;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(cx, cy, 29, -Math.PI * 0.75, -Math.PI * 0.25);
          ctx.stroke();
          break;
        }

        case 'win-updates': {
          // Drivers & Updates: WinGet / WUA download bars + pulsing sync ring
          for (let i = 0; i < 4; i++) {
            const bx = 10 + i * 11;
            const bh = 12 + ((Math.sin(phase * 1.4 + i) + 1) * 0.5) * (h - 26);
            ctx.fillStyle = i % 2 === 0 ? pal.primary : pal.ok;
            ctx.fillRect(bx, h - 10 - bh, 7, bh);
          }
          const rx = w - 18;
          ctx.beginPath();
          ctx.arc(rx, cy, 10, phase, phase + Math.PI * 1.35);
          ctx.strokeStyle = pal.primary;
          ctx.lineWidth = 2;
          ctx.stroke();
          break;
        }

        case 'win-tweaker': {
          // Windows 10/11 Tweaker: animated policy slider channels
          const tracks = 4;
          for (let i = 0; i < tracks; i++) {
            const ty = 13 + i * 14;
            ctx.fillStyle = pal.grid;
            ctx.fillRect(10, ty, w - 20, 4);
            const pos = 12 + ((Math.sin(phase * 0.9 + i * 1.3) + 1) * 0.5) * (w - 30);
            ctx.fillStyle = i % 2 === 0 ? pal.ok : pal.primary;
            ctx.fillRect(pos, ty - 2, 6, 8);
          }
          break;
        }

        case 'win-registry': {
          // Registry Maintenance & Backups: stacked .reg vault key blocks + lock ring
          for (let i = 0; i < 3; i++) {
            const by = 12 + i * 16;
            const fillW = w - 30 - i * 8;
            ctx.fillStyle = i === 0 ? pal.primarySoft : pal.okSoft;
            ctx.fillRect(10, by, fillW, 10);
            ctx.strokeStyle = i === 0 ? pal.primary : pal.ok;
            ctx.lineWidth = 1.1;
            ctx.strokeRect(10, by, fillW, 10);
          }
          ctx.beginPath();
          ctx.arc(w - 15, cy, 7, 0, Math.PI * 2);
          ctx.strokeStyle = pal.bright;
          ctx.lineWidth = 1.4;
          ctx.stroke();
          break;
        }

        case 'win-gaming': {
          // Gaming Optimizer: low-latency frame-pacing waveform + GPU core equalizer
          const coreList = s.cores.length > 0 ? s.cores.slice(0, 5) : [{ core: 0, usagePct: s.cpuPct }];
          coreList.forEach((c, idx) => {
            const ratio = Math.max(0.2, Math.min(1, c.usagePct / 100));
            const bh = ratio * (h - 22);
            const x = 9 + idx * 10;
            ctx.fillStyle = c.usagePct > 75 ? pal.err : c.usagePct > 40 ? pal.primary : pal.ok;
            ctx.fillRect(x, h - 10 - bh, 7, bh);
          });
          ctx.beginPath();
          const waveY = cy + Math.sin(phase * 2.2) * 10;
          ctx.arc(w - 14, waveY, 4, 0, Math.PI * 2);
          ctx.fillStyle = pal.bright;
          ctx.fill();
          break;
        }

        case 'runtime-pulse':
        default: {
          // Settings & IIS: Node runtime heap ring + RAM ring + loopback heartbeat
          const rOuter = 24;
          const rInner = 15;
          ctx.beginPath();
          ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
          ctx.strokeStyle = pal.grid;
          ctx.lineWidth = 3;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, rOuter, -Math.PI / 2, -Math.PI / 2 + (s.ramPct / 100) * Math.PI * 2);
          ctx.strokeStyle = pal.primary;
          ctx.lineWidth = 3;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
          ctx.strokeStyle = pal.grid;
          ctx.lineWidth = 2.5;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, rInner, -Math.PI / 2, -Math.PI / 2 + (s.heapPct / 100) * Math.PI * 2);
          ctx.strokeStyle = pal.ok;
          ctx.lineWidth = 2.5;
          ctx.stroke();

          const pulseR = 3 + Math.abs(Math.sin(phase * 1.4)) * 2.5;
          ctx.fillStyle = pal.bright;
          ctx.beginPath();
          ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
      }

      animId = window.requestAnimationFrame(renderFrame);
    };

    animId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(animId);
  }, [miniHudExpanded]);

  const r = 28;
  const circ = 2 * Math.PI * r;
  const dash = (model.gaugePct / 100) * circ;

  return (
    <section
      aria-label={`MoneyDeck live telemetry banner for ${sectionLabel}`}
      className="mb-3 tui-pane bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] px-3 py-2"
    >
      {/* Compact 1-row tactical header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-block w-2 h-2 bg-[#0284C7] dark:bg-[#FF8A00] shrink-0" />
          <span className="text-[10px] font-bold uppercase tracking-widest text-[#0284C7] dark:text-[#FF8A00] whitespace-nowrap">
            [{sectionIndex}] {(sectionLabel || sectionId || 'PANEL').toUpperCase()}
          </span>
        </div>

        {/* Concise inline telemetry summary */}
        <div className="hidden xl:flex items-center gap-3 text-[10px] tabular-nums text-[#475569] dark:text-[#9E8264] border-x border-[#CBD5E1] dark:border-[#2C1F12] px-3">
          <span>
            {model.gaugeLabel}:{' '}
            <strong className="text-[#0F172A] dark:text-[#F5E7D6]">{model.gaugePct}%</strong>
          </span>
          {model.bars.slice(0, 2).map((b) => (
            <span key={b.label} className="truncate">
              {b.label}:{' '}
              <strong className="text-[#0F172A] dark:text-[#F5E7D6]">{b.value}</strong>
            </span>
          ))}
          <span className="text-[#64748B] dark:text-[#8B98A5] truncate">
            WS: {activeWs?.name ?? 'Primary'}
          </span>
        </div>

        {/* Primary sector actions */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpen3dHud}
            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase tracking-wider border border-[#38BDF8] dark:border-[#FF8A00]/60 bg-[#E0F2FE] dark:bg-[#FF8A00]/10 text-[#0369A1] dark:text-[#FF8A00] hover:bg-[#BAE6FD] dark:hover:bg-[#FF8A00]/20 transition-colors"
          >
            <Crosshair className="w-3 h-3" aria-hidden="true" />
            <span>[0] 3D Deck</span>
          </button>
          <button
            type="button"
            onClick={() => setAiAuditOpen(true)}
            aria-label={`Open Advanced AI Audit for ${sectionLabel}`}
            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase tracking-wider border border-[#16A34A] dark:border-[#3FB950]/70 bg-[#ECFDF5] dark:bg-[#0F2417] text-[#15803D] dark:text-[#3FB950] hover:bg-[#DCFCE7] dark:hover:bg-[#173624] transition-colors"
          >
            <Bot className="w-3 h-3" aria-hidden="true" />
            <span>AI Audit ({(defaultReasoningPreset || 'balanced').toUpperCase()})</span>
          </button>
          <button
            type="button"
            onClick={toggleMiniHud}
            aria-expanded={miniHudExpanded}
            aria-label={miniHudExpanded ? 'Hide Mini-HUD telemetry strip' : 'Show Mini-HUD telemetry strip'}
            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] uppercase tracking-wider border border-[#CBD5E1] dark:border-[#2C1F12] text-[#475569] dark:text-[#9E8264] hover:border-[#0284C7] dark:hover:border-[#FF8A00] hover:text-[#0F172A] dark:hover:text-[#F5E7D6] transition-colors"
          >
            {miniHudExpanded ? (
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            )}
            <span>HUD</span>
          </button>
        </div>
      </div>

      {/* Optional expandable full Mini-HUD canvas, gauge & 32-cell matrix */}
      {miniHudExpanded && (
        <div className="mt-2.5 pt-2.5 border-t border-[#CBD5E1] dark:border-[#2C1F12] grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-4 flex items-center gap-3 border-b lg:border-b-0 lg:border-r border-[#CBD5E1] dark:border-[#2C1F12] pb-2.5 lg:pb-0 lg:pr-3">
            <canvas
              ref={canvasRef}
              width={84}
              height={72}
              data-testid={`subdeck-canvas-${model.canvasMode}`}
              className="w-[80px] h-[68px] shrink-0 bg-[#F4F7FB] dark:bg-[#050507] border border-[#CBD5E1] dark:border-[#2C1F12]"
            />
            <div className="min-w-0 flex-1 space-y-1 text-[10px] text-[#475569] dark:text-[#9E8264]">
              <p className="font-bold text-[#0F172A] dark:text-[#F5E7D6] truncate">
                {model.matrixTitle}
              </p>
              <p className="truncate">{model.footerLeft}</p>
              <p className="text-[#0284C7] dark:text-[#FF8A00] font-semibold truncate">
                {model.footerRight}
              </p>
            </div>
          </div>

          <div className="lg:col-span-5 flex items-center gap-3.5 border-b lg:border-b-0 lg:border-r border-[#CBD5E1] dark:border-[#2C1F12] pb-2.5 lg:pb-0 lg:pr-3">
            <div className="relative w-[68px] h-[68px] shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 72 72" className="w-full h-full -rotate-90">
                <circle
                  cx="36"
                  cy="36"
                  r={r}
                  fill="none"
                  stroke={isDark ? '#261409' : '#E2E8F0'}
                  strokeWidth="6"
                />
                <circle
                  cx="36"
                  cy="36"
                  r={r}
                  fill="none"
                  stroke={isDark ? '#FF4D00' : '#0284C7'}
                  strokeWidth="6"
                  strokeDasharray={`${dash} ${circ}`}
                  strokeLinecap="butt"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-display text-xs font-bold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums">
                  {model.gaugePct}%
                </span>
                <span className="text-[7px] uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
                  {model.gaugeLabel}
                </span>
              </div>
            </div>

            <div className="flex-1 grid grid-cols-2 gap-x-3 gap-y-1.5">
              {model.bars.map((b) => (
                <div key={b.label} className="space-y-0.5">
                  <div className="flex items-center justify-between text-[9px] tabular-nums">
                    <span className="text-[#64748B] dark:text-[#9E8264] truncate">{b.label}</span>
                    <span className="text-[#0F172A] dark:text-[#F5E7D6] font-bold ml-1">{b.value}</span>
                  </div>
                  <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C1209] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#0284C7] to-[#38BDF8] dark:from-[#FF4500] dark:to-[#FF9E00]"
                      style={{ width: `${Math.max(0, Math.min(100, b.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-3 space-y-1.5">
            <div className="flex items-center justify-between text-[9px] uppercase tracking-wider tabular-nums gap-1">
              <span className="text-[#0284C7] dark:text-[#FF8A00] font-bold truncate">
                ◆ {model.matrixTitle}
              </span>
              <span className="text-[#64748B] dark:text-[#9E8264] shrink-0">
                {model.matrixRightTag}
              </span>
            </div>
            <div
              className="grid gap-1"
              style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}
            >
              {model.cells.map((cell, idx) => (
                <div
                  key={idx}
                  title={cell.tooltip}
                  className={`h-3 border border-[#CBD5E1] dark:border-[#2C1F12] ${getCellColorClass(
                    cell.level
                  )}`}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      <PanelAiAuditDrawer
        open={aiAuditOpen}
        onClose={() => setAiAuditOpen(false)}
        token={token}
        sectionId={sectionId}
        sectionLabel={sectionLabel}
        connections={connections}
        defaultReasoningPreset={defaultReasoningPreset}
        onSendCommandToWorkbench={onSendCommandToWorkbench}
        onAuditUpdated={onAuditUpdated}
      />
    </section>
  );
}
