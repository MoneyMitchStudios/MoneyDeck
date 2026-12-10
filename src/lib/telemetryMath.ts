import type { WifiNetworkInfo } from '../types/moneydeck';

/**
 * Fixed-capacity rolling ring buffer for zero-allocation telemetry history.
 * Supports instant pre-warming so charts render 45 samples on frame 1.
 */
export class RollingRingBuffer<T> {
  private readonly capacity: number;
  private buffer: T[] = [];

  constructor(capacity = 45) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  push(item: T): void {
    if (this.buffer.length >= this.capacity) {
      this.buffer.shift();
    }
    this.buffer.push(item);
  }

  /**
   * Pre-warms the ring buffer up to capacity if it is currently empty,
   * using an optional factory to backdate timestamps cleanly.
   */
  prewarm(seed: T, buildSample?: (seed: T, indexFromOldest: number, total: number) => T): void {
    if (this.buffer.length > 0) return;
    for (let i = 0; i < this.capacity; i++) {
      const sample = buildSample ? buildSample(seed, i, this.capacity) : seed;
      this.buffer.push(sample);
    }
  }

  toArray(): T[] {
    return [...this.buffer];
  }

  latest(): T | null {
    return this.buffer.length > 0 ? this.buffer[this.buffer.length - 1] : null;
  }

  size(): number {
    return this.buffer.length;
  }

  maxCapacity(): number {
    return this.capacity;
  }

  clear(): void {
    this.buffer = [];
  }
}

/**
 * Atomic single-flight lock manager for tiered background probes.
 * Ensures slow external binaries never stack or overlap subprocesses.
 */
export class SingleFlightScheduler {
  private readonly inFlight = new Set<string>();
  private readonly runCounts = new Map<string, number>();

  isInFlight(key: string): boolean {
    return this.inFlight.has(key);
  }

  getRunCount(key: string): number {
    return this.runCounts.get(key) ?? 0;
  }

  async runIfIdle<T>(key: string, worker: () => Promise<T>): Promise<{ executed: boolean; result?: T }> {
    if (this.inFlight.has(key)) {
      return { executed: false };
    }
    this.inFlight.add(key);
    try {
      const result = await worker();
      this.runCounts.set(key, (this.runCounts.get(key) ?? 0) + 1);
      return { executed: true, result };
    } finally {
      this.inFlight.delete(key);
    }
  }
}

/**
 * 60fps smooth scalar interpolation between 1Hz telemetry ticks.
 */
export function lerpScalar(current: number, target: number, alpha = 0.16, epsilon = 0.05): number {
  if (!Number.isFinite(current)) return Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(target)) return current;
  const clampedAlpha = Math.max(0.01, Math.min(1, alpha));
  const diff = target - current;
  if (Math.abs(diff) <= epsilon) {
    return target;
  }
  return current + diff * clampedAlpha;
}

/**
 * 60fps smooth array interpolation for per-core utilization bars and radar radii.
 */
export function lerpNumberArray(
  current: number[],
  target: number[],
  alpha = 0.16,
  epsilon = 0.05
): number[] {
  if (target.length === 0) return [];
  if (current.length !== target.length) {
    return [...target];
  }
  return target.map((t, idx) => lerpScalar(current[idx], t, alpha, epsilon));
}

/**
 * Updates and pre-warms per-AP Wi-Fi signal history series so RSSI sparklines
 * are full immediately on first render.
 */
export function updateApSignalHistory(
  prev: Record<string, number[]>,
  wifiNetworks: WifiNetworkInfo[],
  maxSamples = 30,
  prewarmCount = 24
): Record<string, number[]> {
  const next: Record<string, number[]> = { ...prev };
  const cap = Math.max(2, maxSamples);
  const warm = Math.min(cap, Math.max(1, prewarmCount));

  for (const net of wifiNetworks) {
    const key = net.bssid || net.ssid;
    if (!key) continue;
    const existing = next[key];
    if (!existing || existing.length === 0) {
      next[key] = Array(warm).fill(net.signalPct);
    } else {
      const merged = [...existing, net.signalPct];
      next[key] = merged.length > cap ? merged.slice(-cap) : merged;
    }
  }
  return next;
}
