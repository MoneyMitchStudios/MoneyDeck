import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Pause, Play, Radio, ShieldAlert, Wifi } from 'lucide-react';
import { useIsDarkTheme } from '../lib/useIsDarkTheme';
import { usePrivacy } from '../lib/PrivacyContext';
import { lerpScalar } from '../lib/telemetryMath';
import {
  buildAviationRadarTargets,
  computePhosphorAlpha,
  type AviationWifiTarget,
} from '../lib/radarMath';
import type { WifiNetworkInfo } from '../types/moneydeck';

interface AviationWifiRadarProps {
  wifiNetworks: WifiNetworkInfo[];
  wifiInterface?: string;
  localIp?: string;
  loading?: boolean;
}

type BandFilter = 'ALL' | '2.4 GHz' | '5 GHz' | '6 GHz';

const RANGE_RINGS = [
  { norm: 0.25, label: '-30 dBm' },
  { norm: 0.5, label: '-50 dBm' },
  { norm: 0.75, label: '-70 dBm' },
  { norm: 0.96, label: '-90 dBm' },
];

export function AviationWifiRadar({
  wifiNetworks,
  wifiInterface,
  localIp,
  loading = false,
}: AviationWifiRadarProps) {
  const isDark = useIsDarkTheme();
  const { privateMode, mIp } = usePrivacy();

  const scopeBoxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const headingLabelRef = useRef<HTMLSpanElement | null>(null);
  const staticLayerRef = useRef<HTMLCanvasElement | null>(null);
  const staticKeyRef = useRef<string>('');
  const sweepAngleRef = useRef<number>(-Math.PI / 2);

  const [paused, setPaused] = useState(false);
  const [rpm, setRpm] = useState<12 | 24>(12);
  const [bandFilter, setBandFilter] = useState<BandFilter>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filteredNetworks = useMemo(() => {
    if (bandFilter === 'ALL') return wifiNetworks;
    return wifiNetworks.filter((n) => n.band === bandFilter);
  }, [wifiNetworks, bandFilter]);

  const targets = useMemo(
    () => buildAviationRadarTargets(filteredNetworks, privateMode),
    [filteredNetworks, privateMode]
  );

  // Store dynamic props in a ref so canvas RAF never restarts on rescans or hover
  const stateRef = useRef({
    targets,
    selectedId,
    isDark,
    rpm,
    paused,
    privateMode,
  });
  stateRef.current = { targets, selectedId, isDark, rpm, paused, privateMode };

  const selectedTarget = useMemo<AviationWifiTarget | null>(() => {
    if (targets.length === 0) return null;
    if (selectedId) {
      const found = targets.find((t) => t.id === selectedId);
      if (found) return found;
    }
    return targets.find((t) => t.isConnected) ?? targets[0];
  }, [targets, selectedId]);

  const bandCounts = useMemo(() => {
    let b24 = 0;
    let b5 = 0;
    let b6 = 0;
    for (const n of wifiNetworks) {
      if (n.band === '2.4 GHz') b24++;
      else if (n.band === '5 GHz') b5++;
      else if (n.band === '6 GHz') b6++;
    }
    return { b24, b5, b6, total: wifiNetworks.length };
  }, [wifiNetworks]);

  // Build cached static aviation ATC reticle onto an offscreen canvas
  const ensureStaticLayer = (size: number, dpr: number, dark: boolean) => {
    const key = `${size}x${dpr}-${dark ? 'd' : 'l'}`;
    if (staticLayerRef.current && staticKeyRef.current === key) {
      return staticLayerRef.current;
    }

    const off = document.createElement('canvas');
    off.width = Math.round(size * dpr);
    off.height = Math.round(size * dpr);
    const octx = off.getContext('2d');
    if (!octx) return off;

    octx.save();
    octx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2;
    const bezelR = size * 0.49;
    const outerR = size * 0.405;

    // Circular radar dish background (transparent corners, true round bezel)
    octx.beginPath();
    octx.arc(cx, cy, bezelR, 0, Math.PI * 2);
    const bgGrad = octx.createRadialGradient(cx, cy, 4, cx, cy, bezelR);
    if (dark) {
      bgGrad.addColorStop(0, '#081810');
      bgGrad.addColorStop(0.68, '#040C08');
      bgGrad.addColorStop(1, '#020604');
    } else {
      bgGrad.addColorStop(0, '#FFFFFF');
      bgGrad.addColorStop(0.7, '#F2F7FC');
      bgGrad.addColorStop(1, '#E2EDF7');
    }
    octx.fillStyle = bgGrad;
    octx.fill();

    // Outer machined circular bezel ring
    octx.strokeStyle = dark ? 'rgba(63, 185, 80, 0.42)' : 'rgba(2, 132, 199, 0.42)';
    octx.lineWidth = 1.5;
    octx.stroke();

    // Inner calibrated compass ring
    octx.beginPath();
    octx.arc(cx, cy, outerR, 0, Math.PI * 2);
    octx.strokeStyle = dark ? 'rgba(63, 185, 80, 0.6)' : 'rgba(2, 132, 199, 0.58)';
    octx.lineWidth = 1.25;
    octx.stroke();

    // 12 radial azimuth lines (every 30 deg)
    for (let deg = 0; deg < 360; deg += 30) {
      const rad = ((deg - 90) * Math.PI) / 180;
      const isCardinal = deg % 90 === 0;
      octx.beginPath();
      octx.moveTo(cx + Math.cos(rad) * (outerR * 0.16), cy + Math.sin(rad) * (outerR * 0.16));
      octx.lineTo(cx + Math.cos(rad) * outerR, cy + Math.sin(rad) * outerR);
      octx.strokeStyle = dark
        ? isCardinal
          ? 'rgba(63, 185, 80, 0.28)'
          : 'rgba(63, 185, 80, 0.12)'
        : isCardinal
          ? 'rgba(2, 132, 199, 0.28)'
          : 'rgba(100, 116, 139, 0.15)';
      octx.lineWidth = isCardinal ? 1.0 : 0.7;
      octx.stroke();
    }

    // Compass rose ticks (every 5 deg) + degree labels nestled in the circular bezel track
    octx.font = '600 9px "JetBrains Mono", monospace';
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';

    for (let deg = 0; deg < 360; deg += 5) {
      const rad = ((deg - 90) * Math.PI) / 180;
      const isMajor = deg % 30 === 0;
      const isMid = deg % 10 === 0;
      const tickLen = isMajor ? 7 : isMid ? 4.5 : 2.5;
      octx.beginPath();
      octx.moveTo(cx + Math.cos(rad) * (outerR - tickLen), cy + Math.sin(rad) * (outerR - tickLen));
      octx.lineTo(cx + Math.cos(rad) * outerR, cy + Math.sin(rad) * outerR);
      octx.strokeStyle = dark
        ? isMajor
          ? 'rgba(63, 185, 80, 0.78)'
          : 'rgba(63, 185, 80, 0.34)'
        : isMajor
          ? 'rgba(2, 132, 199, 0.82)'
          : 'rgba(100, 116, 139, 0.36)';
      octx.lineWidth = isMajor ? 1.2 : 0.7;
      octx.stroke();

      if (isMajor) {
        const labelR = (outerR + bezelR) * 0.5;
        const lx = cx + Math.cos(rad) * labelR;
        const ly = cy + Math.sin(rad) * labelR;
        const label =
          deg === 0
            ? 'N'
            : deg === 90
              ? 'E'
              : deg === 180
                ? 'S'
                : deg === 270
                  ? 'W'
                  : String(deg).padStart(3, '0');
        octx.fillStyle =
          deg % 90 === 0
            ? dark
              ? '#FF8A00'
              : '#0369A1'
            : dark
              ? 'rgba(139, 195, 152, 0.82)'
              : 'rgba(71, 85, 105, 0.88)';
        octx.fillText(label, lx, ly);
      }
    }

    // Calibrated dBm range rings
    for (const ring of RANGE_RINGS) {
      const r = outerR * ring.norm;
      octx.beginPath();
      octx.arc(cx, cy, r, 0, Math.PI * 2);
      octx.setLineDash(ring.norm === 0.96 ? [] : [3, 4]);
      octx.strokeStyle = dark ? 'rgba(63, 185, 80, 0.28)' : 'rgba(2, 132, 199, 0.28)';
      octx.lineWidth = 0.9;
      octx.stroke();
      octx.setLineDash([]);

      // Range ring dBm tag along 045° NE diagonal
      const tagRad = (-45 * Math.PI) / 180;
      const tx = cx + Math.cos(tagRad) * r;
      const ty = cy + Math.sin(tagRad) * r;
      octx.fillStyle = dark ? 'rgba(63, 185, 80, 0.72)' : 'rgba(3, 105, 161, 0.78)';
      octx.font = '8px "JetBrains Mono", monospace';
      octx.textAlign = 'left';
      octx.fillText(ring.label, tx + 3, ty - 2);
    }

    // Central Wi-Fi Router with Dual Antennas & RF Signal Arcs
    octx.save();
    octx.translate(cx, cy + 2);
    const accent = dark ? '#FF8A00' : '#0284C7';
    const accentGlow = dark ? 'rgba(255, 138, 0, 0.24)' : 'rgba(2, 132, 199, 0.18)';
    const rfColor = dark ? 'rgba(74, 222, 128, 0.85)' : 'rgba(3, 105, 161, 0.85)';

    // Subtle RF signal arcs radiating above antennas
    octx.strokeStyle = rfColor;
    octx.lineWidth = 1.1;
    octx.beginPath();
    octx.arc(0, -8, 5.5, (-140 * Math.PI) / 180, (-40 * Math.PI) / 180);
    octx.stroke();
    octx.beginPath();
    octx.arc(0, -8, 9.2, (-136 * Math.PI) / 180, (-44 * Math.PI) / 180);
    octx.stroke();

    // Twin angled dipole antennas
    octx.strokeStyle = accent;
    octx.lineWidth = 1.5;
    octx.lineCap = 'round';
    octx.beginPath();
    octx.moveTo(-5.5, -1.5);
    octx.lineTo(-8.5, -10.5);
    octx.moveTo(5.5, -1.5);
    octx.lineTo(8.5, -10.5);
    octx.stroke();

    // Glowing antenna tips
    octx.fillStyle = rfColor;
    octx.beginPath();
    octx.arc(-8.5, -10.5, 1.5, 0, Math.PI * 2);
    octx.arc(8.5, -10.5, 1.5, 0, Math.PI * 2);
    octx.fill();

    // Router chassis body (sleek chamfered bar)
    octx.fillStyle = accentGlow;
    octx.strokeStyle = accent;
    octx.lineWidth = 1.4;
    octx.beginPath();
    octx.roundRect(-10.5, -1.5, 21, 7.5, 2);
    octx.fill();
    octx.stroke();

    // Status LEDs on router front bezel
    octx.fillStyle = dark ? '#4ADE80' : '#0284C7';
    octx.fillRect(-7, 1.5, 2, 1.8);
    octx.fillRect(-3.2, 1.5, 2, 1.8);
    octx.fillStyle = accent;
    octx.fillRect(0.6, 1.5, 2, 1.8);
    // Right vent line
    octx.fillStyle = dark ? 'rgba(255, 138, 0, 0.55)' : 'rgba(2, 132, 199, 0.55)';
    octx.fillRect(4.5, 1.8, 3.8, 1.2);
    octx.restore();

    octx.restore();
    staticLayerRef.current = off;
    staticKeyRef.current = key;
    return off;
  };

  // Locked 60fps Aviation Sweep Animation Loop with Lerp Target Radius & Off-Screen Visibility Pause
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let lastTs = 0;
    let isCanvasVisible = true;
    let size = 320;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    const smoothedRadiusMap = new Map<string, number>();

    const syncSize = () => {
      const box = scopeBoxRef.current;
      const rect = box ? box.getBoundingClientRect() : canvas.getBoundingClientRect();
      const nextSize = Math.max(240, Math.min(344, Math.floor(Math.min(rect.width || 320, rect.height || 320))));
      size = nextSize;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = Math.round(size * dpr);
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
      }
    };

    syncSize();
    const ro = new ResizeObserver(() => {
      syncSize();
    });
    if (scopeBoxRef.current) {
      ro.observe(scopeBoxRef.current);
    }

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) isCanvasVisible = entry.isIntersecting;
      },
      { threshold: 0.05 }
    );
    io.observe(canvas);

    const drawFrame = (now: number, advance: boolean) => {
      const st = stateRef.current;
      if (advance && !st.paused && !document.hidden && isCanvasVisible) {
        const dtSec = lastTs ? Math.min(0.1, (now - lastTs) / 1000) : 0.0167;
        const radPerSec = (st.rpm / 60) * Math.PI * 2;
        sweepAngleRef.current = (sweepAngleRef.current + radPerSec * dtSec) % (Math.PI * 2);
      }

      const staticCanvas = ensureStaticLayer(size, dpr, st.isDark);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(staticCanvas, 0, 0);
      ctx.scale(dpr, dpr);

      const cx = size / 2;
      const cy = size / 2;
      const outerR = size * 0.405;
      const sweep = sweepAngleRef.current;

      // Aviation Phosphor Sweep Cone (layered trailing wedges for smooth CRT persistence)
      const trailSteps = 12;
      const trailArc = 0.72; // ~41 degrees phosphor cone
      for (let i = 0; i < trailSteps; i++) {
        const a0 = sweep - (trailArc * (i + 1)) / trailSteps;
        const a1 = sweep - (trailArc * i) / trailSteps;
        const fade = Math.pow(1 - i / trailSteps, 1.8);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, outerR, a0, a1);
        ctx.closePath();
        ctx.fillStyle = st.isDark
          ? `rgba(63, 185, 80, ${(0.24 * fade).toFixed(3)})`
          : `rgba(14, 165, 233, ${(0.22 * fade).toFixed(3)})`;
        ctx.fill();
      }

      // Leading crisp radar beam ray
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sweep) * outerR, cy + Math.sin(sweep) * outerR);
      ctx.strokeStyle = st.isDark ? '#4ADE80' : '#0284C7';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Plot ONLY real Wi-Fi AP targets with 60fps interpolated radius, phosphor persistence & ATC brackets
      for (const t of st.targets) {
        const prevR = smoothedRadiusMap.get(t.id) ?? t.normalizedRadius;
        const smoothNormR = lerpScalar(prevR, t.normalizedRadius, 0.16, 0.001);
        smoothedRadiusMap.set(t.id, smoothNormR);

        const r = outerR * smoothNormR;
        const tx = cx + Math.cos(t.angleRad) * r;
        const ty = cy + Math.sin(t.angleRad) * r;
        const alpha = st.paused ? 0.92 : computePhosphorAlpha(t.angleRad, sweep);
        const isSelected = st.selectedId === t.id;

        const baseColor = t.securityWarning
          ? st.isDark
            ? `rgba(248, 81, 73, ${alpha})`
            : `rgba(220, 38, 38, ${alpha})`
          : t.isConnected
            ? st.isDark
              ? `rgba(255, 138, 0, ${Math.min(1, alpha + 0.15)})`
              : `rgba(3, 105, 161, ${Math.min(1, alpha + 0.15)})`
            : st.isDark
              ? `rgba(74, 222, 128, ${alpha})`
              : `rgba(2, 132, 199, ${alpha})`;

        // Phosphor halo when freshly swept
        if (alpha > 0.65 || isSelected || t.isConnected) {
          ctx.beginPath();
          ctx.arc(tx, ty, isSelected ? 11 : 7, 0, Math.PI * 2);
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = isSelected ? 1.4 : 0.8;
          ctx.stroke();
        }

        // ATC Symbol: diamond for connected AP, warning triangle for open AP, crisp square blip for standard AP
        ctx.fillStyle = baseColor;
        ctx.strokeStyle = baseColor;
        if (t.securityWarning) {
          ctx.beginPath();
          ctx.moveTo(tx, ty - 5);
          ctx.lineTo(tx + 4.5, ty + 3.5);
          ctx.lineTo(tx - 4.5, ty + 3.5);
          ctx.closePath();
          ctx.fill();
        } else if (t.isConnected) {
          ctx.beginPath();
          ctx.moveTo(tx, ty - 5);
          ctx.lineTo(tx + 5, ty);
          ctx.lineTo(tx, ty + 5);
          ctx.lineTo(tx - 5, ty);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillRect(tx - 2.5, ty - 2.5, 5, 5);
        }

        // ATC Target Data Block (leader line + callsign/CH/dBm)
        const dirX = tx > cx ? 1 : -1;
        const labelX = tx + dirX * 10;
        const labelY = ty - 6;
        ctx.beginPath();
        ctx.moveTo(tx + dirX * 3, ty - 2);
        ctx.lineTo(labelX, labelY);
        ctx.strokeStyle = baseColor;
        ctx.lineWidth = 0.8;
        ctx.stroke();

        ctx.font = 'bold 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = dirX > 0 ? 'left' : 'right';
        ctx.fillStyle = baseColor;
        const shortName = t.callsign.length > 14 ? `${t.callsign.slice(0, 13)}…` : t.callsign;
        ctx.fillText(shortName, labelX + dirX * 2, labelY);
        ctx.font = '8px "JetBrains Mono", monospace';
        ctx.fillStyle = st.isDark
          ? `rgba(226, 232, 240, ${(alpha * 0.85).toFixed(2)})`
          : `rgba(51, 65, 85, ${(alpha * 0.9).toFixed(2)})`;
        ctx.fillText(`CH${t.channel} ${t.rssiDbm}dBm`, labelX + dirX * 2, labelY + 9);
      }

      // Update external heading readout DOM node directly (zero React re-renders)
      const headingDeg = Math.round((((sweep * 180) / Math.PI + 90) % 360 + 360) % 360);
      if (headingLabelRef.current) {
        headingLabelRef.current.textContent = `HDG ${String(headingDeg).padStart(3, '0')}°`;
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      if (!document.hidden && isCanvasVisible) {
        drawFrame(now, !stateRef.current.paused);
        lastTs = now;
      }
      animId = window.requestAnimationFrame(tick);
    };

    drawFrame(performance.now(), false);
    animId = window.requestAnimationFrame(tick);

    const onVisibility = () => {
      if (!document.hidden) {
        lastTs = performance.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.cancelAnimationFrame(animId);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas || targets.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const size = Math.min(rect.width, rect.height);
    const cx = size / 2;
    const cy = size / 2;
    const outerR = size * 0.405;

    let closest: AviationWifiTarget | null = null;
    let closestDist = 28;
    for (const t of targets) {
      const tx = cx + Math.cos(t.angleRad) * (outerR * t.normalizedRadius);
      const ty = cy + Math.sin(t.angleRad) * (outerR * t.normalizedRadius);
      const d = Math.hypot(x - tx, y - ty);
      if (d < closestDist) {
        closestDist = d;
        closest = t;
      }
    }
    if (closest) {
      setSelectedId(closest.id);
    }
  }

  return (
    <section
      aria-label="Wi-Fi Radar"
      className="hud-reticle bg-white dark:bg-[#0B0A09] border border-[#CBD5E1] dark:border-[#2C1F12] tui-pane overflow-hidden"
    >
      {/* Top Wi-Fi Radar Control Header */}
      <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#2C1F12] bg-[#F1F5F9] dark:bg-[#14110D] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Crosshair className="w-4 h-4 text-[#0284C7] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="font-display text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#E6EDF3] truncate">
              WI-FI RADAR // RF SCOPE
            </h2>
            <p className="text-[10px] text-[#475569] dark:text-[#8B98A5] truncate">
              Real-time dBm proximity rings · Interface: {wifiInterface || 'Host WLAN'} · Local IP:{' '}
              {mIp(localIp || '127.0.0.1')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', '2.4 GHz', '5 GHz', '6 GHz'] as BandFilter[]).map((band) => (
            <button
              key={band}
              type="button"
              onClick={() => setBandFilter(band)}
              className={`px-2 py-0.5 text-[10px] font-semibold uppercase tui-pane border transition-colors whitespace-nowrap ${
                bandFilter === band
                  ? 'border-[#0284C7] bg-[#E0F2FE] text-[#0369A1] dark:border-[#3FB950] dark:bg-[#3FB950]/15 dark:text-[#3FB950]'
                  : 'border-[#CBD5E1] text-[#475569] hover:text-[#0F172A] dark:border-[#2C1F12] dark:text-[#8B98A5] dark:hover:text-[#E6EDF3]'
              }`}
            >
              {band}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setRpm((r) => (r === 12 ? 24 : 12))}
            className="px-2 py-0.5 text-[10px] font-semibold uppercase tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] text-[#475569] dark:text-[#8B98A5] hover:border-[#0284C7] dark:hover:border-[#3FB950] tabular-nums whitespace-nowrap"
          >
            {rpm} RPM
          </button>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold uppercase tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#FF8A00] whitespace-nowrap"
          >
            {paused ? (
              <>
                <Play className="w-3 h-3 text-[#0284C7] dark:text-[#3FB950]" aria-hidden="true" />
                <span>Resume</span>
              </>
            ) : (
              <>
                <Pause className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
                <span>Hold</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Split: Left Circular ATC Radar Scope | Right Target Lock & Spectrum Breakdown */}
      <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-6 relative flex flex-col items-center justify-center py-2">
          {/* Open Corner HUD Readouts (No square box around the round radar dish) */}
          <div className="w-full max-w-[390px] flex items-center justify-between text-[10px] font-semibold tracking-wider uppercase px-1 mb-1 tabular-nums">
            <span ref={headingLabelRef} className="text-[#0369A1] dark:text-[#4ADE80]">
              HDG 000°
            </span>
            {privateMode ? (
              <span className="text-[#0284C7] dark:text-[#FF8A00]">PRIVATE MASK ON</span>
            ) : (
              <span className="text-[#64748B] dark:text-[#8B98A5]">ROUTER RF ORIGIN</span>
            )}
          </div>

          <div
            ref={scopeBoxRef}
            className="w-[336px] h-[336px] max-w-full rounded-full overflow-hidden shadow-[0_0_28px_rgba(2,132,199,0.12)] dark:shadow-[0_0_36px_rgba(63,185,80,0.14)] flex items-center justify-center"
          >
            <canvas
              ref={canvasRef}
              data-testid="aviation-wifi-radar-canvas"
              onClick={handleCanvasClick}
              className="w-full h-full block rounded-full cursor-crosshair"
            />
          </div>

          <div className="w-full max-w-[390px] flex items-center justify-between text-[10px] font-semibold tracking-wider uppercase px-1 mt-1.5 tabular-nums">
            <span className="text-[#64748B] dark:text-[#94A3B8]">
              CONTACTS {String(targets.length).padStart(2, '0')}
            </span>
            <span
              className={
                targets.length === 0
                  ? 'text-[#0284C7] dark:text-[#FF8A00]'
                  : 'text-[#0369A1] dark:text-[#4ADE80]'
              }
            >
              {targets.length === 0 ? 'WLAN STANDBY · 0 APs' : `${rpm} RPM · LIVE RF`}
            </span>
          </div>
        </div>

        <div className="lg:col-span-6 space-y-3 text-xs">
          {/* Locked Target Flight Strip */}
          <div className="bg-[#F8FAFC] dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-3 space-y-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider">
              <span className="font-bold text-[#0284C7] dark:text-[#3FB950] flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                <span>TARGET LOCK // RF TRANSPONDER</span>
              </span>
              <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                {loading ? 'SCANNING' : `${targets.length} TRACKED`}
              </span>
            </div>

            {selectedTarget ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                    {selectedTarget.callsign}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase tabular-nums ${
                      selectedTarget.securityWarning
                        ? 'text-[#DC2626] dark:text-[#F85149]'
                        : selectedTarget.isConnected
                          ? 'text-[#0284C7] dark:text-[#FF8A00]'
                          : 'text-[#1E6F3C] dark:text-[#3FB950]'
                    }`}
                  >
                    {selectedTarget.isConnected
                      ? 'LINKED AP'
                      : selectedTarget.securityWarning
                        ? 'UNENCRYPTED'
                        : 'DETECTED'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-[#E2E8F0] dark:border-[#263038] text-[11px] tabular-nums">
                  <div>
                    <span className="block text-[9px] uppercase text-[#64748B] dark:text-[#8B98A5]">
                      BEARING
                    </span>
                    <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                      {String(selectedTarget.azimuthDeg).padStart(3, '0')}°
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9px] uppercase text-[#64748B] dark:text-[#8B98A5]">
                      SIGNAL RSSI
                    </span>
                    <span className="font-bold text-[#0284C7] dark:text-[#3FB950]">
                      {selectedTarget.rssiDbm} dBm ({selectedTarget.signalPct}%)
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9px] uppercase text-[#64748B] dark:text-[#8B98A5]">
                      CHANNEL
                    </span>
                    <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                      CH {selectedTarget.channel} · {selectedTarget.band}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9px] uppercase text-[#64748B] dark:text-[#8B98A5]">
                      BSSID
                    </span>
                    <span className="font-bold text-[#475569] dark:text-[#8B98A5] truncate block">
                      {selectedTarget.bssidDisplay}
                    </span>
                  </div>
                </div>

                {selectedTarget.securityWarning && (
                  <p className="text-[11px] text-[#DC2626] dark:text-[#F85149] flex items-center gap-1.5 pt-1">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{selectedTarget.securityWarning}</span>
                  </p>
                )}
              </div>
            ) : (
              <div className="py-3 text-[11px] text-[#64748B] dark:text-[#8B98A5] space-y-1">
                <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                  No real Wi-Fi access points detected on this host.
                </p>
                <p>
                  Run MoneyDeck on your Windows PC with an active Wi-Fi adapter (`netsh wlan show networks mode=bssid`) to plot live nearby AP contacts on this Wi-Fi radar scope.
                </p>
              </div>
            )}
          </div>

          {/* Real Band Spectrum Breakdown */}
          <div className="bg-[#F8FAFC] dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-3 space-y-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider">
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3] flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
                <span>RF SPECTRUM OCCUPANCY</span>
              </span>
              <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                {bandCounts.total} REAL APs
              </span>
            </div>

            <div className="space-y-1.5 text-[11px] tabular-nums">
              {[
                { label: '2.4 GHz BAND', count: bandCounts.b24 },
                { label: '5 GHz BAND', count: bandCounts.b5 },
                { label: '6 GHz (Wi-Fi 6E)', count: bandCounts.b6 },
              ].map((row) => {
                const pct = bandCounts.total > 0 ? Math.round((row.count / bandCounts.total) * 100) : 0;
                return (
                  <div key={row.label} className="space-y-0.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[#475569] dark:text-[#8B98A5]">{row.label}</span>
                      <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                        {row.count} APs ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 bg-[#E2E8F0] dark:bg-[#1C242B] overflow-hidden">
                      <div
                        className="h-full bg-[#0284C7] dark:bg-[#3FB950] transition-[width] duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Quick Clickable Contact Selector (when real APs exist) */}
          {targets.length > 0 && (
            <div className="bg-[#F8FAFC] dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#8B98A5] mb-1.5">
                DETECTED RF CONTACTS (CLICK TO LOCK)
              </p>
              <div className="max-h-28 overflow-y-auto console-scroll divide-y divide-[#E2E8F0] dark:divide-[#263038]">
                {targets.map((t) => {
                  const active = selectedTarget?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedId(t.id)}
                      className={`w-full py-1 px-1.5 flex items-center justify-between gap-2 text-left text-[11px] tabular-nums transition-colors ${
                        active
                          ? 'bg-[#E0F2FE] text-[#0369A1] dark:bg-[#16281E] dark:text-[#3FB950] font-bold'
                          : 'text-[#0F172A] dark:text-[#E6EDF3] hover:bg-[#F1F5F9] dark:hover:bg-[#161D24]'
                      }`}
                    >
                      <span className="truncate">
                        {t.callsign} · CH{t.channel}
                      </span>
                      <span className="shrink-0">
                        {String(t.azimuthDeg).padStart(3, '0')}° · {t.rssiDbm} dBm
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
