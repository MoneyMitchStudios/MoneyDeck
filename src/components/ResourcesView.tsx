import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpDown,
  Bot,
  Cpu,
  Download,
  HardDrive,
  MemoryStick,
  Monitor,
  Network,
  Pause,
  Play,
  RefreshCw,
  Search,
  Server,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useIsDarkTheme } from '../lib/useIsDarkTheme';
import { usePrivacy } from '../lib/PrivacyContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import { lerpNumberArray, lerpScalar } from '../lib/telemetryMath';
import { useToast } from '../lib/ToastContext';
import { PanelAiAuditDrawer } from './PanelAiAuditDrawer';
import type {
  ApiConnectionConfig,
  ReasoningPreset,
  ResourceAlertThresholds,
  ResourceSnapshot,
} from '../types/moneydeck';

interface ResourcesViewProps {
  token: string;
  alerts?: ResourceAlertThresholds;
  connections?: ApiConnectionConfig[];
  reasoningPreset?: ReasoningPreset;
  onSendCommandToWorkbench?: (command: string, label?: string) => void;
  onAuditUpdated?: () => void;
}

const MAX_HISTORY_POINTS = 45;

type PollCadenceMs = 1000 | 2000 | 5000;

function formatBytesPerSec(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  if (bytesPerSec < 1024 * 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

function formatTotalMb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function formatUptime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function getThresholdTextClass(pct: number): string {
  if (pct >= 85) return 'text-[#DC2626] dark:text-[#F85149]';
  if (pct >= 65) return 'text-[#D97706] dark:text-[#D29922]';
  return 'text-[#0284C7] dark:text-[#3FB950]';
}

function getThresholdBarClass(pct: number): string {
  if (pct >= 85) return 'bg-[#DC2626] dark:bg-[#F85149]';
  if (pct >= 65) return 'bg-[#D97706] dark:bg-[#D29922]';
  return 'bg-[#0284C7] dark:bg-[#3FB950]';
}

function getThresholdStrokeColor(pct: number, isDark: boolean): string {
  if (pct >= 85) return isDark ? '#FF3B1D' : '#DC2626';
  if (pct >= 65) return isDark ? '#FFB020' : '#D97706';
  return isDark ? '#FF8A00' : '#0284C7';
}

interface LiveAreaChartProps {
  primaryValues: number[];
  secondaryValues?: number[];
  maxValue: number;
  primaryStroke: string;
  secondaryStroke?: string;
  live: boolean;
  ariaLabel: string;
  topAxisLabel: string;
  midAxisLabel: string;
  height?: number;
}

function LiveAreaChart({
  primaryValues,
  secondaryValues,
  maxValue,
  primaryStroke,
  secondaryStroke,
  live,
  ariaLabel,
  topAxisLabel,
  midAxisLabel,
  height = 112,
}: LiveAreaChartProps) {
  const gradId = useId().replace(/:/g, '');
  const width = 420;
  const padTop = 8;
  const padBottom = 8;
  const plotHeight = height - padTop - padBottom;
  const safeMax = Math.max(maxValue, 1);

  const buildPoints = (values: number[]) => {
    const padded =
      values.length >= MAX_HISTORY_POINTS
        ? values.slice(-MAX_HISTORY_POINTS)
        : [...Array(MAX_HISTORY_POINTS - values.length).fill(values[0] ?? 0), ...values];

    return padded.map((v, idx) => {
      const clamped = Math.max(0, Math.min(safeMax, v));
      const x = (idx / (MAX_HISTORY_POINTS - 1)) * width;
      const y = padTop + plotHeight - (clamped / safeMax) * plotHeight;
      return { x, y };
    });
  };

  const primaryPts = buildPoints(primaryValues);
  const primaryLine = primaryPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const primaryArea = `0,${(padTop + plotHeight).toFixed(1)} ${primaryLine} ${width},${(
    padTop + plotHeight
  ).toFixed(1)}`;
  const primaryHead = primaryPts[primaryPts.length - 1];

  const secondaryPts = secondaryValues ? buildPoints(secondaryValues) : null;
  const secondaryLine = secondaryPts
    ? secondaryPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
    : null;
  const secondaryArea =
    secondaryLine !== null
      ? `0,${(padTop + plotHeight).toFixed(1)} ${secondaryLine} ${width},${(
          padTop + plotHeight
        ).toFixed(1)}`
      : null;
  const secondaryHead = secondaryPts ? secondaryPts[secondaryPts.length - 1] : null;

  return (
    <div className="relative bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-2">
      <div className="flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#6E7B88] tabular-nums mb-1 px-0.5">
        <span>{topAxisLabel}</span>
        <span>{midAxisLabel}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[108px] block overflow-visible"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={`prim-${gradId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryStroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={primaryStroke} stopOpacity="0.02" />
          </linearGradient>
          {secondaryStroke && (
            <linearGradient id={`sec-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={secondaryStroke} stopOpacity="0.22" />
              <stop offset="100%" stopColor={secondaryStroke} stopOpacity="0.01" />
            </linearGradient>
          )}
        </defs>

        {/* Reference gridlines */}
        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + plotHeight * ratio;
          return (
            <line
              key={ratio}
              x1={0}
              y1={y}
              x2={width}
              y2={y}
              stroke="currentColor"
              className="text-[#CBD2D9] dark:text-[#212B33]"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          );
        })}

        {/* Secondary series (underneath primary) */}
        {secondaryArea && secondaryLine && secondaryStroke && (
          <>
            <polygon points={secondaryArea} fill={`url(#sec-${gradId})`} />
            <polyline
              points={secondaryLine}
              fill="none"
              stroke={secondaryStroke}
              strokeWidth="1.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </>
        )}

        {/* Primary series */}
        <polygon points={primaryArea} fill={`url(#prim-${gradId})`} />
        <polyline
          points={primaryLine}
          fill="none"
          stroke={primaryStroke}
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Animated live head beacons */}
        {secondaryHead && secondaryStroke && (
          <circle cx={secondaryHead.x} cy={secondaryHead.y} r="3" fill={secondaryStroke} />
        )}
        {primaryHead && (
          <g>
            {live && (
              <circle
                cx={primaryHead.x}
                cy={primaryHead.y}
                r="6"
                fill={primaryStroke}
                fillOpacity="0.25"
                className="animate-pulse"
              />
            )}
            <circle cx={primaryHead.x} cy={primaryHead.y} r="3.2" fill={primaryStroke} />
          </g>
        )}
      </svg>
    </div>
  );
}

interface RadialGaugeProps {
  pct: number;
  label: string;
  sublabel: string;
  isDark: boolean;
}

function RadialGauge({ pct, label, sublabel, isDark }: RadialGaugeProps) {
  const clamped = Math.max(0, Math.min(100, pct));
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clamped / 100) * circumference;
  const strokeColor = getThresholdStrokeColor(clamped, isDark);

  return (
    <div className="relative w-[118px] h-[118px] shrink-0 flex items-center justify-center">
      <svg
        viewBox="0 0 110 110"
        className="w-full h-full -rotate-90"
        role="img"
        aria-label={`${label}: ${clamped.toFixed(1)} percent`}
      >
        <circle
          cx="55"
          cy="55"
          r={radius}
          fill="none"
          stroke="currentColor"
          className="text-[#E2E8F0] dark:text-[#1D262E]"
          strokeWidth="8"
        />
        <circle
          cx="55"
          cy="55"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="8"
          strokeLinecap="butt"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className="transition-[stroke-dashoffset] duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className={`font-display text-lg font-bold tabular-nums leading-none ${getThresholdTextClass(clamped)}`}>
          {clamped.toFixed(1)}%
        </span>
        <span className="text-[10px] text-[#475569] dark:text-[#8B98A5] mt-1 tabular-nums">
          {sublabel}
        </span>
      </div>
    </div>
  );
}

export function ResourcesView({
  token,
  alerts,
  connections = [],
  reasoningPreset = 'balanced',
  onSendCommandToWorkbench,
  onAuditUpdated,
}: ResourcesViewProps) {
  const isDark = useIsDarkTheme();
  const { mHost, mIp, mPath } = usePrivacy();
  const { pushToast } = useToast();
  const { resourceHistory: storeHistory, refreshResources } = useTelemetryStore();
  const thresholds: ResourceAlertThresholds = alerts ?? {
    cpuPct: 85,
    ramPct: 85,
    gpuTempC: 82,
    diskPct: 90,
  };
  const [history, setHistory] = useState<ResourceSnapshot[]>(() => storeHistory);
  const [paused, setPaused] = useState(false);
  const [cadenceMs, setCadenceMs] = useState<PollCadenceMs>(1000);
  const [error, setError] = useState<string | null>(null);
  const [sampling, setSampling] = useState(false);
  const [hoveredBlock, setHoveredBlock] = useState<number | null>(null);
  const [procSearch, setProcSearch] = useState('');
  const [procSort, setProcSort] = useState<'memory' | 'cpu' | 'pid' | 'name'>('memory');
  const [procSortAsc, setProcSortAsc] = useState(false);
  const [pendingKillProc, setPendingKillProc] = useState<{ pid: number; name: string } | null>(null);
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const [aiAuditOpen, setAiAuditOpen] = useState(false);
  const [alertHistory, setAlertHistory] = useState<
    Array<{ id: string; timestamp: string; messages: string[] }>
  >([]);
  const inFlightRef = useRef(false);
  const lastAlertTsRef = useRef<string | null>(null);
  const dieCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync live SSE stream from global TelemetryStore whenever not paused (1s cadence)
  useEffect(() => {
    if (paused) return;
    if (storeHistory.length > 0 && (cadenceMs === 1000 || history.length === 0)) {
      setHistory(storeHistory.slice(-MAX_HISTORY_POINTS));
    }
  }, [storeHistory, paused, cadenceMs, history.length]);

  const fetchSample = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setSampling(true);
    try {
      const snap = await refreshResources(true);
      if (snap) {
        setHistory((prev) => {
          const next = [...prev, snap];
          return next.length > MAX_HISTORY_POINTS ? next.slice(-MAX_HISTORY_POINTS) : next;
        });
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sample host hardware telemetry.');
    } finally {
      inFlightRef.current = false;
      setSampling(false);
    }
  }, [refreshResources]);

  // If global store wasn't populated yet on mount, trigger a single sample
  useEffect(() => {
    if (storeHistory.length === 0) {
      void fetchSample();
    }
  }, [storeHistory.length, fetchSample]);

  // Slower custom polling loop (2s / 5s) when user selects non-1s cadence
  useEffect(() => {
    if (paused || cadenceMs === 1000) return;
    const timer = window.setInterval(() => {
      void fetchSample();
    }, cadenceMs);
    return () => window.clearInterval(timer);
  }, [paused, cadenceMs, fetchSample]);

  const latest = history[history.length - 1] ?? null;

  const cpuSeries = useMemo(() => history.map((h) => h.cpu.totalPct), [history]);
  const memSeries = useMemo(() => history.map((h) => h.memory.usedPct), [history]);
  const gpuSeries = useMemo(() => history.map((h) => h.gpu.utilizationPct), [history]);
  const netRxSeries = useMemo(() => history.map((h) => h.network.rxBytesPerSec), [history]);
  const netTxSeries = useMemo(() => history.map((h) => h.network.txBytesPerSec), [history]);

  const netPeakScale = useMemo(() => {
    const peak = Math.max(1024, ...netRxSeries, ...netTxSeries);
    // Add 20% headroom so live curves don't clip the ceiling
    return peak * 1.2;
  }, [netRxSeries, netTxSeries]);

  const maxProcMemMb = useMemo(() => {
    if (!latest || latest.topProcesses.length === 0) return 1;
    return Math.max(1, ...latest.topProcesses.map((p) => p.memoryMb));
  }, [latest]);

  const lastTimeLabel = latest
    ? new Date(latest.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '--:--:--';

  const activeAlerts = useMemo(() => {
    if (!latest) return [];
    const list: string[] = [];
    if (latest.cpu.totalPct >= thresholds.cpuPct) {
      list.push(`CPU at ${latest.cpu.totalPct.toFixed(1)}% (threshold ≥ ${thresholds.cpuPct}%)`);
    }
    if (latest.memory.usedPct >= thresholds.ramPct) {
      list.push(`RAM at ${latest.memory.usedPct.toFixed(1)}% (threshold ≥ ${thresholds.ramPct}%)`);
    }
    if (
      latest.gpu.available &&
      latest.gpu.temperatureC !== null &&
      latest.gpu.temperatureC >= thresholds.gpuTempC
    ) {
      list.push(`GPU temp at ${latest.gpu.temperatureC}°C (threshold ≥ ${thresholds.gpuTempC}°C)`);
    }
    for (const vol of latest.disks) {
      if (vol.usedPct >= thresholds.diskPct) {
        list.push(`Disk ${vol.mount} at ${vol.usedPct.toFixed(1)}% (threshold ≥ ${thresholds.diskPct}%)`);
      }
    }
    return list;
  }, [latest, thresholds]);

  useEffect(() => {
    if (!latest || activeAlerts.length === 0) return;
    if (lastAlertTsRef.current === latest.timestamp) return;
    lastAlertTsRef.current = latest.timestamp;
    setAlertHistory((prev) => [
      { id: `${latest.timestamp}-${prev.length}`, timestamp: latest.timestamp, messages: activeAlerts },
      ...prev.slice(0, 24),
    ]);
  }, [latest, activeAlerts]);

  const sortedProcesses = useMemo(() => {
    if (!latest) return [];
    const q = procSearch.trim().toLowerCase();
    const filtered = latest.topProcesses.filter((p) => {
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || String(p.pid).includes(q);
    });
    const dir = procSortAsc ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (procSort === 'cpu') return (a.cpuPct - b.cpuPct) * dir;
      if (procSort === 'pid') return (a.pid - b.pid) * dir;
      if (procSort === 'name') return a.name.localeCompare(b.name) * dir;
      return (a.memoryMb - b.memoryMb) * dir;
    });
  }, [latest, procSearch, procSort, procSortAsc]);

  function toggleProcSort(col: 'memory' | 'cpu' | 'pid' | 'name') {
    if (procSort === col) {
      setProcSortAsc((prev) => !prev);
    } else {
      setProcSort(col);
      setProcSortAsc(col === 'name' || col === 'pid');
    }
  }

  function handleExportCsv() {
    if (history.length === 0) {
      pushToast('No telemetry samples collected yet.', 'warning');
      return;
    }
    const headers = [
      'timestamp',
      'cpu_pct',
      'ram_used_pct',
      'ram_used_gb',
      'ram_total_gb',
      'gpu_pct',
      'gpu_temp_c',
      'net_rx_bytes_per_sec',
      'net_tx_bytes_per_sec',
    ];
    const rows = history.map((h) => [
      h.timestamp,
      h.cpu.totalPct.toFixed(2),
      h.memory.usedPct.toFixed(2),
      h.memory.usedGb.toFixed(2),
      h.memory.totalGb.toFixed(2),
      h.gpu.available ? h.gpu.utilizationPct.toFixed(2) : '',
      h.gpu.temperatureC !== null ? String(h.gpu.temperatureC) : '',
      String(Math.round(h.network.rxBytesPerSec)),
      String(Math.round(h.network.txBytesPerSec)),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moneydeck-telemetry-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast(`Exported ${history.length} telemetry samples to CSV.`, 'success');
  }

  async function handleKillProcess(pid: number, name: string) {
    setPendingKillProc(null);
    setKillingPid(pid);
    try {
      const res = await api.killHostProcess(token, pid, true);
      pushToast(res.message || `Terminated ${name} (PID ${pid}).`, res.ok ? 'success' : 'error');
      void fetchSample();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : `Failed to end process ${pid}.`, 'error');
    } finally {
      setKillingPid(null);
    }
  }

  const dieMetricsRef = useRef({
    cpuPct: latest?.cpu.totalPct ?? 0,
    ramPct: latest?.memory.usedPct ?? 0,
    cores: latest?.cpu.cores ?? [],
    isDark,
    paused,
  });
  dieMetricsRef.current = {
    cpuPct: latest?.cpu.totalPct ?? 0,
    ramPct: latest?.memory.usedPct ?? 0,
    cores: latest?.cpu.cores ?? [],
    isDark,
    paused,
  };

  // 3D Isometric Processor Die & Thermal Vector Canvas (60fps Lerp Interpolated + IntersectionObserver Gated)
  useEffect(() => {
    const canvas = dieCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let angle = 0.6;
    let isVisible = true;
    let smoothCpu = dieMetricsRef.current.cpuPct;
    let smoothRam = dieMetricsRef.current.ramPct;
    let smoothCores: number[] = dieMetricsRef.current.cores.map((c) => c.usagePct);

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) isVisible = entry.isIntersecting;
      },
      { threshold: 0.05 }
    );
    io.observe(canvas);

    const verts: Array<[number, number, number]> = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
    ];
    const edges: Array<[number, number]> = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];

    const renderDie = () => {
      const m = dieMetricsRef.current;
      if ((document.hidden || !isVisible) && !m.paused) {
        animId = window.requestAnimationFrame(renderDie);
        return;
      }

      smoothCpu = lerpScalar(smoothCpu, m.cpuPct, 0.14);
      smoothRam = lerpScalar(smoothRam, m.ramPct, 0.14);
      smoothCores = lerpNumberArray(
        smoothCores,
        m.cores.map((c) => c.usagePct),
        0.16
      );

      const cpuFactor = Math.max(0, Math.min(1, smoothCpu / 100));
      const ramFactor = Math.max(0, Math.min(1, smoothRam / 100));

      if (!m.paused) {
        // Real CPU load drives rotational velocity smoothly at 60fps
        angle += 0.006 + cpuFactor * 0.024;
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.52;

      // Outer tactical ring + 60fps interpolated per-core radial ticks
      ctx.strokeStyle = m.isDark ? 'rgba(255, 138, 0, 0.22)' : 'rgba(2, 132, 199, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 16, 62, 24, 0, 0, Math.PI * 2);
      ctx.stroke();

      const coreCount = Math.min(16, smoothCores.length);
      for (let i = 0; i < coreCount; i++) {
        const coreLoad = Math.max(0, Math.min(1, (smoothCores[i] ?? 0) / 100));
        const theta = (i / Math.max(1, coreCount)) * Math.PI * 2 + angle * 0.4;
        const x0 = cx + Math.cos(theta) * 58;
        const y0 = cy + 16 + Math.sin(theta) * 22;
        const barH = 3 + coreLoad * 14;
        ctx.strokeStyle =
          coreLoad > 0.75
            ? m.isDark
              ? '#FF3B1D'
              : '#DC2626'
            : m.isDark
              ? '#FF8A00'
              : '#0284C7';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0, y0 - barH);
        ctx.stroke();
      }

      // 3D Isometric Hyper-Cube (Outer die + Inner core scaled by real RAM utilization)
      const drawCube = (scale: number, stroke: string, fillRgb: string, fillAlpha: number) => {
        const cosY = Math.cos(angle);
        const sinY = Math.sin(angle);
        const cosX = Math.cos(0.48);
        const sinX = Math.sin(0.48);

        const proj = verts.map(([x, y, z]) => {
          const rx = x * cosY - z * sinY;
          const rz = x * sinY + z * cosY;
          const ry = y * cosX - rz * sinX;
          return {
            x: cx + rx * scale,
            y: cy + ry * scale,
          };
        });

        ctx.fillStyle = `rgba(${fillRgb}, ${fillAlpha})`;
        ctx.beginPath();
        ctx.moveTo(proj[0].x, proj[0].y);
        ctx.lineTo(proj[1].x, proj[1].y);
        ctx.lineTo(proj[5].x, proj[5].y);
        ctx.lineTo(proj[4].x, proj[4].y);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.25;
        for (const [a, b] of edges) {
          ctx.beginPath();
          ctx.moveTo(proj[a].x, proj[a].y);
          ctx.lineTo(proj[b].x, proj[b].y);
          ctx.stroke();
        }

        ctx.fillStyle = m.isDark ? '#FFD166' : '#0369A1';
        for (const p of proj) {
          ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
        }
      };

      const innerCoreScale = 10 + ramFactor * 16; // 10px at 0% RAM -> 26px at 100% RAM
      if (m.isDark) {
        drawCube(34, 'rgba(255, 138, 0, 0.85)', '255, 138, 0', 0.12 + cpuFactor * 0.14);
        drawCube(innerCoreScale, 'rgba(255, 77, 0, 0.95)', '255, 138, 0', 0.22 + ramFactor * 0.2);
      } else {
        drawCube(34, 'rgba(2, 132, 199, 0.88)', '14, 165, 233', 0.12 + cpuFactor * 0.14);
        drawCube(innerCoreScale, 'rgba(3, 105, 161, 0.96)', '2, 132, 199', 0.2 + ramFactor * 0.2);
      }

      if (!m.paused) {
        animId = window.requestAnimationFrame(renderDie);
      }
    };

    renderDie();
    return () => {
      window.cancelAnimationFrame(animId);
      io.disconnect();
    };
  }, [isDark, paused, Boolean(latest)]);

  return (
    <div className="space-y-4">
      {/* Live Telemetry Control Bar */}
      <section
        aria-label="Resource telemetry stream controls"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-3 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                paused
                  ? 'bg-[#94A3B8] dark:bg-[#4B5865]'
                  : 'bg-[#1E6F3C] dark:bg-[#3FB950] animate-pulse'
              }`}
              aria-hidden="true"
            />
            <span className="font-display font-semibold text-[#111820] dark:text-[#E6EDF3] whitespace-nowrap">
              {paused ? 'Paused' : 'Live Stream'}
            </span>
          </div>

          {latest && (
            <>
              <span className="text-[#475569] dark:text-[#8B98A5] flex items-center gap-1.5 whitespace-nowrap">
                <Server className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{mHost(latest.hostname)}</span>
              </span>
              <span className="text-[#475569] dark:text-[#8B98A5] tabular-nums whitespace-nowrap">
                Up {formatUptime(latest.uptimeSeconds)}
              </span>
              <span className="text-[#64748B] dark:text-[#6E7B88] tabular-nums whitespace-nowrap">
                Sample {history.length}/{MAX_HISTORY_POINTS} · {lastTimeLabel}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
            role="group"
            aria-label="Polling interval"
          >
            {([1000, 2000, 5000] as PollCadenceMs[]).map((ms) => {
              const active = cadenceMs === ms;
              return (
                <button
                  key={ms}
                  type="button"
                  onClick={() => setCadenceMs(ms)}
                  aria-pressed={active}
                  className={`px-2.5 py-1 text-[11px] font-medium tabular-nums transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#111820] text-[#E6EDF3] dark:bg-[#1E293B] dark:text-[#3FB950]'
                      : 'bg-transparent text-[#475569] dark:text-[#8B98A5] hover:bg-[#EAECE8] dark:hover:bg-[#161D24]'
                  }`}
                >
                  {ms / 1000}s
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#EAECE8] dark:hover:bg-[#161D24] transition-colors whitespace-nowrap"
          >
            {paused ? (
              <>
                <Play className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
                <span>Resume</span>
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 text-[#B45309] dark:text-[#D29922]" aria-hidden="true" />
                <span>Pause</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={fetchSample}
            disabled={sampling}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#EAECE8] dark:hover:bg-[#161D24] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${sampling ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Sample Now</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={history.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#EAECE8] dark:hover:bg-[#161D24] disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setAiAuditOpen(true)}
            aria-label="Open Advanced AI Audit for Hardware Telemetry"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#16A34A] dark:border-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417] text-[#15803D] dark:text-[#3FB950] hover:bg-[#DCFCE7] dark:hover:bg-[#173624] transition-colors whitespace-nowrap"
          >
            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI Audit ({reasoningPreset.toUpperCase()})</span>
          </button>
        </div>
      </section>

      <PanelAiAuditDrawer
        open={aiAuditOpen}
        onClose={() => setAiAuditOpen(false)}
        token={token}
        sectionId="resources"
        sectionLabel="Hardware Telemetry"
        connections={connections}
        defaultReasoningPreset={reasoningPreset}
        onSendCommandToWorkbench={onSendCommandToWorkbench}
        onAuditUpdated={onAuditUpdated}
      />

      {error && (
        <div
          role="alert"
          className="bg-[#FEF2F2] dark:bg-[#2B1215] border border-[#F85149] tui-pane px-4 py-2.5 text-xs text-[#B91C1C] dark:text-[#F85149]"
        >
          {error}
        </div>
      )}

      {activeAlerts.length > 0 ? (
        <div
          role="alert"
          className="bg-[#FFFBEB] dark:bg-[#241B0B] border border-[#D29922] tui-pane px-4 py-2.5 text-xs text-[#92400E] dark:text-[#D29922] flex flex-wrap items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold">Resource Alert Triggered:</span>
          <span>{activeAlerts.join(' · ')}</span>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 text-[11px] text-[#475569] dark:text-[#8B98A5] flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>
            Alert Thresholds Active: CPU ≥ {thresholds.cpuPct}% · RAM ≥ {thresholds.ramPct}% · GPU ≥ {thresholds.gpuTempC}°C · Disk ≥ {thresholds.diskPct}%
          </span>
          <span className="text-[#1E6F3C] dark:text-[#3FB950] font-semibold">All sensors nominal</span>
        </div>
      )}

      {alertHistory.length > 0 && (
        <section
          aria-label="Resource alert threshold history"
          className="bg-white dark:bg-[#101418] border border-[#D29922]/50 tui-pane px-4 py-2.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-[#92400E] dark:text-[#D29922] uppercase">
              Threshold Alert History ({alertHistory.length})
            </span>
            <button
              type="button"
              onClick={() => setAlertHistory([])}
              className="text-[#64748B] hover:text-[#111820] dark:hover:text-[#E6EDF3] text-[10px]"
            >
              Clear Log
            </button>
          </div>
          <div className="max-h-24 overflow-y-auto console-scroll space-y-1 text-[11px] tabular-nums">
            {alertHistory.map((ev) => (
              <div key={ev.id} className="flex items-baseline gap-2 text-[#475569] dark:text-[#C9D1D9]">
                <span className="text-[10px] text-[#64748B] shrink-0">
                  {new Date(ev.timestamp).toLocaleTimeString()}
                </span>
                <span className="truncate">{ev.messages.join(' · ')}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {!latest ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-64 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <>
          {/* FELDMAN MESH 3-COLUMN HARDWARE SINGULARITY & THERMAL MATRIX DECK */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* LEFT: 3D ISOMETRIC DIE TOPOLOGY */}
            <section className="lg:col-span-3 hud-reticle tui-pane bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
                  ◆ 3D DIE TOPOLOGY // NODE
                </span>
                <span className="text-[10px] font-bold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums">
                  {latest.arch.toUpperCase()} · {latest.cpu.cores.length}C
                </span>
              </div>
              <div className="flex items-center gap-3 py-1">
                <canvas
                  ref={dieCanvasRef}
                  width={150}
                  height={124}
                  className="w-[140px] h-[116px] shrink-0"
                />
                <div className="flex-1 space-y-1.5 text-[10px] tabular-nums">
                  <div>
                    <span className="block text-[#64748B] dark:text-[#9E8264]">CPU COMPUTE</span>
                    <span className="font-display text-sm font-bold text-[#0284C7] dark:text-[#FF8A00]">
                      {latest.cpu.totalPct.toFixed(1)}%
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#64748B] dark:text-[#9E8264]">RAM ALLOCATED</span>
                    <span className="font-display text-sm font-bold text-[#0F172A] dark:text-[#F5E7D6]">
                      {latest.memory.usedGb.toFixed(1)} / {latest.memory.totalGb.toFixed(0)} GB
                    </span>
                  </div>
                  <div>
                    <span className="block text-[#64748B] dark:text-[#9E8264]">NODE RUNTIME RSS</span>
                    <span className="font-display text-xs font-bold text-[#0369A1] dark:text-[#FFD166]">
                      {latest.memory.processRssMb} MB
                    </span>
                  </div>
                </div>
              </div>
              <div className="pt-1.5 border-t border-[#E2E8F0] dark:border-[#2C1F12] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264] tabular-nums">
                <span>HOST: {mHost(latest.hostname)}</span>
                <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold">UP {formatUptime(latest.uptimeSeconds)}</span>
              </div>
            </section>

            {/* CENTER: FELDMAN CIRCULAR THERMAL & HEADROOM INTEGRITY RING GAUGE */}
            <section className="lg:col-span-5 hud-reticle tui-pane bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
                  ◆ MESH FILTER // HARDWARE HEADROOM & INTEGRITY
                </span>
                <span className="text-[10px] text-[#64748B] dark:text-[#9E8264] tabular-nums">
                  CADENCE {cadenceMs / 1000}S
                </span>
              </div>

              <div className="grid grid-cols-12 items-center gap-2 py-2">
                {/* Left 4 Subsystem Bars (100% real sensors, zero fabricated fallbacks) */}
                <div className="col-span-4 space-y-1.5">
                  {[
                    { label: 'CPU CORE', val: `${Math.round(latest.cpu.totalPct)}%`, pct: Math.round(latest.cpu.totalPct) },
                    { label: 'RAM POOL', val: `${Math.round(latest.memory.usedPct)}%`, pct: Math.round(latest.memory.usedPct) },
                    {
                      label: 'GPU 3D',
                      val: latest.gpu.available ? `${Math.round(latest.gpu.utilizationPct)}%` : 'N/A',
                      pct: latest.gpu.available ? Math.round(latest.gpu.utilizationPct) : 0,
                    },
                    {
                      label: 'VRAM BUS',
                      val: latest.gpu.available ? `${Math.round(latest.gpu.memoryUsedPct)}%` : 'N/A',
                      pct: latest.gpu.available ? Math.round(latest.gpu.memoryUsedPct) : 0,
                    },
                  ].map((b) => (
                    <div key={b.label} className="space-y-0.5">
                      <div className="flex justify-between text-[9px] tabular-nums">
                        <span className="text-[#475569] dark:text-[#9E8264]">{b.label}</span>
                        <span className="text-[#0F172A] dark:text-[#F5E7D6] font-bold">{b.val}</span>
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

                {/* Center Circular Ring Gauge */}
                <div className="col-span-4 flex flex-col items-center justify-center">
                  {(() => {
                    const headroomPct = Math.max(
                      5,
                      Math.min(
                        99.9,
                        Number(
                          (
                            100 -
                            (latest.cpu.totalPct * 0.45 + latest.memory.usedPct * 0.55) * 0.35
                          ).toFixed(1)
                        )
                      )
                    );
                    const r = 42;
                    const circ = 2 * Math.PI * r;
                    const dash = (headroomPct / 100) * circ;
                    return (
                      <div className="relative w-28 h-28 flex items-center justify-center">
                        <svg viewBox="0 0 110 110" className="w-full h-full -rotate-90">
                          <circle
                            cx="55"
                            cy="55"
                            r="47"
                            fill="none"
                            stroke={isDark ? 'rgba(255, 138, 0, 0.16)' : 'rgba(2, 132, 199, 0.24)'}
                            strokeWidth="1"
                            strokeDasharray="2 3"
                          />
                          <circle
                            cx="55"
                            cy="55"
                            r={r}
                            fill="none"
                            stroke={isDark ? '#261409' : '#E2E8F0'}
                            strokeWidth="9"
                          />
                          <circle
                            cx="55"
                            cy="55"
                            r={r}
                            fill="none"
                            stroke={isDark ? '#FF4D00' : '#0284C7'}
                            strokeWidth="9"
                            strokeDasharray={`${dash} ${circ}`}
                            strokeLinecap="butt"
                          />
                          <circle
                            cx="55"
                            cy="55"
                            r="33"
                            fill={isDark ? 'rgba(255, 77, 0, 0.08)' : 'rgba(14, 165, 233, 0.08)'}
                            stroke={isDark ? 'rgba(255, 138, 0, 0.3)' : 'rgba(56, 189, 248, 0.45)'}
                            strokeWidth="1"
                          />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                          <span className="font-display text-base font-bold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums">
                            {headroomPct}%
                          </span>
                          <span className="text-[8px] uppercase tracking-widest font-semibold text-[#0284C7] dark:text-[#FF8A00]">
                            NOMINAL
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Right 4 Subsystem Bars (100% real sensors) */}
                <div className="col-span-4 space-y-1.5">
                  {[
                    {
                      label: 'NET RX',
                      val: formatBytesPerSec(latest.network.rxBytesPerSec),
                      pct: Math.min(100, Math.round((latest.network.rxBytesPerSec / netPeakScale) * 100)),
                    },
                    {
                      label: 'NET TX',
                      val: formatBytesPerSec(latest.network.txBytesPerSec),
                      pct: Math.min(100, Math.round((latest.network.txBytesPerSec / netPeakScale) * 100)),
                    },
                    {
                      label: 'DISK I/O',
                      val: latest.disks[0] ? `${latest.disks[0].usedPct.toFixed(0)}%` : 'N/A',
                      pct: latest.disks[0] ? Math.round(latest.disks[0].usedPct) : 0,
                    },
                    {
                      label: 'JS HEAP',
                      val: `${latest.memory.processHeapUsedMb}M`,
                      pct: Math.min(100, Math.round((latest.memory.processHeapUsedMb / 256) * 100)),
                    },
                  ].map((b) => (
                    <div key={b.label} className="space-y-0.5">
                      <div className="flex justify-between text-[9px] tabular-nums">
                        <span className="text-[#475569] dark:text-[#9E8264]">{b.label}</span>
                        <span className="text-[#0284C7] dark:text-[#FF8A00] font-bold">{b.val}</span>
                      </div>
                      <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C1209] overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-[#0EA5E9] to-[#7DD3FC] dark:from-[#FF8A00] dark:to-[#FFD166]"
                          style={{ width: `${Math.max(0, Math.min(100, b.pct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-1.5 border-t border-[#E2E8F0] dark:border-[#2C1F12] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264] tabular-nums">
                <span>LOAD AVG: {latest.cpu.loadAvg1m.toFixed(2)} / {latest.cpu.loadAvg5m.toFixed(2)}</span>
                <span className="text-[#0284C7] dark:text-[#FF8A00] font-bold">PROCS: {latest.topProcesses.length} TRACKED</span>
              </div>
            </section>

            {/* RIGHT: 64-SECTOR REAL CORE & PROCESS MEMORY ALLOCATION HEATMAP */}
            <section className="lg:col-span-4 hud-reticle tui-pane bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 flex flex-col justify-between">
              {(() => {
                const usedRamSlots = Math.round((latest.memory.usedPct / 100) * 32);
                const cells = Array.from({ length: 64 }, (_, idx) => {
                  if (idx < 32) {
                    // Top 2 rows: real per-core CPU load & rolling CPU history
                    const coreCount = Math.max(1, latest.cpu.cores.length);
                    if (idx < coreCount) {
                      const core = latest.cpu.cores[idx];
                      const pct = Math.round(core.usagePct);
                      return {
                        idx,
                        pct,
                        label: `CPU C${core.core} · ${pct}%`,
                      };
                    }
                    const histIdx = history.length - 1 - (idx - coreCount);
                    const histVal = histIdx >= 0 ? Math.round(history[histIdx].cpu.totalPct) : 0;
                    return {
                      idx,
                      pct: histVal,
                      label: histIdx >= 0 ? `CPU T-${idx - coreCount} · ${histVal}%` : 'CPU Sample · Pending',
                    };
                  }
                  // Bottom 2 rows: real RAM allocation pages & top active processes
                  const ramSlot = idx - 32;
                  const allocated = ramSlot < usedRamSlots;
                  const proc = latest.topProcesses[ramSlot];
                  if (proc) {
                    const sharePct = Math.min(100, Math.round((proc.memoryMb / maxProcMemMb) * 100));
                    return {
                      idx,
                      pct: sharePct,
                      label: `PROC ${proc.name} (PID ${proc.pid}) · ${proc.memoryMb.toFixed(0)} MB`,
                    };
                  }
                  return {
                    idx,
                    pct: allocated ? Math.round(latest.memory.usedPct) : 0,
                    label: allocated
                      ? `RAM Page #${ramSlot + 1} · Allocated (${latest.memory.usedPct.toFixed(0)}%)`
                      : `RAM Page #${ramSlot + 1} · Free`,
                  };
                });

                const activeHover = hoveredBlock !== null ? cells[hoveredBlock] : null;
                return (
                  <>
                    <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1.5 gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00] truncate">
                        ◆ MONEY CORE MATRIX // LIVE CORE &amp; PROCESS MAP
                      </span>
                      <span className="text-[10px] text-[#475569] dark:text-[#9E8264] tabular-nums truncate max-w-[160px]">
                        {activeHover ? activeHover.label : `${latest.cpu.cores.length}C · ${usedRamSlots}/32 RAM`}
                      </span>
                    </div>

                    <div
                      className="grid gap-1 py-2"
                      style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}
                    >
                      {cells.map((cell) => {
                        const level =
                          cell.pct >= 80
                            ? 4
                            : cell.pct >= 55
                              ? 3
                              : cell.pct >= 30
                                ? 2
                                : cell.pct >= 8
                                  ? 1
                                  : 0;
                        const bg =
                          level === 4
                            ? 'bg-[#0369A1] border-[#075985] dark:bg-[#FFB000] dark:border-[#24160B] dark:shadow-[0_0_6px_rgba(255,176,0,0.65)]'
                            : level === 3
                              ? 'bg-[#0284C7] border-[#0369A1] dark:bg-[#FF6B00] dark:border-[#24160B]'
                              : level === 2
                                ? 'bg-[#38BDF8] border-[#0EA5E9] dark:bg-[#9E3D00] dark:border-[#24160B]'
                                : level === 1
                                  ? 'bg-[#BAE6FD] border-[#7DD3FC] dark:bg-[#3D1A08] dark:border-[#24160B]'
                                  : 'bg-[#F1F5F9] border-[#E2E8F0] dark:bg-[#160D07] dark:border-[#24160B]';
                        return (
                          <div
                            key={cell.idx}
                            onMouseEnter={() => setHoveredBlock(cell.idx)}
                            onMouseLeave={() => setHoveredBlock(null)}
                            className={`h-4 border transition-colors ${bg}`}
                            title={cell.label}
                          />
                        );
                      })}
                    </div>

                    <div className="pt-1.5 border-t border-[#E2E8F0] dark:border-[#2C1F12] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264] tabular-nums">
                      <span>FREE RAM: {latest.memory.freeGb.toFixed(2)} GB</span>
                      <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold">
                        SAMPLES: {history.length}/{MAX_HISTORY_POINTS}
                      </span>
                    </div>
                  </>
                );
              })()}
            </section>
          </div>

          {/* Primary 2x2 Hardware Telemetry Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* 1. CPU Load & Per-Core Matrix */}
            <section
              aria-labelledby="res-cpu-heading"
              className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
                    <h2 id="res-cpu-heading" className="font-display text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                      CPU Utilization
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate mt-0.5">
                    {latest.cpu.model} · {latest.cpu.cores.length} logical cores
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={`font-display text-xl font-bold tabular-nums leading-none ${getThresholdTextClass(
                      latest.cpu.totalPct
                    )}`}
                  >
                    {latest.cpu.totalPct.toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-[#64748B] dark:text-[#6E7B88] tabular-nums mt-1">
                    load {latest.cpu.loadAvg1m.toFixed(2)} / {latest.cpu.loadAvg5m.toFixed(2)} /{' '}
                    {latest.cpu.loadAvg15m.toFixed(2)}
                  </div>
                </div>
              </div>

              <LiveAreaChart
                primaryValues={cpuSeries}
                maxValue={100}
                primaryStroke={getThresholdStrokeColor(latest.cpu.totalPct, isDark)}
                live={!paused}
                ariaLabel={`Live CPU utilization history, currently ${latest.cpu.totalPct.toFixed(1)} percent`}
                topAxisLabel="100%"
                midAxisLabel="CPU Load History"
              />

              {/* Per-Core Animated Matrix */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  <span>Per-Core Activity</span>
                  <span className="tabular-nums">
                    {latest.cpu.cores[0]?.speedMhz ? `${latest.cpu.cores[0].speedMhz} MHz` : `${latest.arch}`}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-32 overflow-y-auto console-scroll pr-0.5">
                  {latest.cpu.cores.map((core) => (
                    <div
                      key={core.core}
                      className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2 py-1.5 space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px] tabular-nums">
                        <span className="text-[#475569] dark:text-[#8B98A5]">C{core.core}</span>
                        <span className={`font-semibold ${getThresholdTextClass(core.usagePct)}`}>
                          {Math.round(core.usagePct)}%
                        </span>
                      </div>
                      <div className="h-1.5 bg-[#E2E8F0] dark:bg-[#1D262E] overflow-hidden">
                        <div
                          className={`h-full transition-[width] duration-500 ease-out ${getThresholdBarClass(
                            core.usagePct
                          )}`}
                          style={{ width: `${Math.max(2, Math.min(100, core.usagePct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* 2. Memory (RAM) & Node Runtime */}
            <section
              aria-labelledby="res-ram-heading"
              className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <MemoryStick className="w-4 h-4 text-[#1D4ED8] dark:text-[#58A6FF] shrink-0" aria-hidden="true" />
                    <h2 id="res-ram-heading" className="font-display text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                      Memory (RAM)
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums mt-0.5">
                    {latest.memory.usedGb.toFixed(2)} GB used of {latest.memory.totalGb.toFixed(2)} GB
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={`font-display text-xl font-bold tabular-nums leading-none ${getThresholdTextClass(
                      latest.memory.usedPct
                    )}`}
                  >
                    {latest.memory.usedPct.toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-[#64748B] dark:text-[#6E7B88] tabular-nums mt-1">
                    {latest.memory.freeGb.toFixed(2)} GB free
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-4">
                <RadialGauge
                  pct={latest.memory.usedPct}
                  label="RAM Utilization"
                  sublabel={`${latest.memory.usedGb.toFixed(1)}/${latest.memory.totalGb.toFixed(0)} GB`}
                  isDark={isDark}
                />
                <div className="flex-1 w-full min-w-0">
                  <LiveAreaChart
                    primaryValues={memSeries}
                    maxValue={100}
                    primaryStroke={isDark ? '#FF8A00' : '#0284C7'}
                    live={!paused}
                    ariaLabel={`Live RAM usage history, currently ${latest.memory.usedPct.toFixed(1)} percent`}
                    topAxisLabel="100%"
                    midAxisLabel="RAM Allocation History"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-2">
                  <p className="text-[10px] text-[#64748B] dark:text-[#6E7B88]">Used RAM</p>
                  <p className="text-xs font-semibold tabular-nums text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                    {latest.memory.usedGb.toFixed(2)} GB
                  </p>
                </div>
                <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-2">
                  <p className="text-[10px] text-[#64748B] dark:text-[#6E7B88]">Available</p>
                  <p className="text-xs font-semibold tabular-nums text-[#1E6F3C] dark:text-[#3FB950] mt-0.5">
                    {latest.memory.freeGb.toFixed(2)} GB
                  </p>
                </div>
                <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-2">
                  <p className="text-[10px] text-[#64748B] dark:text-[#6E7B88]">Node RSS</p>
                  <p className="text-xs font-semibold tabular-nums text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                    {latest.memory.processRssMb} MB
                  </p>
                </div>
                <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-2">
                  <p className="text-[10px] text-[#64748B] dark:text-[#6E7B88]">JS Heap</p>
                  <p className="text-xs font-semibold tabular-nums text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                    {latest.memory.processHeapUsedMb} MB
                  </p>
                </div>
              </div>
            </section>

            {/* 3. Network Throughput (Live RX / TX) */}
            <section
              aria-labelledby="res-net-heading"
              className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Network className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
                    <h2 id="res-net-heading" className="font-display text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                      Network Throughput
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums mt-0.5">
                    Total RX {formatTotalMb(latest.network.totalRxMb)} · TX {formatTotalMb(latest.network.totalTxMb)}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0 tabular-nums text-right">
                  <div>
                    <div className="text-[10px] text-[#1E6F3C] dark:text-[#3FB950]">RX Down</div>
                    <div className="font-display text-sm font-bold text-[#1E6F3C] dark:text-[#3FB950]">
                      {formatBytesPerSec(latest.network.rxBytesPerSec)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#1D4ED8] dark:text-[#58A6FF]">TX Up</div>
                    <div className="font-display text-sm font-bold text-[#1D4ED8] dark:text-[#58A6FF]">
                      {formatBytesPerSec(latest.network.txBytesPerSec)}
                    </div>
                  </div>
                </div>
              </div>

              <LiveAreaChart
                primaryValues={netRxSeries}
                secondaryValues={netTxSeries}
                maxValue={netPeakScale}
                primaryStroke={isDark ? '#FF8A00' : '#0284C7'}
                secondaryStroke={isDark ? '#FFD166' : '#38BDF8'}
                live={!paused}
                ariaLabel={`Live network throughput, receiving ${formatBytesPerSec(
                  latest.network.rxBytesPerSec
                )} and sending ${formatBytesPerSec(latest.network.txBytesPerSec)}`}
                topAxisLabel={`Scale ${formatBytesPerSec(netPeakScale)}`}
                midAxisLabel={isDark ? 'RX (Amber) / TX (Solar Gold)' : 'RX (Azure) / TX (Sky Blue)'}
              />

              {/* Active Network Interfaces */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Active Interfaces ({latest.network.interfaces.length})
                </div>
                {latest.network.interfaces.length === 0 ? (
                  <p className="text-xs text-[#64748B] dark:text-[#6E7B88]">
                    Only loopback interface detected.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-24 overflow-y-auto console-scroll">
                    {latest.network.interfaces.map((iface) => (
                      <div
                        key={`${iface.name}-${iface.address}`}
                        className="flex items-center justify-between gap-2 bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="font-medium text-[#111820] dark:text-[#E6EDF3] truncate">
                          {iface.name}
                        </span>
                        <span className="text-[#475569] dark:text-[#8B98A5] tabular-nums shrink-0">
                          {mIp(iface.address)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* 4. GPU & VRAM Telemetry */}
            <section
              aria-labelledby="res-gpu-heading"
              className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 flex flex-col gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Monitor className="w-4 h-4 text-[#B45309] dark:text-[#D29922] shrink-0" aria-hidden="true" />
                    <h2 id="res-gpu-heading" className="font-display text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                      GPU & VRAM
                    </h2>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate mt-0.5">
                    {latest.gpu.name}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={`font-display text-xl font-bold tabular-nums leading-none ${
                      latest.gpu.available
                        ? getThresholdTextClass(latest.gpu.utilizationPct)
                        : 'text-[#64748B] dark:text-[#6E7B88]'
                    }`}
                  >
                    {latest.gpu.available ? `${latest.gpu.utilizationPct.toFixed(1)}%` : 'N/A'}
                  </div>
                  <div className="text-[10px] text-[#64748B] dark:text-[#6E7B88] mt-1">
                    {latest.gpu.source === 'nvidia-smi'
                      ? 'nvidia-smi'
                      : latest.gpu.source === 'windows-counter'
                      ? 'Windows 3D Engine'
                      : 'No local GPU'}
                  </div>
                </div>
              </div>

              <LiveAreaChart
                primaryValues={gpuSeries}
                maxValue={100}
                primaryStroke={isDark ? '#D29922' : '#0EA5E9'}
                live={!paused && latest.gpu.available}
                ariaLabel={
                  latest.gpu.available
                    ? `Live GPU load history, currently ${latest.gpu.utilizationPct.toFixed(1)} percent`
                    : 'GPU telemetry awaiting physical GPU sensor'
                }
                topAxisLabel="100%"
                midAxisLabel="GPU Compute History"
              />

              {latest.gpu.available ? (
                <div className="space-y-2.5">
                  {/* VRAM Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-[#475569] dark:text-[#8B98A5]">Dedicated VRAM</span>
                      <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                        {latest.gpu.memoryTotalMb > 0
                          ? `${latest.gpu.memoryUsedMb} / ${latest.gpu.memoryTotalMb} MB (${latest.gpu.memoryUsedPct.toFixed(
                              1
                            )}%)`
                          : 'Shared / Counter Mode'}
                      </span>
                    </div>
                    <div className="h-2 bg-[#E2E8F0] dark:bg-[#1D262E] overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-500 ease-out ${getThresholdBarClass(
                          latest.gpu.memoryUsedPct
                        )}`}
                        style={{ width: `${Math.max(2, Math.min(100, latest.gpu.memoryUsedPct))}%` }}
                      />
                    </div>
                  </div>

                  {/* Thermal & Power Readouts */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-2">
                      <p className="text-[10px] text-[#64748B] dark:text-[#6E7B88]">Core Temp</p>
                      <p className="text-xs font-semibold tabular-nums text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                        {latest.gpu.temperatureC !== null ? `${latest.gpu.temperatureC} °C` : '—'}
                      </p>
                    </div>
                    <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane px-2.5 py-2">
                      <p className="text-[10px] text-[#64748B] dark:text-[#6E7B88]">Power Draw</p>
                      <p className="text-xs font-semibold tabular-nums text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                        {latest.gpu.powerWatts !== null ? `${latest.gpu.powerWatts.toFixed(1)} W` : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane p-3 text-xs text-[#475569] dark:text-[#8B98A5] space-y-1">
                  <p className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                    GPU Hardware Sensor Ready
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    {latest.gpu.note ||
                      'Live GPU utilization, dedicated VRAM, core temperature, and wattage activate automatically on your local Windows PC via nvidia-smi or Windows GPU 3D counters.'}
                  </p>
                </div>
              )}
            </section>
          </div>

          {/* Bottom 2-Column Split: Disk Volumes & Top Processes */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* 5. Disk Volumes & Storage */}
            <section
              aria-labelledby="res-disk-heading"
              className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#1D4ED8] dark:text-[#58A6FF] shrink-0" aria-hidden="true" />
                  <h2 id="res-disk-heading" className="font-display text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Disk Volumes & Storage
                  </h2>
                </div>
                <span className="text-[11px] text-[#64748B] dark:text-[#6E7B88] tabular-nums">
                  {latest.disks.length} mounted
                </span>
              </div>

              {latest.disks.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#6E7B88]">
                  No physical storage volumes reported.
                </p>
              ) : (
                <div className="space-y-3">
                  {latest.disks.map((vol) => {
                    const statusLabel =
                      vol.usedPct >= 90 ? 'Critical' : vol.usedPct >= 75 ? 'High' : 'Healthy';
                    return (
                      <div
                        key={vol.mount}
                        className="bg-[#F8FAFC] dark:bg-[#0A0D0F] border border-[#E2E8F0] dark:border-[#1E2730] tui-pane p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-display font-bold text-[#111820] dark:text-[#E6EDF3]">
                              {mPath(vol.mount)}
                            </span>
                            <span className="text-[#475569] dark:text-[#8B98A5] truncate">
                              {vol.label}
                            </span>
                            {vol.isWorkspaceDrive && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] whitespace-nowrap">
                                Workspace
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5 tabular-nums shrink-0">
                            <span className={`text-[11px] font-semibold ${getThresholdTextClass(vol.usedPct)}`}>
                              {statusLabel} · {vol.usedPct.toFixed(1)}%
                            </span>
                          </div>
                        </div>

                        <div className="h-2 bg-[#E2E8F0] dark:bg-[#1D262E] overflow-hidden">
                          <div
                            className={`h-full transition-[width] duration-500 ease-out ${getThresholdBarClass(
                              vol.usedPct
                            )}`}
                            style={{ width: `${Math.max(1, Math.min(100, vol.usedPct))}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                          <span>Used: {vol.usedGb.toFixed(1)} GB</span>
                          <span>Free: {vol.freeGb.toFixed(1)} GB</span>
                          <span>Total: {vol.totalGb.toFixed(1)} GB</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 6. Top Active Processes */}
            <section
              aria-labelledby="res-proc-heading"
              className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
                  <h2 id="res-proc-heading" className="font-display text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Top Active Processes ({sortedProcesses.length})
                  </h2>
                </div>
                <div className="relative w-44">
                  <Search className="w-3 h-3 text-[#64748B] absolute left-2 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <label htmlFor="res-proc-search" className="sr-only">Filter processes</label>
                  <input
                    id="res-proc-search"
                    type="text"
                    value={procSearch}
                    onChange={(e) => setProcSearch(e.target.value)}
                    placeholder="Filter name or PID..."
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] pl-7 pr-2 py-1 text-[11px]"
                  />
                </div>
              </div>

              {pendingKillProc && (
                <div
                  role="alert"
                  className="px-3 py-2 tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="text-[#B91C1C] dark:text-[#F85149]">
                    Confirm terminating <strong>{pendingKillProc.name}</strong> (PID {pendingKillProc.pid})?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPendingKillProc(null)}
                      className="px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleKillProcess(pendingKillProc.pid, pendingKillProc.name)}
                      className="px-2 py-0.5 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                    >
                      Approve End Process
                    </button>
                  </div>
                </div>
              )}

              {latest.topProcesses.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#6E7B88]">
                  Process table unavailable on this runtime.
                </p>
              ) : (
                <div className="overflow-x-auto max-h-80 overflow-y-auto console-scroll">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#CBD2D9] dark:border-[#263038] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                        <th className="py-2 pr-2 font-semibold">
                          <button
                            type="button"
                            onClick={() => toggleProcSort('pid')}
                            className="inline-flex items-center gap-1 hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                          >
                            <span>PID</span>
                            <ArrowUpDown className="w-2.5 h-2.5" aria-hidden="true" />
                          </button>
                        </th>
                        <th className="py-2 pr-2 font-semibold">
                          <button
                            type="button"
                            onClick={() => toggleProcSort('name')}
                            className="inline-flex items-center gap-1 hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                          >
                            <span>Process</span>
                            <ArrowUpDown className="w-2.5 h-2.5" aria-hidden="true" />
                          </button>
                        </th>
                        <th className="py-2 pr-2 font-semibold text-right">
                          <button
                            type="button"
                            onClick={() => toggleProcSort('cpu')}
                            className="inline-flex items-center gap-1 hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                          >
                            <span>CPU %</span>
                            <ArrowUpDown className="w-2.5 h-2.5" aria-hidden="true" />
                          </button>
                        </th>
                        <th className="py-2 pr-2 font-semibold text-right">
                          <button
                            type="button"
                            onClick={() => toggleProcSort('memory')}
                            className="inline-flex items-center gap-1 hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                          >
                            <span>Memory</span>
                            <ArrowUpDown className="w-2.5 h-2.5" aria-hidden="true" />
                          </button>
                        </th>
                        <th className="py-2 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1D262E] tabular-nums">
                      {sortedProcesses.map((proc) => {
                        const relPct = Math.max(4, Math.min(100, (proc.memoryMb / maxProcMemMb) * 100));
                        return (
                          <tr key={`${proc.pid}-${proc.name}`}>
                            <td className="py-2 pr-2 text-[#64748B] dark:text-[#6E7B88]">
                              {proc.pid}
                            </td>
                            <td className="py-2 pr-2 font-medium text-[#111820] dark:text-[#E6EDF3] max-w-[155px] truncate">
                              {proc.name}
                            </td>
                            <td className="py-2 pr-2 text-right text-[#475569] dark:text-[#8B98A5]">
                              {proc.cpuPct.toFixed(1)}%
                            </td>
                            <td className="py-2 pr-2 text-right">
                              <div className="flex flex-col items-end gap-1">
                                <span className="text-[#111820] dark:text-[#E6EDF3] font-medium">
                                  {proc.memoryMb.toFixed(1)} MB
                                </span>
                                <div className="w-16 h-1 bg-[#E2E8F0] dark:bg-[#1D262E] overflow-hidden">
                                  <div
                                    className="h-full bg-[#0284C7] dark:bg-[#FF8A00] transition-[width] duration-500 ease-out"
                                    style={{ width: `${relPct}%` }}
                                  />
                                </div>
                              </div>
                            </td>
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                disabled={killingPid === proc.pid}
                                onClick={() => setPendingKillProc({ pid: proc.pid, name: proc.name })}
                                aria-label={`End process ${proc.name} PID ${proc.pid}`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#B91C1C] dark:text-[#F85149] hover:border-[#F85149] disabled:opacity-45"
                              >
                                <XCircle className="w-3 h-3" aria-hidden="true" />
                                <span>End</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
