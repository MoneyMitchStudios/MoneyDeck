import type { WifiNetworkInfo } from '../types/moneydeck';
import { maskMac, maskSsid } from './privacyMask';

export interface AviationWifiTarget {
  id: string;
  callsign: string;
  bssidDisplay: string;
  channel: number;
  band: WifiNetworkInfo['band'];
  signalPct: number;
  rssiDbm: number;
  authentication: string;
  encryption: string;
  isConnected: boolean;
  securityWarning?: string;
  /** Compass heading in degrees [0, 360), 0 = North (top) */
  azimuthDeg: number;
  /** Standard canvas angle in radians (0 = East, -PI/2 = North) */
  angleRad: number;
  /** Normalized radial distance from center [0.16..0.94] where stronger signal = closer */
  normalizedRadius: number;
}

/**
 * Converts real Wi-Fi RSSI (dBm) and signal percentage into a calibrated radar radius.
 * -30 dBm (strongest) -> 0.16 (inner ring)
 * -95 dBm (weakest)   -> 0.94 (outer perimeter)
 */
export function rssiToNormalizedRadius(rssiDbm: number, signalPct: number): number {
  const safeRssi = Number.isFinite(rssiDbm)
    ? Math.max(-95, Math.min(-30, rssiDbm))
    : -95 + Math.max(0, Math.min(100, signalPct)) * 0.65;
  const ratio = (-30 - safeRssi) / 65; // 0 at -30 dBm, 1 at -95 dBm
  return Number((0.16 + Math.max(0, Math.min(1, ratio)) * 0.78).toFixed(4));
}

/**
 * Produces a stable, deterministic compass heading [0..359] from real BSSID/SSID/channel
 * so access points maintain consistent bearing across live rescans.
 */
export function deterministicAzimuthDeg(bssid: string, ssid: string, channel: number): number {
  const seed = `${bssid.toLowerCase()}|${ssid}|ch${channel}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  return unsigned % 360;
}

/**
 * Computes ATC CRT phosphor brightness [0.22..1.0] based on angular lag behind the sweep ray.
 */
export function computePhosphorAlpha(targetAngleRad: number, sweepAngleRad: number): number {
  const twoPi = Math.PI * 2;
  let diff = (sweepAngleRad - targetAngleRad) % twoPi;
  if (diff < 0) diff += twoPi;
  // Immediate flare right after sweep passes, exponential decay over ~250 degrees
  const decayArc = Math.PI * 1.4;
  if (diff <= decayArc) {
    const t = 1 - diff / decayArc;
    return Number((0.24 + 0.76 * t * t).toFixed(3));
  }
  return 0.24;
}

/**
 * Builds aviation radar targets strictly from genuine detected Wi-Fi networks (zero mock data).
 */
export function buildAviationRadarTargets(
  wifiNetworks: WifiNetworkInfo[],
  privateMode: boolean
): AviationWifiTarget[] {
  return wifiNetworks.map((net, idx) => {
    const azimuthDeg = deterministicAzimuthDeg(net.bssid || '', net.ssid || '', net.channel || 0);
    // Compass 0 deg is North (-PI/2 in canvas coordinates), increasing clockwise
    const angleRad = ((azimuthDeg - 90) * Math.PI) / 180;
    const normalizedRadius = rssiToNormalizedRadius(net.rssiDbm, net.signalPct);
    return {
      id: `${net.bssid || 'ap'}-${net.ssid}-${idx}`,
      callsign: maskSsid(net.ssid || 'HIDDEN-AP', privateMode, idx),
      bssidDisplay: maskMac(net.bssid, privateMode),
      channel: net.channel,
      band: net.band,
      signalPct: net.signalPct,
      rssiDbm: net.rssiDbm,
      authentication: net.authentication,
      encryption: net.encryption,
      isConnected: net.isConnected,
      securityWarning: net.securityWarning,
      azimuthDeg,
      angleRad,
      normalizedRadius,
    };
  });
}
