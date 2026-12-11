import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Cpu,
  FolderOpen,
  GripHorizontal,
  HardDrive,
  Monitor,
  Move,
  Pause,
  Play,
  Radio,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Terminal,
} from 'lucide-react';
import { api } from '../lib/api';
import { useIsDarkTheme } from '../lib/useIsDarkTheme';
import { usePrivacy } from '../lib/PrivacyContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import { lerpNumberArray, lerpScalar } from '../lib/telemetryMath';
import { buildAviationRadarTargets, computePhosphorAlpha } from '../lib/radarMath';
import { PanelAiAuditDrawer } from './PanelAiAuditDrawer';
import type {
  AgentConfig,
  AiUsageTelemetry,
  ApiConnectionConfig,
  AppPermission,
  AuditEntry,
  ExecutionMode,
  ManagedServerSummary,
  ReasoningPreset,
  SavedScript,
  SystemInfo,
  SystemMetrics,
  WorkspaceProfile,
} from '../types/moneydeck';

export type TacticalNavTarget =
  | 'mesh-hud'
  | 'workbench'
  | 'workspace'
  | 'scripts'
  | 'ai-studio'
  | 'agents'
  | 'resources'
  | 'ops'
  | 'virt'
  | 'win-updates'
  | 'win-tweaker'
  | 'win-registry'
  | 'win-gaming'
  | 'adb'
  | 'network-radar'
  | 'security'
  | 'audit';

interface TacticalMeshHudViewProps {
  token: string;
  systemInfo: SystemInfo | null;
  systemMetrics: SystemMetrics | null;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  agents: AgentConfig[];
  scripts: SavedScript[];
  auditEntries: AuditEntry[];
  aiUsage: AiUsageTelemetry | null;
  workspaces: WorkspaceProfile[];
  activeWorkspaceId: string;
  connections?: ApiConnectionConfig[];
  reasoningPreset?: ReasoningPreset;
  onAuditUpdated?: () => void;
  onNavigate: (target: TacticalNavTarget) => void;
  onLaunchAgentInWorkbench: (agentId: string) => void;
  onSendCommandToWorkbench: (command: string, label?: string) => void;
}

export function TacticalMeshHudView({
  token,
  systemInfo,
  systemMetrics,
  executionMode,
  apps,
  agents,
  scripts: _scripts,
  auditEntries,
  aiUsage,
  workspaces,
  activeWorkspaceId,
  connections = [],
  reasoningPreset = 'balanced',
  onAuditUpdated,
  onNavigate,
  onLaunchAgentInWorkbench,
  onSendCommandToWorkbench,
}: TacticalMeshHudViewProps) {
  const [aiAuditOpen, setAiAuditOpen] = useState(false);
  const isDark = useIsDarkTheme();
  const { privateMode, mIp, mHost, mPath, mSsid, mSerial, mText } = usePrivacy();
  const {
    resourceHistory,
    latestResource: resourceSnap,
    networkRadar: radarOverview,
    adbOverview,
  } = useTelemetryStore();

  const gravitySectionRef = useRef<HTMLElement | null>(null);
  const gravityCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const polyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const radarCanvasRef = useRef<HTMLCanvasElement | null>(null);

  type OverlayBoxId = 'tokens' | 'radar' | 'poly' | 'orbit';
  type PointOffset = { dx: number; dy: number };

  const [paused, setPaused] = useState(false);
  const [sparkMetric, setSparkMetric] = useState<'ram' | 'cpu'>('ram');
  const [fleetServers, setFleetServers] = useState<ManagedServerSummary[]>([]);
  const [compactMode, setCompactMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('moneydeck_hud_compact') === 'true';
    } catch {
      return false;
    }
  });
  const [fovPreset, setFovPreset] = useState<'TILTED' | 'DEEP' | 'ORBIT'>('TILTED');
  const [pitchTilt, setPitchTilt] = useState(0.56);
  const [rotationOffset, setRotationOffset] = useState(0);
  const [tapeFilter, setTapeFilter] = useState<'ALL' | 'SHELL' | 'AI' | 'SEC'>('ALL');
  const [hoveredSector, setHoveredSector] = useState<number | null>(null);

  const [overlayOffsets, setOverlayOffsets] = useState<Record<OverlayBoxId, PointOffset>>(() => {
    const empty: Record<OverlayBoxId, PointOffset> = {
      tokens: { dx: 0, dy: 0 },
      radar: { dx: 0, dy: 0 },
      poly: { dx: 0, dy: 0 },
      orbit: { dx: 0, dy: 0 },
    };
    try {
      const raw = window.localStorage.getItem('moneydeck_hud_overlays_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<OverlayBoxId, PointOffset>>;
        return {
          tokens: parsed.tokens ?? empty.tokens,
          radar: parsed.radar ?? empty.radar,
          poly: parsed.poly ?? empty.poly,
          orbit: parsed.orbit ?? empty.orbit,
        };
      }
    } catch {
      // ignore malformed storage
    }
    return empty;
  });

  const [calloutOffsets, setCalloutOffsets] = useState<Record<string, PointOffset>>(() => {
    try {
      const raw = window.localStorage.getItem('moneydeck_hud_callouts_v1');
      if (raw) return JSON.parse(raw) as Record<string, PointOffset>;
    } catch {
      // ignore
    }
    return {};
  });
  const [hoveredCalloutId, setHoveredCalloutId] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('moneydeck_hud_overlays_v1', JSON.stringify(overlayOffsets));
    } catch {
      // ignore
    }
  }, [overlayOffsets]);

  useEffect(() => {
    try {
      window.localStorage.setItem('moneydeck_hud_callouts_v1', JSON.stringify(calloutOffsets));
    } catch {
      // ignore
    }
  }, [calloutOffsets]);

  useEffect(() => {
    let cancelled = false;
    const loadFleet = () => {
      void api
        .getFleetServers(token)
        .then((res) => {
          if (!cancelled) setFleetServers(res.servers);
        })
        .catch(() => {});
    };
    loadFleet();
    const timer = window.setInterval(() => {
      if (!document.hidden && !paused) loadFleet();
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, paused]);

  const hasCustomLayout = useMemo(() => {
    const anyOverlayMoved = Object.values(overlayOffsets).some(
      (o) => Math.abs(o.dx) > 1 || Math.abs(o.dy) > 1
    );
    const anyCalloutMoved = Object.values(calloutOffsets).some(
      (o) => Math.abs(o.dx) > 1 || Math.abs(o.dy) > 1
    );
    return anyOverlayMoved || anyCalloutMoved;
  }, [overlayOffsets, calloutOffsets]);

  function handleResetHudLayout() {
    setOverlayOffsets({
      tokens: { dx: 0, dy: 0 },
      radar: { dx: 0, dy: 0 },
      poly: { dx: 0, dy: 0 },
      orbit: { dx: 0, dy: 0 },
    });
    setCalloutOffsets({});
  }

  // Instant pre-warmed 24-point sparkline series from the global 45-sample ring buffer
  const ramHistory = useMemo(
    () => resourceHistory.slice(-24).map((s) => s.memory.usedPct),
    [resourceHistory]
  );
  const cpuHistory = useMemo(
    () => resourceHistory.slice(-24).map((s) => s.cpu.totalPct),
    [resourceHistory]
  );

  useEffect(() => {
    try {
      window.localStorage.setItem('moneydeck_hud_compact', String(compactMode));
    } catch {
      // Ignore storage failures
    }
  }, [compactMode]);

  // Drag state for interactive 3D gravity well camera OR movable callout / overlay boxes
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const calloutRectsRef = useRef<
    Array<{ id: string; x: number; y: number; w: number; h: number; nav?: TacticalNavTarget }>
  >([]);
  const calloutDragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
    moved: boolean;
    nav?: TacticalNavTarget;
  } | null>(null);
  const overlayDragRef = useRef<{
    id: OverlayBoxId;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
  } | null>(null);

  const gravityDrawRef = useRef<((advance: boolean) => void) | null>(null);
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  useEffect(() => {
    const onWinMove = (e: MouseEvent) => {
      const cd = calloutDragRef.current;
      if (cd) {
        const deltaX = e.clientX - cd.startX;
        const deltaY = e.clientY - cd.startY;
        if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
          cd.moved = true;
        }
        setCalloutOffsets((prev) => ({
          ...prev,
          [cd.id]: {
            dx: Math.round(cd.origDx + deltaX),
            dy: Math.round(cd.origDy + deltaY),
          },
        }));
        return;
      }
      const ov = overlayDragRef.current;
      if (!ov) return;
      const dx = ov.origDx + (e.clientX - ov.startX);
      const dy = ov.origDy + (e.clientY - ov.startY);
      const rect = gravitySectionRef.current?.getBoundingClientRect();
      const maxDx = rect ? Math.max(240, rect.width - 270) : 700;
      const maxDy = rect ? Math.max(180, rect.height - 150) : 320;
      setOverlayOffsets((prev) => ({
        ...prev,
        [ov.id]: {
          dx: Math.max(-maxDx, Math.min(maxDx, Math.round(dx))),
          dy: Math.max(-maxDy, Math.min(maxDy, Math.round(dy))),
        },
      }));
    };
    const onWinUp = () => {
      if (calloutDragRef.current) {
        const cd = calloutDragRef.current;
        calloutDragRef.current = null;
        if (!cd.moved && cd.nav) {
          if (cd.id === 'ai-audit') setAiAuditOpen(true);
          else onNavigateRef.current(cd.nav);
        }
      }
      overlayDragRef.current = null;
      dragRef.current.active = false;
    };
    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, []);

  useEffect(() => {
    if (fovPreset === 'TILTED') setPitchTilt(0.56);
    else if (fovPreset === 'DEEP') setPitchTilt(0.74);
    else setPitchTilt(0.42);
  }, [fovPreset]);

  const ramUsedPct = Math.round(
    resourceSnap?.memory.usedPct ?? systemMetrics?.usedMemoryPct ?? 0
  );
  const cpuCores = resourceSnap?.cpu.cores.length ?? systemMetrics?.cpuCount ?? 0;
  const cpuLoadPct = useMemo(() => {
    if (typeof resourceSnap?.cpu.totalPct === 'number') {
      return Math.min(100, Math.max(0, Math.round(resourceSnap.cpu.totalPct)));
    }
    const load1m = systemMetrics?.loadAvg1m ?? 0;
    const cores = Math.max(1, systemMetrics?.cpuCount ?? 1);
    return Math.min(100, Math.max(0, Math.round((load1m / cores) * 100)));
  }, [resourceSnap?.cpu.totalPct, systemMetrics?.cpuCount, systemMetrics?.loadAvg1m]);

  const activeAgentsCount = agents.filter((a) => a.active).length;
  const activeWs =
    workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  // Compute deterministic Policy Integrity Score from active posture
  const integrityPct = useMemo(() => {
    const modeBase =
      executionMode === 'safe-allowlist'
        ? 100.0
        : executionMode === 'approval-required'
          ? 88.0
          : 64.0;
    const fullApps = apps.filter((a) => a.accessLevel === 'full-access').length;
    return Math.max(30.0, Number((modeBase - fullApps * 1.5).toFixed(1)));
  }, [executionMode, apps]);

  // Build genuine aviation radar blips from real Wi-Fi APs + LAN hosts + ADB devices + Managed Fleet Servers
  const realRadarBlips = useMemo(() => {
    const items: Array<{
      r: number;
      a: number;
      label: string;
      kind: 'wifi' | 'lan' | 'adb' | 'srv';
      online?: boolean;
    }> = [];
    const wifiTargets = buildAviationRadarTargets(
      (radarOverview?.wifiNetworks ?? []).slice(0, 6),
      privateMode
    );
    for (const wt of wifiTargets) {
      items.push({
        r: wt.normalizedRadius,
        a: wt.angleRad,
        label: wt.callsign.slice(0, 9),
        kind: 'wifi',
      });
    }
    (radarOverview?.lanDevices ?? []).slice(0, 5).forEach((dev, idx) => {
      items.push({
        r: Math.min(0.88, 0.32 + idx * 0.12),
        a: (idx * 1.35 + 0.5) % (Math.PI * 2),
        label: privateMode ? `LAN-${idx + 1}` : dev.ipAddress.split('.').slice(-2).join('.'),
        kind: 'lan',
      });
    });
    (adbOverview?.devices ?? []).slice(0, 3).forEach((dev, idx) => {
      items.push({
        r: Math.min(0.82, 0.44 + idx * 0.14),
        a: (idx * 2.1 + 2.4) % (Math.PI * 2),
        label: privateMode ? `ADB-${idx + 1}` : dev.model.slice(0, 9),
        kind: 'adb',
      });
    });
    fleetServers.slice(0, 6).forEach((srv, idx) => {
      items.push({
        r: Math.min(0.92, 0.52 + idx * 0.08),
        a: (idx * 1.05 + 1.1) % (Math.PI * 2),
        label: `${srv.name.slice(0, 8)}${srv.telemetry ? ` ${srv.telemetry.cpuPct}%` : ''}`,
        kind: 'srv',
        online: srv.online,
      });
    });
    return items;
  }, [
    radarOverview?.wifiNetworks,
    radarOverview?.lanDevices,
    adbOverview?.devices,
    fleetServers,
    privateMode,
  ]);

  // Ref holding live telemetry so canvases stay buttery-smooth and NEVER tear down on SSE ticks
  const liveHudRef = useRef({
    isDark,
    paused,
    pitchTilt,
    rotationOffset,
    integrityPct,
    ramUsedPct,
    cpuLoadPct,
    systemInfo,
    executionMode,
    aiUsage,
    adbOverview,
    radarOverview,
    resourceSnap,
    fleetServers,
    reasoningPreset,
    calloutOffsets,
    hoveredCalloutId,
    auditCount: auditEntries.length,
    wsCount: workspaces.length,
    realRadarBlips,
    privateMode,
  });
  liveHudRef.current = {
    isDark,
    paused,
    pitchTilt,
    rotationOffset,
    integrityPct,
    ramUsedPct,
    cpuLoadPct,
    systemInfo,
    executionMode,
    aiUsage,
    adbOverview,
    radarOverview,
    resourceSnap,
    fleetServers,
    reasoningPreset,
    calloutOffsets,
    hoveredCalloutId,
    auditCount: auditEntries.length,
    wsCount: workspaces.length,
    realRadarBlips,
    privateMode,
  };

  // 1. Main 3D Gravity-Well / Singularity Funnel Canvas — 60fps Lerp Interpolated + Off-Screen Gated
  useEffect(() => {
    if (compactMode) return;
    const canvas = gravityCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let time = 0;
    let isCanvasVisible = true;
    let smoothCpuPct = liveHudRef.current.cpuLoadPct;
    let smoothRamPct = liveHudRef.current.ramUsedPct;
    let smoothCorePcts: number[] = (liveHudRef.current.resourceSnap?.cpu.cores ?? []).map(
      (c) => c.usagePct
    );
    let viewW = 640;
    let viewH = 400;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncCanvasSize = () => {
      const rect = canvas.getBoundingClientRect();
      viewW = Math.max(320, Math.floor(rect.width || 640));
      viewH = Math.max(240, Math.floor(rect.height || 400));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(viewW * dpr);
      const ph = Math.round(viewH * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
    };

    syncCanvasSize();
    const ro = new ResizeObserver(() => {
      syncCanvasSize();
      draw(false);
    });
    ro.observe(canvas);

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        isCanvasVisible = entry.isIntersecting;
      },
      { threshold: 0.05 }
    );
    io.observe(canvas);

    const ringRadii = [
      24, 38, 54, 74, 96, 120, 146, 174, 204, 236, 268, 300, 332, 360,
    ];

    const draw = (advance: boolean) => {
      const st = liveHudRef.current;
      const w = viewW;
      const h = viewH;

      // 60fps smooth interpolation toward latest 1Hz SSE targets
      smoothCpuPct = lerpScalar(smoothCpuPct, st.cpuLoadPct, 0.14);
      smoothRamPct = lerpScalar(smoothRamPct, st.ramUsedPct, 0.14);
      const targetCorePcts = (st.resourceSnap?.cpu.cores ?? []).map((c) => c.usagePct);
      smoothCorePcts = lerpNumberArray(smoothCorePcts, targetCorePcts, 0.16);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Clear viewport canvas
      ctx.fillStyle = st.isDark ? '#050507' : '#F4F7FB';
      ctx.fillRect(0, 0, w, h);

      const cx = w * 0.48;
      const cy = h * 0.44;
      const scale = Math.min(w / 820, h / 430);

      // Radial core glow intensity responds smoothly to interpolated CPU + RAM load
      const loadIntensity = Math.min(1, (smoothCpuPct * 0.55 + smoothRamPct * 0.45) / 100);
      const grad = ctx.createRadialGradient(cx, cy + 42 * scale, 8, cx, cy, 340 * scale);
      if (st.isDark) {
        grad.addColorStop(0, `rgba(255, 138, 0, ${(0.12 + loadIntensity * 0.14).toFixed(3)})`);
        grad.addColorStop(0.38, 'rgba(255, 115, 0, 0.05)');
        grad.addColorStop(1, 'rgba(5, 5, 7, 0)');
      } else {
        grad.addColorStop(0, `rgba(14, 165, 233, ${(0.12 + loadIntensity * 0.14).toFixed(3)})`);
        grad.addColorStop(0.38, 'rgba(56, 189, 248, 0.06)');
        grad.addColorStop(1, 'rgba(244, 247, 251, 0)');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      if (advance && !st.paused && !document.hidden && isCanvasVisible) {
        // Real host CPU load scales orbital velocity smoothly at 60fps
        time += 0.0028 + (smoothCpuPct / 100) * 0.008;
      }
      const rot = time + st.rotationOffset;
      const tilt = st.pitchTilt;

      // Gravity well depth dynamically responds to interpolated RAM utilization
      const wellDepth = 112 + (smoothRamPct / 100) * 48;
      const computeWellY = (r: number) => {
        const normR = r / 350;
        return wellDepth / (normR * 3.6 + 0.72) - 24;
      };

      const project3D = (r: number, theta: number, extraY = 0) => {
        const a = theta + rot;
        const x3d = Math.cos(a) * r;
        const z3d = Math.sin(a) * r;
        const y3d = computeWellY(r) + extraY;

        const fov = 680;
        const camZ = 520;
        const zRot = z3d * Math.cos(tilt * 0.5);
        const denom = Math.max(120, fov + camZ + zRot * 0.45);
        const persp = (fov / denom) * scale;

        return {
          x: cx + x3d * persp * 1.18,
          y: cy + (z3d * tilt + y3d * 0.92) * persp,
          persp,
          z3d,
        };
      };

      // Draw concentric gravity-well rings (inner active rings illuminate based on RAM%)
      const activeRingCutoff = Math.max(2, Math.round((smoothRamPct / 100) * ringRadii.length));
      ringRadii.forEach((r, rIdx) => {
        ctx.beginPath();
        const segments = 64;
        for (let i = 0; i <= segments; i++) {
          const theta = (i / segments) * Math.PI * 2;
          const pt = project3D(r, theta);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        const isInner = rIdx < 3;
        const isRamBand = rIdx < activeRingCutoff;
        ctx.strokeStyle = st.isDark
          ? isInner
            ? 'rgba(255, 148, 20, 0.78)'
            : isRamBand
              ? 'rgba(255, 138, 0, 0.36)'
              : 'rgba(180, 112, 42, 0.18)'
          : isInner
            ? 'rgba(2, 132, 199, 0.85)'
            : isRamBand
              ? 'rgba(14, 165, 233, 0.42)'
              : 'rgba(100, 116, 139, 0.22)';
        ctx.lineWidth = isInner ? 1.3 : isRamBand ? 0.9 : 0.6;
        ctx.stroke();
      });

      // Draw radial meridian ribs mapped to REAL logical CPU cores (60fps interpolated brightness)
      const cores = st.resourceSnap?.cpu.cores ?? [];
      const numMeridians = Math.max(8, Math.min(24, cores.length > 0 ? cores.length * 2 : 16));
      for (let m = 0; m < numMeridians; m++) {
        const theta = (m / numMeridians) * Math.PI * 2;
        const coreIdx = cores.length > 0 ? m % cores.length : -1;
        const interpCorePct =
          coreIdx >= 0 && smoothCorePcts[coreIdx] !== undefined
            ? smoothCorePcts[coreIdx]
            : smoothCpuPct;
        const coreLoad = interpCorePct / 100;
        ctx.beginPath();
        for (let rIdx = 0; rIdx < ringRadii.length; rIdx++) {
          const pt = project3D(ringRadii[rIdx], theta);
          if (rIdx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        const alpha = 0.14 + coreLoad * 0.48;
        ctx.strokeStyle = st.isDark
          ? `rgba(255, 138, 0, ${alpha.toFixed(2)})`
          : `rgba(2, 132, 199, ${alpha.toFixed(2)})`;
        ctx.lineWidth = coreLoad > 0.55 ? 1.15 : 0.65;
        ctx.stroke();

        // Real CPU core load pulse traveling inward along the meridian
        if (interpCorePct >= 1) {
          const pulseNorm = 1 - ((time * (0.4 + coreLoad * 1.4) + m * 0.17) % 1);
          const pulseR = 28 + pulseNorm * 310;
          const pt = project3D(pulseR, theta);
          ctx.fillStyle = st.isDark ? '#FFD166' : '#0284C7';
          const sz = (1.8 + coreLoad * 2.4) * Math.max(0.7, pt.persp);
          ctx.fillRect(pt.x - sz * 0.5, pt.y - sz * 0.5, sz, sz);
        }
      }

      // Plot REAL TOP RUNNING OS PROCESSES orbiting in the gravity well (heavier memory = deeper orbit)
      const procs = st.resourceSnap?.topProcesses ?? [];
      const maxMem = Math.max(1, ...procs.map((p) => p.memoryMb));
      const placedLabelRects: Array<{ x: number; y: number; w: number; h: number }> = [];
      procs.forEach((proc, idx) => {
        const memRatio = Math.min(1, proc.memoryMb / maxMem);
        // Heavier processes orbit closer to the center throat (r = 56..230)
        const orbitR = 56 + (1 - memRatio) * 174;
        const orbitSpeed = 0.35 + memRatio * 0.9 + (proc.cpuPct / 100) * 0.8;
        const theta = (idx * 2.39996 + time * orbitSpeed) % (Math.PI * 2);
        const pt = project3D(orbitR, theta, -6);

        const dotSize = (2.8 + memRatio * 3.4) * Math.max(0.7, pt.persp);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, dotSize, 0, Math.PI * 2);
        ctx.fillStyle =
          proc.cpuPct > 25
            ? st.isDark
              ? '#FF4D1A'
              : '#DC2626'
            : st.isDark
              ? '#FF9E2C'
              : '#0284C7';
        ctx.fill();

        // Outer lock ring on top 4 heaviest real processes
        if (idx < 4) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, dotSize + 3.5, 0, Math.PI * 2);
          ctx.strokeStyle = st.isDark ? 'rgba(255, 162, 36, 0.55)' : 'rgba(2, 132, 199, 0.55)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }

        // Top 5 process labels with collision-avoidance and right-callout safe zone
        if (idx < 5) {
          ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          const pName = proc.name.slice(0, 12);
          const labelText = `${pName} ${Math.round(proc.memoryMb)}M`;
          const labelW = ctx.measureText(labelText).width + 6;
          const labelH = 12;
          const rightCalloutSafeX = w * 0.54;
          const flipLeft = pt.x + dotSize + 4 + labelW > rightCalloutSafeX;
          const lx = Math.max(8, flipLeft ? pt.x - dotSize - labelW - 2 : pt.x + dotSize + 4);
          let ly = pt.y + 3;

          for (let attempt = 0; attempt < 5; attempt++) {
            const collides = placedLabelRects.some(
              (r) =>
                lx < r.x + r.w &&
                lx + labelW > r.x &&
                ly - labelH < r.y &&
                ly > r.y - r.h
            );
            if (!collides) break;
            ly += attempt % 2 === 0 ? -13 * Math.ceil((attempt + 1) / 2) : 13 * Math.ceil((attempt + 1) / 2);
          }
          placedLabelRects.push({ x: lx, y: ly, w: labelW, h: labelH });

          ctx.fillStyle = st.isDark ? 'rgba(10, 8, 6, 0.78)' : 'rgba(255, 255, 255, 0.86)';
          ctx.fillRect(lx - 2, ly - 9, labelW, 11);
          ctx.fillStyle = st.isDark ? 'rgba(245, 231, 214, 0.94)' : 'rgba(15, 23, 42, 0.94)';
          ctx.fillText(labelText, lx, ly);
        }
      });

      // Plot REAL OUTER ORBITAL CONTACTS (Wi-Fi APs, LAN Hosts, ADB Devices, Managed Network Servers)
      st.realRadarBlips.forEach((blip, idx) => {
        const outerR = blip.kind === 'srv' ? 326 + (idx % 2) * 16 : 272 + (idx % 3) * 20;
        const theta = blip.a + time * (blip.kind === 'srv' ? 0.12 : 0.18);
        const pt = project3D(outerR, theta, -4);
        ctx.fillStyle =
          blip.kind === 'srv'
            ? blip.online
              ? '#3FB950'
              : st.isDark
                ? '#F59E0B'
                : '#D97706'
            : blip.kind === 'wifi'
              ? st.isDark
                ? '#3FB950'
                : '#0EA5E9'
              : blip.kind === 'adb'
                ? st.isDark
                  ? '#FFD166'
                  : '#0369A1'
                : st.isDark
                  ? '#58A6FF'
                  : '#475569';
        if (blip.kind === 'srv') {
          ctx.save();
          ctx.translate(pt.x, pt.y);
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-3.5, -3.5, 7, 7);
          ctx.restore();
        } else {
          ctx.fillRect(pt.x - 2.5, pt.y - 2.5, 5, 5);
        }
        ctx.font = '8px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(blip.label, pt.x + 6, pt.y + 2);
      });

      // Draw Singularity Core Badge showing real CPU / Integrity index
      const corePt = project3D(18, 0, 12);
      ctx.beginPath();
      ctx.arc(corePt.x, corePt.y + 18 * scale, 22 * scale, 0, Math.PI * 2);
      ctx.fillStyle = st.isDark ? 'rgba(11, 10, 9, 0.94)' : 'rgba(255, 255, 255, 0.96)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = st.isDark ? '#FF8A00' : '#0284C7';
      ctx.stroke();

      ctx.fillStyle = st.isDark ? '#F5E7D6' : '#0F172A';
      ctx.font = `bold ${Math.round(11 * scale)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${st.cpuLoadPct}%`, corePt.x, corePt.y + 15 * scale);
      ctx.fillStyle = st.isDark ? '#FF8A00' : '#0284C7';
      ctx.font = `bold ${Math.max(6, Math.round(7 * scale))}px "JetBrains Mono", monospace`;
      ctx.fillText('CPU', corePt.x, corePt.y + 26 * scale);

      // Movable Tactical Leader Callouts (drag anywhere on the 3D galaxy canvas or click to jump)
      const topProc = procs[0];
      const onlineSrvCount = st.fleetServers.filter((s) => s.online).length;
      const gpuLabel = st.resourceSnap?.gpu?.available
        ? `${st.resourceSnap.gpu.name.slice(0, 14)} · ${st.resourceSnap.gpu.utilizationPct ?? 0}%`
        : 'MULTI-GPU · AUTO-VAULT';

      const calloutNodes: Array<{
        id: string;
        label: string;
        sub: string;
        ringIdx: number;
        angleOffset: number;
        nav: TacticalNavTarget;
      }> = [
        {
          id: 'top-proc',
          label: 'TOP OS PROCESS',
          sub: topProc ? `${topProc.name.slice(0, 11)} · ${Math.round(topProc.memoryMb)} MB` : 'SCANNING PROCS',
          ringIdx: 2,
          angleOffset: 0.28,
          nav: 'ops',
        },
        {
          id: 'sys-res',
          label: 'SYSTEM RESOURCES',
          sub: `CPU ${st.cpuLoadPct}% · RAM ${st.ramUsedPct}%`,
          ringIdx: 4,
          angleOffset: 0.68,
          nav: 'resources',
        },
        {
          id: 'fleet-srv',
          label: 'SERVER FLEET AGENT',
          sub: `${onlineSrvCount}/${st.fleetServers.length} ONLINE · CLIENT ZIP`,
          ringIdx: 5,
          angleOffset: 0.92,
          nav: 'network-radar',
        },
        {
          id: 'ai-audit',
          label: `AI ENGINE (${st.reasoningPreset.toUpperCase()})`,
          sub: `${st.aiUsage?.totalRequests ?? 0} REQ · ${st.aiUsage?.totalEstTokens ?? 0} TOK`,
          ringIdx: 6,
          angleOffset: -0.18,
          nav: 'ai-studio',
        },
        {
          id: 'wifi-lan',
          label: 'WI-FI & LAN RADAR',
          sub: st.radarOverview
            ? `${st.radarOverview.wifiNetworks.length} APs · ${st.radarOverview.lanDevices.length} LAN`
            : 'SCANNING HOST',
          ringIdx: 8,
          angleOffset: -0.58,
          nav: 'network-radar',
        },
        {
          id: 'gpu-gaming',
          label: 'GAMING & DRIVERS',
          sub: gpuLabel,
          ringIdx: 10,
          angleOffset: -0.96,
          nav: 'win-gaming',
        },
        {
          id: 'policy-audit',
          label: 'POLICY & AUDIT VAULT',
          sub: `${st.auditCount} EVENTS · ${st.wsCount} VAULTS`,
          ringIdx: 12,
          angleOffset: 1.05,
          nav: 'security',
        },
      ];

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      const nextRects: Array<{ id: string; x: number; y: number; w: number; h: number; nav?: TacticalNavTarget }> = [];
      const boxW = Math.max(132, 152 * scale);
      const boxH = Math.max(22, 24 * scale);

      calloutNodes.forEach((node, idx) => {
        const ringR = ringRadii[Math.min(node.ringIdx, ringRadii.length - 1)];
        const anchor = project3D(ringR * 0.55, node.angleOffset - rot * 0.65);
        const offset = st.calloutOffsets[node.id] ?? { dx: 0, dy: 0 };
        const safeRightBound = w > 760 ? w - 280 - boxW : w - boxW - 12;
        const baseX = Math.max(
          278,
          Math.min(safeRightBound, cx + 62 * scale + (idx % 2) * 14 * scale)
        );
        const baseY = cy - 116 * scale + idx * 34 * scale;
        const labelX = Math.max(8, Math.min(w - boxW - 8, baseX + offset.dx));
        const labelY = Math.max(18, Math.min(h - boxH - 12, baseY + offset.dy));
        const boxTop = labelY - 12;

        // Leader line connects dynamically to left or right edge of movable box
        const attachX = labelX + boxW * 0.5 >= anchor.x ? labelX - 2 : labelX + boxW + 2;
        const elbowX = labelX + boxW * 0.5 >= anchor.x ? labelX - 12 : labelX + boxW + 12;
        const attachY = boxTop + boxH * 0.48;

        ctx.beginPath();
        ctx.moveTo(anchor.x, anchor.y);
        ctx.lineTo(elbowX, attachY);
        ctx.lineTo(attachX, attachY);
        ctx.strokeStyle =
          st.hoveredCalloutId === node.id
            ? st.isDark
              ? 'rgba(255, 180, 50, 0.95)'
              : 'rgba(2, 132, 199, 0.95)'
            : st.isDark
              ? 'rgba(255, 138, 0, 0.55)'
              : 'rgba(2, 132, 199, 0.65)';
        ctx.lineWidth = st.hoveredCalloutId === node.id ? 1.5 : 1;
        ctx.stroke();

        ctx.fillStyle = st.isDark ? '#FF8A00' : '#0284C7';
        ctx.fillRect(anchor.x - 2, anchor.y - 2, 4, 4);

        ctx.fillStyle = st.isDark ? 'rgba(11, 10, 9, 0.92)' : 'rgba(255, 255, 255, 0.96)';
        ctx.fillRect(labelX, boxTop, boxW, boxH);
        ctx.strokeStyle =
          st.hoveredCalloutId === node.id
            ? st.isDark
              ? '#FFD166'
              : '#0284C7'
            : st.isDark
              ? 'rgba(255, 138, 0, 0.55)'
              : 'rgba(56, 189, 248, 0.9)';
        ctx.lineWidth = st.hoveredCalloutId === node.id ? 1.4 : 1;
        ctx.strokeRect(labelX, boxTop, boxW, boxH);

        // Subtle drag-grip dots on top-right corner of movable callout box
        ctx.fillStyle = st.isDark ? 'rgba(255, 138, 0, 0.5)' : 'rgba(2, 132, 199, 0.5)';
        for (let gx = 0; gx < 2; gx++) {
          for (let gy = 0; gy < 3; gy++) {
            ctx.fillRect(labelX + boxW - 10 + gx * 3.5, boxTop + 4 + gy * 3.5, 1.8, 1.8);
          }
        }

        ctx.fillStyle = st.isDark ? '#FF8A00' : '#0369A1';
        ctx.font = `bold ${Math.max(8, Math.round(9 * scale))}px "JetBrains Mono", monospace`;
        ctx.fillText(node.label, labelX + 5, labelY - 2);

        ctx.fillStyle = st.isDark ? '#9E8264' : '#475569';
        ctx.font = `${Math.max(7, Math.round(8 * scale))}px "JetBrains Mono", monospace`;
        ctx.fillText(node.sub, labelX + 5, labelY + 7 * scale);

        nextRects.push({
          id: node.id,
          x: labelX,
          y: boxTop,
          w: boxW,
          h: boxH,
          nav: node.nav,
        });
      });

      calloutRectsRef.current = nextRects;
      ctx.restore();
    };

    const tick = () => {
      if (liveHudRef.current.paused || document.hidden || !isCanvasVisible) {
        animId = window.requestAnimationFrame(tick);
        return;
      }
      draw(true);
      animId = window.requestAnimationFrame(tick);
    };

    gravityDrawRef.current = draw;
    draw(false);
    animId = window.requestAnimationFrame(tick);

    return () => {
      gravityDrawRef.current = null;
      window.cancelAnimationFrame(animId);
      ro.disconnect();
      io.disconnect();
    };
  }, [paused, compactMode, isDark, pitchTilt, rotationOffset]);

  // Repaint canvas immediately when movable boxes, hover state, or fleet telemetry change (even when paused)
  useEffect(() => {
    gravityDrawRef.current?.(false);
  }, [calloutOffsets, hoveredCalloutId, fleetServers, reasoningPreset]);

  // 2. Top-Right 3D Isometric Polyhedron — Driven by Real CPU, RAM & Integrity Vector
  useEffect(() => {
    if (compactMode) return;
    const canvas = polyCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let angle = 0.4;
    let lastPolyTs = 0;

    const baseVertices: Array<[number, number, number]> = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
      [-1, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [-1, 1, 1],
      [0, -1.45, 0],
      [0, 1.45, 0],
    ];

    const edges: Array<[number, number]> = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
      [0, 8], [1, 8], [4, 8], [5, 8],
      [2, 9], [3, 9], [6, 9], [7, 9],
    ];

    const renderPoly = (now = 0) => {
      const st = liveHudRef.current;
      if (document.hidden && !st.paused) {
        animId = window.requestAnimationFrame(renderPoly);
        return;
      }
      if (!st.paused && lastPolyTs && now - lastPolyTs < 33) {
        animId = window.requestAnimationFrame(renderPoly);
        return;
      }
      lastPolyTs = now;

      const cpuF = Math.max(0, Math.min(1, st.cpuLoadPct / 100));
      const ramF = Math.max(0, Math.min(1, st.ramUsedPct / 100));
      if (!st.paused) {
        angle += 0.012 + cpuF * 0.036;
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.5;
      // Scale reflects real host RAM & CPU pressure
      const rScale = Math.min(w, h) * (0.23 + ramF * 0.07);

      const projected = baseVertices.map(([vx, vy, vz], vIdx) => {
        // Top/bottom apex elongates with real CPU load
        const yMod = vIdx >= 8 ? vy * (0.85 + cpuF * 0.35) : vy;
        const cosY = Math.cos(angle);
        const sinY = Math.sin(angle);
        const x1 = vx * cosY - vz * sinY;
        const z1 = vx * sinY + vz * cosY;

        const cosX = Math.cos(0.48);
        const sinX = Math.sin(0.48);
        const y2 = yMod * cosX - z1 * sinX;
        const z2 = yMod * sinX + z1 * cosX;

        const persp = 3.2 / (3.2 + z2 * 0.45);
        return {
          x: cx + x1 * rScale * persp,
          y: cy + y2 * rScale * persp,
        };
      });

      ctx.beginPath();
      ctx.moveTo(projected[0].x, projected[0].y);
      ctx.lineTo(projected[1].x, projected[1].y);
      ctx.lineTo(projected[5].x, projected[5].y);
      ctx.lineTo(projected[6].x, projected[6].y);
      ctx.lineTo(projected[2].x, projected[2].y);
      ctx.closePath();
      ctx.fillStyle = st.isDark
        ? `rgba(255, 138, 0, ${(0.1 + cpuF * 0.16).toFixed(2)})`
        : `rgba(14, 165, 233, ${(0.12 + cpuF * 0.16).toFixed(2)})`;
      ctx.fill();

      for (const [a, b] of edges) {
        ctx.beginPath();
        ctx.moveTo(projected[a].x, projected[a].y);
        ctx.lineTo(projected[b].x, projected[b].y);
        ctx.strokeStyle = st.isDark ? 'rgba(255, 148, 25, 0.78)' : 'rgba(2, 132, 199, 0.85)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      for (const pt of projected) {
        ctx.fillStyle = st.isDark ? '#FFD166' : '#0369A1';
        ctx.fillRect(pt.x - 1.5, pt.y - 1.5, 3, 3);
      }

      if (!st.paused) {
        animId = window.requestAnimationFrame(renderPoly);
      }
    };

    renderPoly(0);
    return () => window.cancelAnimationFrame(animId);
  }, [isDark, paused, compactMode]);

  // 3. Bottom-Left Mini Aviation Subspace Radar Sweep Canvas (real Wi-Fi APs + LAN + ADB)
  useEffect(() => {
    if (compactMode) return;
    const canvas = radarCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let sweepAngle = -Math.PI / 2;
    let lastRadarTs = 0;

    const renderRadar = (now = 0) => {
      const st = liveHudRef.current;
      if (document.hidden && !st.paused) {
        animId = window.requestAnimationFrame(renderRadar);
        return;
      }
      if (!st.paused && lastRadarTs && now - lastRadarTs < 33) {
        animId = window.requestAnimationFrame(renderRadar);
        return;
      }
      lastRadarTs = now;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (!st.paused) {
        sweepAngle = (sweepAngle + 0.036) % (Math.PI * 2);
      }

      const cx = w * 0.5;
      const cy = h * 0.5;
      const maxR = Math.min(w, h) * 0.44;

      // Concentric aviation range rings
      [0.33, 0.66, 1.0].forEach((frac) => {
        ctx.beginPath();
        ctx.arc(cx, cy, maxR * frac, 0, Math.PI * 2);
        ctx.strokeStyle = st.isDark ? 'rgba(63, 185, 80, 0.34)' : 'rgba(2, 132, 199, 0.36)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      });

      // Compass ticks every 30 deg
      for (let deg = 0; deg < 360; deg += 30) {
        const rad = ((deg - 90) * Math.PI) / 180;
        const inner = deg % 90 === 0 ? maxR - 5 : maxR - 3;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(rad) * inner, cy + Math.sin(rad) * inner);
        ctx.lineTo(cx + Math.cos(rad) * maxR, cy + Math.sin(rad) * maxR);
        ctx.strokeStyle = st.isDark ? 'rgba(63, 185, 80, 0.55)' : 'rgba(2, 132, 199, 0.55)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // Crosshairs
      ctx.beginPath();
      ctx.moveTo(cx - maxR, cy);
      ctx.lineTo(cx + maxR, cy);
      ctx.moveTo(cx, cy - maxR);
      ctx.lineTo(cx, cy + maxR);
      ctx.strokeStyle = st.isDark ? 'rgba(63, 185, 80, 0.18)' : 'rgba(100, 116, 139, 0.25)';
      ctx.stroke();

      // Aviation Phosphor Sweep Cone
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, maxR, sweepAngle - 0.6, sweepAngle);
      ctx.closePath();
      ctx.fillStyle = st.isDark ? 'rgba(63, 185, 80, 0.24)' : 'rgba(14, 165, 233, 0.24)';
      ctx.fill();

      // Leading ray
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sweepAngle) * maxR, cy + Math.sin(sweepAngle) * maxR);
      ctx.strokeStyle = st.isDark ? '#4ADE80' : '#0284C7';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Genuine detected Wi-Fi/LAN/ADB blips with phosphor persistence
      for (const b of st.realRadarBlips) {
        const bx = cx + Math.cos(b.a) * maxR * b.r;
        const by = cy + Math.sin(b.a) * maxR * b.r;
        const alpha = st.paused ? 0.9 : computePhosphorAlpha(b.a, sweepAngle);
        ctx.fillStyle =
          b.kind === 'srv'
            ? b.online
              ? `rgba(63, 185, 80, ${alpha})`
              : `rgba(245, 158, 11, ${alpha})`
            : b.kind === 'wifi'
              ? st.isDark
                ? `rgba(74, 222, 128, ${alpha})`
                : `rgba(2, 132, 199, ${alpha})`
              : st.isDark
                ? `rgba(255, 138, 0, ${alpha})`
                : `rgba(3, 105, 161, ${alpha})`;
        if (b.kind === 'srv') {
          ctx.save();
          ctx.translate(bx, by);
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-2.5, -2.5, 5, 5);
          ctx.restore();
        } else {
          ctx.fillRect(bx - 2, by - 2, 4, 4);
        }
      }

      if (!st.paused) {
        animId = window.requestAnimationFrame(renderRadar);
      }
    };

    renderRadar(0);
    return () => window.cancelAnimationFrame(animId);
  }, [isDark, paused, compactMode]);

  // Real Audit Tape Rows Only (no synthetic script timestamps)
  const tapeRows = useMemo(() => {
    const base = auditEntries.slice(0, 12).map((e) => ({
      id: e.id,
      time: new Date(e.timestamp).toLocaleTimeString([], {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      actor: e.actor,
      command: e.command,
      risk: e.riskTier,
      status: e.exitCode === 0 ? 'OK' : 'WARN',
    }));

    if (tapeFilter === 'SHELL') {
      return base.filter((r) => !r.actor.toLowerCase().includes('ai'));
    }
    if (tapeFilter === 'AI') {
      return base.filter(
        (r) =>
          r.actor.toLowerCase().includes('ai') ||
          r.actor.toLowerCase().includes('gemini') ||
          r.command.toLowerCase().includes('ai')
      );
    }
    if (tapeFilter === 'SEC') {
      return base.filter((r) => r.risk === 'elevated' || r.risk === 'destructive');
    }
    return base;
  }, [auditEntries, tapeFilter]);

  // 16x8 Real CPU Core, Process Memory & RAM Allocation Sector Map (128 real telemetry slots)
  const heatmapCells = useMemo(() => {
    const cores = resourceSnap?.cpu.cores ?? [];
    const procs = resourceSnap?.topProcesses ?? [];
    const maxProcMb = Math.max(1, ...procs.map((p) => p.memoryMb));
    const ramAllocatedSlots = Math.round((ramUsedPct / 100) * 64);

    return Array.from({ length: 128 }, (_, idx) => {
      if (idx < 64) {
        // Upper 64 slots: real per-core CPU load & rolling CPU history
        if (idx < cores.length) {
          const pct = Math.round(cores[idx].usagePct);
          return {
            idx,
            label: `CPU C${cores[idx].core} · ${pct}%`,
            level: pct >= 75 ? 'hot' : pct >= 40 ? 'warm' : pct >= 8 ? 'dim' : 'idle',
            loadPct: pct,
          };
        }
        const hIdx = cpuHistory.length - 1 - (idx - cores.length);
        const pct = hIdx >= 0 ? Math.round(cpuHistory[hIdx]) : 0;
        return {
          idx,
          label: hIdx >= 0 ? `CPU T-${idx - cores.length} · ${pct}%` : 'CPU History · Standby',
          level: pct >= 75 ? 'hot' : pct >= 40 ? 'warm' : pct >= 8 ? 'dim' : 'idle',
          loadPct: pct,
        };
      }
      // Lower 64 slots: real top running processes + physical RAM pages
      const slot = idx - 64;
      const proc = procs[slot];
      if (proc) {
        const share = Math.min(100, Math.round((proc.memoryMb / maxProcMb) * 100));
        return {
          idx,
          label: `PROC ${proc.name} (${Math.round(proc.memoryMb)} MB)`,
          level: share >= 75 ? 'hot' : share >= 40 ? 'warm' : 'dim',
          loadPct: share,
        };
      }
      const allocated = slot < ramAllocatedSlots;
      return {
        idx,
        label: allocated ? `RAM Page #${slot + 1} · Used (${ramUsedPct}%)` : `RAM Page #${slot + 1} · Free`,
        level: !allocated ? 'idle' : slot > 52 ? 'hot' : slot > 32 ? 'warm' : 'dim',
        loadPct: allocated ? ramUsedPct : 0,
      };
    });
  }, [resourceSnap?.cpu.cores, resourceSnap?.topProcesses, cpuHistory, ramUsedPct]);

  const scopedAppsCount = apps.filter((a) => a.accessLevel !== 'blocked').length;
  const policyScore =
    executionMode === 'safe-allowlist' ? 100 : executionMode === 'approval-required' ? 85 : 60;

  const modeShort =
    executionMode === 'safe-allowlist'
      ? 'SAFE'
      : executionMode === 'approval-required'
        ? 'APPROVAL'
        : 'FULL';

  // Subsystem bars flanking the central circular gauge (100% real host state, clickable deep-links)
  const leftSubsystems: Array<{ label: string; pct: number; val: string; nav: TacticalNavTarget }> = [
    { label: 'POLICY MODE', pct: policyScore, val: modeShort, nav: 'security' },
    { label: 'SCOPED APPS', pct: apps.length > 0 ? Math.round((scopedAppsCount / apps.length) * 100) : 0, val: `${scopedAppsCount}/${apps.length}`, nav: 'security' },
    { label: 'AUDIT LOGS', pct: Math.min(100, auditEntries.length * 5), val: `${auditEntries.length} EVT`, nav: 'security' },
    { label: 'WORKSPACES', pct: Math.min(100, workspaces.length * 25), val: `${workspaces.length} DIR`, nav: 'workspace' },
    { label: 'AI AGENTS', pct: agents.length > 0 ? Math.round((activeAgentsCount / agents.length) * 100) : 0, val: `${activeAgentsCount}/${agents.length}`, nav: 'agents' },
    { label: 'AI TOKENS', pct: Math.min(100, (aiUsage?.totalRequests ?? 0) * 10), val: `${aiUsage?.totalRequests ?? 0} REQ`, nav: 'ai-studio' },
  ];

  const onlineServersCount = fleetServers.filter((s) => s.online).length;
  const rightSubsystems: Array<{ label: string; pct: number; val: string; nav: TacticalNavTarget }> = [
    { label: 'WI-FI APs', pct: Math.min(100, (radarOverview?.wifiNetworks.length ?? 0) * 20), val: `${radarOverview?.wifiNetworks.length ?? 0} APs`, nav: 'network-radar' },
    { label: 'LAN HOSTS', pct: Math.min(100, (radarOverview?.lanDevices.length ?? 0) * 15), val: `${radarOverview?.lanDevices.length ?? 0} ARP`, nav: 'network-radar' },
    {
      label: 'FLEET SRV',
      pct: fleetServers.length > 0 ? Math.round((onlineServersCount / fleetServers.length) * 100) : 0,
      val: `${onlineServersCount}/${fleetServers.length} ON`,
      nav: 'network-radar',
    },
    { label: 'ANDROID ADB', pct: adbOverview?.adbInstalled ? 100 : 0, val: adbOverview ? `${adbOverview.devices.length} DEV` : 'SCAN', nav: 'adb' },
    { label: 'HOST RAM', pct: ramUsedPct, val: `${ramUsedPct}%`, nav: 'resources' },
    { label: 'CPU LOAD', pct: cpuLoadPct, val: `${cpuLoadPct}%`, nav: 'resources' },
  ];

  return (
    <div className="space-y-2.5 font-mono text-xs select-none">
      {/* SUB-HEADER CONTROL STRIP */}
      <div className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 font-bold text-[#0284C7] dark:text-[#FF8A00] tracking-wider uppercase">
            <span className="w-2 h-2 bg-[#0284C7] dark:bg-[#FF8A00] inline-block" />
            <span>MONEY 3D COMMAND DECK // LIVE SINGULARITY HUD</span>
          </span>
          <span className="text-[#475569] dark:text-[#9E8264]">ANGLE: {(pitchTilt * 68).toFixed(1)}°</span>
          <span className="text-[#475569] dark:text-[#9E8264]">SECTOR: {activeWs?.name.toUpperCase() || 'PRIMARY'}</span>
          <span className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold">FOV: {fovPreset}</span>
          <span className="text-[#0284C7] dark:text-[#FF8A00] tabular-nums font-semibold">
            PROCS: {resourceSnap?.topProcesses.length ?? 0} · CPU: {cpuLoadPct}%
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['TILTED', 'DEEP', 'ORBIT'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setFovPreset(preset)}
              className={`px-2 py-0.5 text-[10px] uppercase tracking-wider border transition-colors ${
                fovPreset === preset
                  ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] dark:border-[#FF8A00] dark:bg-[#FF8A00]/20 dark:text-[#FF8A00] font-bold'
                  : 'border-[#CBD5E1] text-[#475569] hover:text-[#0F172A] hover:border-[#38BDF8] dark:border-[#2C1F12] dark:text-[#9E8264] dark:hover:text-[#F5E7D6]'
              }`}
            >
              FOV:{preset}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setCompactMode((c) => !c)}
            aria-pressed={compactMode}
            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] uppercase border transition-colors font-semibold ${
              compactMode
                ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] dark:border-[#FF8A00] dark:bg-[#FF8A00]/20 dark:text-[#FF8A00]'
                : 'border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:border-[#0284C7] dark:border-[#2C1F12] dark:bg-transparent dark:text-[#F5E7D6] dark:hover:border-[#FF8A00]'
            }`}
          >
            <Cpu className="w-3 h-3" />
            <span>{compactMode ? 'LOW-POWER: ON' : 'COMPACT HUD'}</span>
          </button>
          {!compactMode && hasCustomLayout && (
            <button
              type="button"
              onClick={handleResetHudLayout}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] uppercase border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:border-[#0284C7] dark:border-[#2C1F12] dark:bg-transparent dark:text-[#FF8A00] dark:hover:border-[#FF8A00]"
            >
              <RotateCcw className="w-3 h-3" />
              <span>RESET BOXES</span>
            </button>
          )}
          {!compactMode && (
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] uppercase border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:border-[#0284C7] hover:bg-[#E0F2FE] dark:border-[#2C1F12] dark:bg-transparent dark:text-[#F5E7D6] dark:hover:border-[#FF8A00]"
            >
              {paused ? (
                <Play className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00]" />
              ) : (
                <Pause className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00]" />
              )}
              <span>{paused ? 'RESUME MESH' : 'FREEZE MESH'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setAiAuditOpen(true)}
            aria-label="Open Advanced AI Audit for 3D Tactical Deck"
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] uppercase border border-[#16A34A] bg-[#ECFDF5] text-[#15803D] hover:bg-[#DCFCE7] dark:border-[#3FB950]/70 dark:bg-[#0F2417] dark:text-[#3FB950] dark:hover:bg-[#173624] font-bold"
          >
            <Bot className="w-3 h-3" />
            <span>AI AUDIT ({reasoningPreset.toUpperCase()})</span>
          </button>
        </div>
      </div>

      <PanelAiAuditDrawer
        open={aiAuditOpen}
        onClose={() => setAiAuditOpen(false)}
        token={token}
        sectionId="mesh-hud"
        sectionLabel="3D Tactical Deck"
        connections={connections}
        defaultReasoningPreset={reasoningPreset}
        onSendCommandToWorkbench={onSendCommandToWorkbench}
        onAuditUpdated={onAuditUpdated}
      />

      {/* =====================================================================
          HERO 3D GRAVITY-WELL / SINGULARITY VIEWPORT OR LOW-POWER COMPACT GRID
          ===================================================================== */}
      {compactMode ? (
        <section
          aria-label="Low-Power Compact Tactical Grid"
          className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
              ◆ LOW-POWER COMPACT HUD · ZERO 3D GPU OVERHEAD · CLICK ANY MODULE TO JUMP
            </span>
            <span className="text-[10px] text-[#475569] dark:text-[#9E8264] tabular-nums">
              HOST {mHost(systemMetrics?.hostname) || 'LOCAL'} · IP {mIp(radarOverview?.localIp || '127.0.0.1')}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              {
                nav: 'workbench' as TacticalNavTarget,
                title: '01 · WORKBENCH TTY',
                metric: `${executionMode.toUpperCase()}`,
                detail: `${auditEntries.length} ledger events`,
              },
              {
                nav: 'resources' as TacticalNavTarget,
                title: '06 · RESOURCES',
                metric: `CPU ${cpuLoadPct}% · RAM ${ramUsedPct}%`,
                detail: `${cpuCores} logical cores · ${resourceSnap?.topProcesses.length ?? 0} procs`,
              },
              {
                nav: 'ai-studio' as TacticalNavTarget,
                title: '04 · AI STUDIO',
                metric: `${aiUsage?.totalRequests ?? 0} REQ`,
                detail: `${aiUsage?.totalEstTokens ?? 0} est tokens`,
              },
              {
                nav: 'network-radar' as TacticalNavTarget,
                title: '13 · WI-FI, LAN & FLEET',
                metric: `${fleetServers.filter((s) => s.online).length}/${fleetServers.length} SRV · ${radarOverview?.lanDevices.length ?? 0} LAN`,
                detail: `${radarOverview?.wifiNetworks.length ?? 0} APs · ${radarOverview?.activeConnections.length ?? 0} sockets`,
              },
              {
                nav: 'win-updates' as TacticalNavTarget,
                title: '09 · DRIVERS & MULTI-GPU',
                metric: resourceSnap?.gpu?.available ? resourceSnap.gpu.name.slice(0, 18) : 'HARDWARE MATCH',
                detail: 'Installed drivers & 7+ feeds',
              },
              {
                nav: 'win-gaming' as TacticalNavTarget,
                title: '12 · GAMING & VAULT',
                metric: 'FPS / VISUALS / UNDO',
                detail: '1-Click Restore & .ps1 export',
              },
              {
                nav: 'adb' as TacticalNavTarget,
                title: '14 · ANDROID ADB',
                metric: `${adbOverview?.devices.length ?? 0} DEVICES`,
                detail: adbOverview?.adbInstalled ? 'ADB bridge ready' : 'ADB not detected',
              },
              {
                nav: 'virt' as TacticalNavTarget,
                title: '08 · VMs & WSL2',
                metric: 'HYPER-V / WSL',
                detail: 'Manage VMs & .wslconfig',
              },
              {
                nav: 'security' as TacticalNavTarget,
                title: '15 · ZERO-TRUST',
                metric: `IDX ${integrityPct}%`,
                detail: 'DLP, FIM & Session Policy',
              },
              {
                nav: 'security' as TacticalNavTarget,
                title: '15 · AUDIT LEDGER',
                metric: `${scopedAppsCount}/${apps.length} APPS`,
                detail: `${reasoningPreset.toUpperCase()} AI Audits Ready`,
              },
            ].map((tile) => (
              <button
                key={tile.nav + tile.title}
                type="button"
                onClick={() => onNavigate(tile.nav)}
                className="text-left p-2.5 border border-[#CBD5E1] dark:border-[#2C1F12] bg-[#F8FAFC] dark:bg-[#120E0B] hover:border-[#0284C7] dark:hover:border-[#FF8A00] transition-colors space-y-1"
              >
                <p className="text-[10px] font-bold text-[#0284C7] dark:text-[#FF8A00] truncate">
                  {tile.title}
                </p>
                <p className="text-xs font-bold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums truncate">
                  {tile.metric}
                </p>
                <p className="text-[10px] text-[#475569] dark:text-[#9E8264] truncate">
                  {tile.detail}
                </p>
              </button>
            ))}
          </div>
        </section>
      ) : (
      <section
        ref={gravitySectionRef}
        aria-label="3D Gravity-Well Singularity Topology"
        className="hud-reticle relative bg-[#F4F7FB] dark:bg-[#050507] border border-[#CBD5E1] dark:border-[#2C1F12] h-[400px] sm:h-[440px] overflow-hidden"
        onMouseDown={(e) => {
          const canvas = gravityCanvasRef.current;
          if (canvas && e.target === canvas) {
            const rect = canvas.getBoundingClientRect();
            const px = e.clientX - rect.left;
            const py = e.clientY - rect.top;
            const hit = calloutRectsRef.current.find(
              (r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
            );
            if (hit) {
              const cur = calloutOffsets[hit.id] ?? { dx: 0, dy: 0 };
              calloutDragRef.current = {
                id: hit.id,
                startX: e.clientX,
                startY: e.clientY,
                origDx: cur.dx,
                origDy: cur.dy,
                moved: false,
                nav: hit.nav,
              };
              return;
            }
          }
          dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
        }}
        onMouseMove={(e) => {
          if (calloutDragRef.current || overlayDragRef.current) return;
          const canvas = gravityCanvasRef.current;
          if (canvas && !dragRef.current.active) {
            const rect = canvas.getBoundingClientRect();
            const px = e.clientX - rect.left;
            const py = e.clientY - rect.top;
            const hit = calloutRectsRef.current.find(
              (r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
            );
            setHoveredCalloutId(hit?.id ?? null);
          }
          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.lastX;
          const dy = e.clientY - dragRef.current.lastY;
          dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
          setRotationOffset((r) => r + dx * 0.008);
          setPitchTilt((t) => Math.min(0.88, Math.max(0.28, t + dy * 0.003)));
        }}
        onMouseLeave={() => {
          if (!calloutDragRef.current) {
            setHoveredCalloutId(null);
          }
        }}
      >
        <canvas
          ref={gravityCanvasRef}
          data-testid="galaxy-mesh-canvas"
          className={`w-full h-full block ${
            hoveredCalloutId ? 'cursor-move' : 'cursor-grab active:cursor-grabbing'
          }`}
        />

        {/* Bottom-Center Subtle Interaction Hint */}
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 text-[9px] uppercase tracking-wider bg-white/85 dark:bg-[#0B0A09]/85 border border-[#CBD5E1] dark:border-[#2C1F12] text-[#475569] dark:text-[#9E8264]">
          DRAG CALLOUT BOXES OR CORNER CARDS · DRAG MESH TO ORBIT
        </div>

        {/* OVERLAY 1 (Top-Left, Movable): ACTIVE TOKENS & STREAM */}
        <div
          style={{
            transform: `translate3d(${overlayOffsets.tokens.dx}px, ${overlayOffsets.tokens.dy}px, 0)`,
          }}
          className="absolute top-3 left-3 w-64 bg-white/95 dark:bg-[#0B0A09]/92 border border-[#CBD5E1] dark:border-[#2C1F12] shadow-sm dark:shadow-none p-2.5 space-y-1.5 pointer-events-auto"
        >
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              overlayDragRef.current = {
                id: 'tokens',
                startX: e.clientX,
                startY: e.clientY,
                origDx: overlayOffsets.tokens.dx,
                origDy: overlayOffsets.tokens.dy,
              };
            }}
            title="Drag box across 3D galaxy mesh"
            className="flex items-center justify-between text-[10px] uppercase tracking-wider cursor-move pb-0.5 border-b border-transparent hover:border-[#0284C7]/40 dark:hover:border-[#FF8A00]/40"
          >
            <span className="font-bold text-[#0284C7] dark:text-[#FF8A00] inline-flex items-center gap-1">
              <Move className="w-2.5 h-2.5 opacity-75" />
              <span>AI &amp; HOST STREAM</span>
            </span>
            <span className="text-[#475569] dark:text-[#9E8264] tabular-nums">
              {aiUsage?.totalRequests ?? 0} REQ · {reasoningPreset.toUpperCase()}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-bold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums truncate">
              {aiUsage?.lastModelUsed || systemInfo?.modelName || 'gemini-4-hydrogen'}
            </span>
            <button
              type="button"
              onClick={() => setSparkMetric((m) => (m === 'ram' ? 'cpu' : 'ram'))}
              className="text-[9px] px-1 border border-[#CBD5E1] dark:border-[#2C1F12] text-[#0284C7] dark:text-[#FF8A00] font-semibold shrink-0"
            >
              {sparkMetric.toUpperCase()} SPARK
            </button>
          </div>
          {/* Live RAM / CPU Sparkline */}
          {(() => {
            const series = sparkMetric === 'cpu' ? cpuHistory : ramHistory;
            const fallbackVal = sparkMetric === 'cpu' ? cpuLoadPct : ramUsedPct;
            const pts = (series.length >= 2 ? series : [fallbackVal, fallbackVal]).map(
              (pct, idx, arr) => {
                const x = Math.round((idx / Math.max(1, arr.length - 1)) * 180);
                const y = Math.round(26 - (Math.min(100, Math.max(0, pct)) / 100) * 22);
                return `${x},${y}`;
              }
            );
            const linePoints = pts.join(' ');
            const areaPoints = `0,28 ${linePoints} 180,28`;
            return (
              <svg viewBox="0 0 180 28" className="w-full h-7 overflow-visible">
                <polyline
                  fill="none"
                  stroke={isDark ? '#FF8A00' : '#0284C7'}
                  strokeWidth="1.5"
                  points={linePoints}
                />
                <polyline
                  fill={isDark ? 'rgba(255, 138, 0, 0.14)' : 'rgba(2, 132, 199, 0.14)'}
                  stroke="none"
                  points={areaPoints}
                />
              </svg>
            );
          })()}
          <div className="flex items-center justify-between gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => onNavigate('workbench')}
              className="px-2 py-0.5 text-[10px] uppercase border border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] hover:bg-[#BAE6FD] dark:border-[#FF8A00] dark:bg-transparent dark:text-[#FF8A00] dark:hover:bg-[#FF8A00]/15 font-semibold"
            >
              WORKBENCH [1]
            </button>
            <button
              type="button"
              onClick={() => setAiAuditOpen(true)}
              className="px-2 py-0.5 text-[10px] uppercase border border-[#16A34A] dark:border-[#3FB950] text-[#15803D] dark:text-[#3FB950] font-semibold"
            >
              RUN AUDIT
            </button>
          </div>
        </div>

        {/* OVERLAY 2 (Bottom-Left, Movable): SUBSPACE RADAR // WI-FI, LAN & FLEET */}
        <div
          style={{
            transform: `translate3d(${overlayOffsets.radar.dx}px, ${overlayOffsets.radar.dy}px, 0)`,
          }}
          className="absolute bottom-3 left-3 w-64 bg-white/95 dark:bg-[#0B0A09]/92 border border-[#CBD5E1] dark:border-[#2C1F12] shadow-sm dark:shadow-none p-2.5 space-y-1.5 pointer-events-auto"
        >
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              overlayDragRef.current = {
                id: 'radar',
                startX: e.clientX,
                startY: e.clientY,
                origDx: overlayOffsets.radar.dx,
                origDy: overlayOffsets.radar.dy,
              };
            }}
            title="Drag box across 3D galaxy mesh"
            className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider whitespace-nowrap cursor-move pb-0.5 border-b border-transparent hover:border-[#0284C7]/40 dark:hover:border-[#FF8A00]/40"
          >
            <span className="font-bold text-[#0284C7] dark:text-[#FF8A00] inline-flex items-center gap-1">
              <Move className="w-2.5 h-2.5 opacity-75" />
              <span>SUBSPACE RADAR</span>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('network-radar')}
              className="text-[10px] text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline shrink-0"
            >
              FLEET &amp; LAN [13] →
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <canvas ref={radarCanvasRef} width={96} height={96} className="w-24 h-24 shrink-0" />
            <div className="space-y-1 text-[10px] min-w-0">
              <p className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold truncate">
                {radarOverview
                  ? `${radarOverview.wifiNetworks.length} APs · ${radarOverview.lanDevices.length} LAN`
                  : 'Scanning host...'}
              </p>
              <p className="text-[#15803D] dark:text-[#3FB950] font-semibold truncate">
                SERVERS: {fleetServers.filter((s) => s.online).length}/{fleetServers.length} ONLINE
              </p>
              <p className="text-[#475569] dark:text-[#9E8264] truncate">
                {radarOverview
                  ? `HOST: ${mIp(radarOverview.localIp)} (${radarOverview.activeConnections.length} SOCK)`
                  : 'Probing sockets...'}
              </p>
              {(adbOverview?.devices ?? []).length === 0 ? (
                <p className="text-[#475569] dark:text-[#9E8264] truncate">ADB: No devices</p>
              ) : (
                (adbOverview?.devices ?? []).slice(0, 1).map((dev) => (
                  <p key={dev.serial} className="text-[#0284C7] dark:text-[#FF8A00] font-semibold truncate">
                    ADB: {privateMode ? mSerial(dev.serial) : dev.model.slice(0, 12)}
                  </p>
                ))
              )}
            </div>
          </div>
        </div>

        {/* OVERLAY 3 (Top-Right, Movable): ISOMETRIC POLYHEDRON // HOST & FLEET TOPOLOGY */}
        <div
          style={{
            transform: `translate3d(${overlayOffsets.poly.dx}px, ${overlayOffsets.poly.dy}px, 0)`,
          }}
          className="hidden md:block absolute top-3 right-3 w-64 bg-white/95 dark:bg-[#0B0A09]/92 border border-[#CBD5E1] dark:border-[#2C1F12] shadow-sm dark:shadow-none p-2.5 space-y-1.5 pointer-events-auto"
        >
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              overlayDragRef.current = {
                id: 'poly',
                startX: e.clientX,
                startY: e.clientY,
                origDx: overlayOffsets.poly.dx,
                origDy: overlayOffsets.poly.dy,
              };
            }}
            title="Drag box across 3D galaxy mesh"
            className="flex items-center justify-between text-[10px] uppercase tracking-wider cursor-move pb-0.5 border-b border-transparent hover:border-[#0284C7]/40 dark:hover:border-[#FF8A00]/40"
          >
            <span className="font-bold text-[#0284C7] dark:text-[#FF8A00] inline-flex items-center gap-1">
              <Move className="w-2.5 h-2.5 opacity-75" />
              <span>ISOMETRIC TOPOLOGY</span>
            </span>
            <span className="text-[#0F172A] dark:text-[#F5E7D6] font-bold tabular-nums">IDX {Math.round(integrityPct)}</span>
          </div>
          <div className="flex items-center gap-2">
            <canvas ref={polyCanvasRef} width={92} height={92} className="w-23 h-23 shrink-0" />
            <div className="flex-1 space-y-1 text-[10px]">
              <div>
                <div className="flex justify-between">
                  <span className="text-[#475569] dark:text-[#9E8264]">RAM</span>
                  <span className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold tabular-nums">{ramUsedPct}%</span>
                </div>
                <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D]">
                  <div className="h-1 bg-[#0284C7] dark:bg-[#FF8A00]" style={{ width: `${ramUsedPct}%` }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[#475569] dark:text-[#9E8264]">CPU ({cpuCores}C)</span>
                  <span className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold tabular-nums">{cpuLoadPct}%</span>
                </div>
                <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D]">
                  <div className="h-1 bg-[#0EA5E9] dark:bg-[#FF8A00]" style={{ width: `${cpuLoadPct}%` }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[#475569] dark:text-[#9E8264]">FLEET</span>
                  <span className="text-[#15803D] dark:text-[#3FB950] font-semibold tabular-nums">
                    {fleetServers.filter((s) => s.online).length}/{fleetServers.length}
                  </span>
                </div>
                <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D]">
                  <div
                    className="h-1 bg-[#16A34A] dark:bg-[#3FB950]"
                    style={{
                      width: `${
                        fleetServers.length > 0
                          ? Math.round(
                              (fleetServers.filter((s) => s.online).length / fleetServers.length) *
                                100
                            )
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="text-[#475569] dark:text-[#9E8264]">ZERO-TRUST</span>
                  <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold tabular-nums">{integrityPct}%</span>
                </div>
                <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D]">
                  <div className="h-1 bg-[#0284C7] dark:bg-[#FF8A00]" style={{ width: `${integrityPct}%` }} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* OVERLAY 4 (Bottom-Right, Movable): ORBIT TRACKER // QUICK MODULE LAUNCHER */}
        <div
          style={{
            transform: `translate3d(${overlayOffsets.orbit.dx}px, ${overlayOffsets.orbit.dy}px, 0)`,
          }}
          className="hidden md:block absolute bottom-3 right-3 w-64 bg-white/95 dark:bg-[#0B0A09]/92 border border-[#CBD5E1] dark:border-[#2C1F12] shadow-sm dark:shadow-none p-2.5 space-y-1.5 pointer-events-auto"
        >
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              overlayDragRef.current = {
                id: 'orbit',
                startX: e.clientX,
                startY: e.clientY,
                origDx: overlayOffsets.orbit.dx,
                origDy: overlayOffsets.orbit.dy,
              };
            }}
            title="Drag box across 3D galaxy mesh"
            className="flex items-center justify-between text-[10px] uppercase tracking-wider cursor-move pb-0.5 border-b border-transparent hover:border-[#0284C7]/40 dark:hover:border-[#FF8A00]/40"
          >
            <span className="font-bold text-[#0284C7] dark:text-[#FF8A00] inline-flex items-center gap-1">
              <Move className="w-2.5 h-2.5 opacity-75" />
              <span>ORBIT TRACKER // NODES</span>
            </span>
            <span className="text-[#475569] dark:text-[#9E8264] inline-flex items-center gap-1">
              <GripHorizontal className="w-3 h-3" />
              <span>DRAG</span>
            </span>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#2C1F12]/70 text-[10px]">
            {[
              { label: '09. DRIVERS & MULTI-GPU', meta: 'HW MATCH', nav: 'win-updates' as const },
              { label: '12. GAMING & VAULT', meta: '1-CLICK UNDO', nav: 'win-gaming' as const },
              {
                label: '13. SERVER FLEET',
                meta: `${fleetServers.filter((s) => s.online).length}/${fleetServers.length} ON`,
                nav: 'network-radar' as const,
              },
              { label: '04. AI STUDIO', meta: reasoningPreset.toUpperCase(), nav: 'ai-studio' as const },
              { label: '15. ZERO-TRUST DLP', meta: 'SHA-256 FIM', nav: 'security' as const },
            ].map((row) => (
              <button
                key={row.nav}
                type="button"
                onClick={() => onNavigate(row.nav)}
                className="w-full py-1 flex items-center justify-between text-left hover:text-[#0284C7] dark:hover:text-[#FF8A00] transition-colors"
              >
                <span className="font-semibold text-[#0F172A] dark:text-[#F5E7D6] hover:text-[#0284C7] dark:hover:text-[#FF8A00]">
                  {row.label}
                </span>
                <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold tabular-nums">{row.meta}</span>
              </button>
            ))}
          </div>
        </div>
      </section>
      )}

      {/* =====================================================================
          ROW 1: FELDMAN TAPE (LEFT) | CIRCULAR GAUGE (CENTER) | 16x8 HEATMAP (RIGHT)
          ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
        {/* LEFT 4 COLS: FELDMAN TAPE // COMMAND & AUDIT LEDGER */}
        <section className="lg:col-span-4 hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
                ◆ MONEY COMMAND TAPE // EVENT &amp; SHELL STREAM
              </span>
              <div className="flex items-center gap-1">
                {(['ALL', 'SHELL', 'AI', 'SEC'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setTapeFilter(tab)}
                    className={`px-1.5 py-0.5 text-[9px] border ${
                      tapeFilter === tab
                        ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] dark:border-[#FF8A00] dark:bg-[#FF8A00]/20 dark:text-[#FF8A00] font-bold'
                        : 'border-[#CBD5E1] text-[#475569] dark:border-[#2C1F12] dark:text-[#9E8264]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#2C1F12]/60 max-h-44 overflow-y-auto console-scroll text-[11px]">
              {tapeRows.length === 0 ? (
                <div className="py-6 text-center text-[#64748B] dark:text-[#9E8264] text-[11px]">
                  No host commands or audit events recorded yet.
                </div>
              ) : (
                tapeRows.map((row) => (
                  <div
                    key={row.id}
                    className="py-1.5 flex items-center justify-between gap-2 hover:bg-[#F1F5F9] dark:hover:bg-[#14100C] px-1"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-[#64748B] dark:text-[#9E8264] tabular-nums">{row.time}</span>
                        <span className="text-[10px] font-bold text-[#0284C7] dark:text-[#FF8A00] truncate">
                          [{row.actor}]
                        </span>
                      </div>
                      <p className="text-[11px] text-[#0F172A] dark:text-[#F5E7D6] truncate">{mText(row.command)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSendCommandToWorkbench(row.command, row.actor)}
                      className="shrink-0 px-1.5 py-0.5 text-[9px] uppercase border border-[#CBD5E1] text-[#0284C7] hover:border-[#0284C7] hover:bg-[#E0F2FE] dark:border-[#2C1F12] dark:text-[#FF8A00] dark:hover:border-[#FF8A00] dark:hover:bg-transparent font-semibold"
                    >
                      LOAD
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2C1F12] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264]">
            <span>SHA-256 HASH-CHAINED LEDGER</span>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline uppercase"
            >
              OPEN AUDIT LEDGER [15] →
            </button>
          </div>
        </section>

        {/* CENTER 4 COLS: MESH INTEGRITY CIRCULAR RING GAUGE + SUBSYSTEM BARS */}
        <section className="lg:col-span-4 hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 flex flex-col justify-between">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
              ◆ MESH FILTER // ZERO-TRUST INTEGRITY
            </span>
            <span className="text-[10px] text-[#64748B] dark:text-[#9E8264] uppercase">24H WINDOW</span>
          </div>

          <div className="grid grid-cols-12 items-center gap-2 py-2">
            {/* Left 4 cols: Clickable Subsystem bars */}
            <div className="col-span-4 space-y-1.5">
              {leftSubsystems.map((sub) => (
                <button
                  key={sub.label}
                  type="button"
                  onClick={() => onNavigate(sub.nav)}
                  className="w-full text-left space-y-0.5 hover:opacity-80 transition-opacity"
                >
                  <div className="flex justify-between text-[9px]">
                    <span className="text-[#475569] dark:text-[#9E8264] truncate">{sub.label}</span>
                    <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold tabular-nums">{sub.val}</span>
                  </div>
                  <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D]">
                    <div className="h-1 bg-[#0284C7] dark:bg-[#FF8A00]" style={{ width: `${sub.pct}%` }} />
                  </div>
                </button>
              ))}
            </div>

            {/* Center 4 cols: Circular Ring Gauge */}
            <div className="col-span-4 flex flex-col items-center justify-center">
              <button
                type="button"
                onClick={() => onNavigate('security')}
                title="Open Zero-Trust & DLP"
                className="relative w-28 h-28 flex items-center justify-center hover:scale-[1.02] transition-transform"
              >
                <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    stroke={isDark ? '#24160E' : '#E2E8F0'}
                    strokeWidth="8"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="40"
                    fill="none"
                    stroke={isDark ? '#FF4D1A' : '#0284C7'}
                    strokeWidth="8"
                    strokeDasharray={`${(integrityPct / 100) * 251.2} 251.2`}
                    strokeLinecap="butt"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="31"
                    fill="none"
                    stroke={isDark ? '#FF8A00' : '#38BDF8'}
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-base font-bold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums">
                    {integrityPct}%
                  </span>
                  <span className="text-[8px] uppercase tracking-widest font-semibold text-[#0284C7] dark:text-[#FF8A00]">
                    ZERO-TRUST
                  </span>
                </div>
              </button>
            </div>

            {/* Right 4 cols: Clickable Subsystem bars */}
            <div className="col-span-4 space-y-1.5">
              {rightSubsystems.map((sub) => (
                <button
                  key={sub.label}
                  type="button"
                  onClick={() => onNavigate(sub.nav)}
                  className="w-full text-left space-y-0.5 hover:opacity-80 transition-opacity"
                >
                  <div className="flex justify-between text-[9px]">
                    <span className="text-[#475569] dark:text-[#9E8264] truncate">{sub.label}</span>
                    <span className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold tabular-nums">{sub.val}</span>
                  </div>
                  <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D]">
                    <div className="h-1 bg-[#0EA5E9] dark:bg-[#FF8A00]" style={{ width: `${sub.pct}%` }} />
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2C1F12] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264]">
            <span>MODE: {executionMode.toUpperCase()}</span>
            <button
              type="button"
              onClick={() => onNavigate('security')}
              className="text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline uppercase"
            >
              CONFIG DLP &amp; 2FA [15] →
            </button>
          </div>
        </section>

        {/* RIGHT 4 COLS: FELDMAN HEATMAP // 16x8 SECTOR MATRIX */}
        <section className="lg:col-span-4 hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
                ◆ LIVE CORE &amp; PROCESS MATRIX (16×8)
              </span>
              <span className="text-[10px] text-[#0F172A] dark:text-[#F5E7D6] font-semibold tabular-nums truncate max-w-[170px]">
                {hoveredSector !== null
                  ? heatmapCells[hoveredSector]?.label
                  : `${cpuCores}C · ${resourceSnap?.topProcesses.length ?? 0} PROCS`}
              </span>
            </div>

            <div className="grid grid-cols-16 gap-1 py-1">
              {heatmapCells.map((cell) => {
                const bg =
                  cell.level === 'hot'
                    ? 'bg-[#0284C7] border-[#0369A1] dark:bg-[#FF8A00] dark:border-[#FFD166]'
                    : cell.level === 'warm'
                      ? 'bg-[#38BDF8] border-[#0EA5E9] dark:bg-[#B85700] dark:border-[#FF8A00]/60'
                      : cell.level === 'dim'
                        ? 'bg-[#BAE6FD] border-[#7DD3FC] dark:bg-[#3D2410] dark:border-[#5C3718]'
                        : 'bg-[#F1F5F9] border-[#E2E8F0] dark:bg-[#14100D] dark:border-[#261B11]';
                return (
                  <div
                    key={cell.idx}
                    onMouseEnter={() => setHoveredSector(cell.idx)}
                    onMouseLeave={() => setHoveredSector(null)}
                    title={cell.label}
                    className={`h-3.5 border ${bg} transition-colors`}
                  />
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#2C1F12] flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264]">
            <span>REAL CPU CORES + TOP PROCESSES + RAM</span>
            <button
              type="button"
              onClick={() => onNavigate('resources')}
              className="text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline uppercase"
            >
              LIVE TELEMETRY [6] →
            </button>
          </div>
        </section>
      </div>

      {/* =====================================================================
          ROW 2: 4 TACTICAL TELEMETRY & QUICK-ACTION PANES
          ===================================================================== */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {/* PANE 1: HOST TIMELINE WAVEFORM */}
        <section className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1 whitespace-nowrap">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
              ◆ HOST TIMELINE
            </span>
            <span className="text-[10px] text-[#0F172A] dark:text-[#F5E7D6] font-semibold tabular-nums shrink-0">
              RAM {ramUsedPct}% · {systemMetrics?.processRssMb ?? 0} MB RSS
            </span>
          </div>
          {(() => {
            const samples = ramHistory.length >= 2 ? ramHistory : [ramUsedPct, ramUsedPct];
            const pts = samples.map((pct, idx) => {
              const x = Math.round((idx / Math.max(1, samples.length - 1)) * 240);
              const y = Math.round(50 - (Math.min(100, Math.max(0, pct)) / 100) * 44);
              return `${x},${y}`;
            });
            const linePts = pts.join(' ');
            const areaPts = `0,54 ${linePts} 240,54`;
            return (
              <svg viewBox="0 0 240 54" className="w-full h-14">
                <line
                  x1="0"
                  y1="27"
                  x2="240"
                  y2="27"
                  stroke={isDark ? '#2C1F12' : '#CBD5E1'}
                  strokeDasharray="2 2"
                />
                <polyline
                  fill={isDark ? 'rgba(255, 138, 0, 0.14)' : 'rgba(2, 132, 199, 0.14)'}
                  stroke={isDark ? '#FF8A00' : '#0284C7'}
                  strokeWidth="1.5"
                  points={areaPts}
                />
                <polyline
                  fill="none"
                  stroke={isDark ? '#FFD166' : '#38BDF8'}
                  strokeWidth="1.2"
                  points={linePts}
                />
              </svg>
            );
          })()}
          <div className="flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#9E8264]">
            <span>HOST: {mHost(systemMetrics?.hostname) || '—'}</span>
            <button
              type="button"
              onClick={() => onNavigate('ops')}
              className="text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline"
            >
              SERVICES &amp; DOCKER [7]
            </button>
          </div>
        </section>

        {/* PANE 2: FLEET SERVERS, HYPER-V & HARDWARE INFRA */}
        <section className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 space-y-2">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
              ◆ FLEET, INFRA &amp; DRIVERS
            </span>
            <span className="text-[10px] text-[#0284C7] dark:text-[#FF8A00] font-bold">
              {systemInfo?.platform?.toUpperCase() ?? 'HOST'}
            </span>
          </div>
          <div className="space-y-1.5 text-[10px]">
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#9E8264]">MANAGED SERVERS</span>
              <span className="text-[#15803D] dark:text-[#3FB950] font-semibold tabular-nums">
                {onlineServersCount}/{fleetServers.length} ONLINE
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#9E8264]">WI-FI &amp; LAN RADAR</span>
              <span className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold tabular-nums">
                {radarOverview
                  ? `${radarOverview.wifiNetworks.length} APs · ${radarOverview.lanDevices.length} ARP`
                  : 'SCANNING'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#475569] dark:text-[#9E8264]">ANDROID ADB BRIDGE</span>
              <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold tabular-nums">
                {adbOverview
                  ? adbOverview.adbInstalled
                    ? `${adbOverview.devices.length} CONNECTED`
                    : 'NOT INSTALLED'
                  : 'SCANNING'}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('win-updates')}
              className="px-2 py-1 text-[10px] uppercase border border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] hover:bg-[#BAE6FD] dark:border-[#FF8A00] dark:bg-transparent dark:text-[#FF8A00] dark:hover:bg-[#FF8A00]/15 text-center font-semibold"
            >
              DRIVERS &amp; GPU [9]
            </button>
            <button
              type="button"
              onClick={() => onNavigate('network-radar')}
              className="px-2 py-1 text-[10px] uppercase border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] hover:border-[#0284C7] dark:border-[#2C1F12] dark:bg-transparent dark:text-[#F5E7D6] dark:hover:border-[#FF8A00] text-center font-semibold"
            >
              SERVER FLEET [13]
            </button>
          </div>
        </section>

        {/* PANE 3: MULTI-WORKSPACE & RAG VAULTS */}
        <section className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 space-y-2">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
              ◆ ISOLATED WORKSPACES ({workspaces.length})
            </span>
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="text-[10px] text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline"
            >
              MANAGE [2] →
            </button>
          </div>
          <div className="space-y-1 max-h-20 overflow-y-auto console-scroll text-[10px]">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex items-center justify-between py-0.5 px-1.5 bg-[#F8FAFC] dark:bg-[#120E0B] border border-[#E2E8F0] dark:border-[#2C1F12]"
              >
                <span className="text-[#0F172A] dark:text-[#F5E7D6] font-semibold truncate">{ws.name}</span>
                <span
                  className={`text-[9px] uppercase px-1 ${
                    ws.id === activeWorkspaceId
                      ? 'bg-[#0284C7] text-white dark:bg-[#FF8A00] dark:text-black font-bold'
                      : 'text-[#64748B] dark:text-[#9E8264]'
                  }`}
                >
                  {ws.id === activeWorkspaceId ? 'ACTIVE' : 'READY'}
                </span>
              </div>
            ))}
          </div>
          <div className="text-[10px] text-[#64748B] dark:text-[#9E8264] truncate">
            ROOT: <code className="text-[#0F172A] dark:text-[#F5E7D6]">{mPath(systemInfo?.workspaceRoot || 'X:\\MD-Workspace')}</code>
          </div>
        </section>

        {/* PANE 4: ACTIVE AI AGENTS & CREWS */}
        <section className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] p-3 space-y-2">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
              ◆ AGENTS &amp; CREWS ({activeAgentsCount}/{agents.length})
            </span>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="text-[10px] text-[#0284C7] dark:text-[#FF8A00] font-semibold hover:underline"
            >
              AGENT HUB [5] →
            </button>
          </div>
          <div className="space-y-1 max-h-24 overflow-y-auto console-scroll text-[10px]">
            {agents.slice(0, 4).map((ag) => (
              <div
                key={ag.id}
                className="flex items-center justify-between gap-2 py-0.5 hover:bg-[#F1F5F9] dark:hover:bg-[#14100C] px-1"
              >
                <span className="text-[#0F172A] dark:text-[#F5E7D6] truncate">{ag.name}</span>
                <button
                  type="button"
                  onClick={() => onLaunchAgentInWorkbench(ag.id)}
                  className="px-1.5 py-0.5 text-[9px] uppercase border border-[#CBD5E1] text-[#0284C7] hover:border-[#0284C7] hover:bg-[#E0F2FE] dark:border-[#2C1F12] dark:text-[#FF8A00] dark:hover:border-[#FF8A00] dark:hover:bg-transparent font-semibold"
                >
                  DEPLOY
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
