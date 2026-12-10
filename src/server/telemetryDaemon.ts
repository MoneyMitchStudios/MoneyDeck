import {
  RollingRingBuffer,
  SingleFlightScheduler,
  updateApSignalHistory,
} from '../lib/telemetryMath.ts';
import type {
  AdbOverview,
  ApiConnectionConfig,
  DockerContainerStat,
  DockerOverview,
  KnownLanDevice,
  ListeningPortsSnapshot,
  LocalRuntimeOverview,
  NetworkRadarOverview,
  ResourceSnapshot,
  ServicesOverviewSnapshot,
  TelemetryBootstrapPayload,
  TelemetryStreamFastTickEvent,
  TelemetryStreamSubsystemEvent,
  VmOverview,
  WslOverview,
} from '../types/moneydeck.ts';
import { getAdbOverview } from './adbManager.ts';
import { inspectLocalAiRuntime } from './localAiManager.ts';
import { getNetworkRadarOverview } from './networkScanner.ts';
import {
  getDockerOverview,
  getDockerStats,
  listListeningPorts,
  listSystemServices,
} from './opsInspector.ts';
import { collectResourceSnapshot } from './resourceCollector.ts';
import { listLocalVms, listWslDistros } from './vmManager.ts';

export const RING_BUFFER_CAPACITY = 45;

export interface TelemetryDaemonContext {
  getWorkspaceRoot: () => string;
  getConnections: () => ApiConnectionConfig[];
  getKnownLanDevices: () => KnownLanDevice[];
}

type SseSubscriber = (
  eventName: 'fast-tick' | 'subsystem-update',
  payload: TelemetryStreamFastTickEvent | TelemetryStreamSubsystemEvent
) => void;

const serverStartedAt = new Date().toISOString();
const resourceRingBuffer = new RollingRingBuffer<ResourceSnapshot>(RING_BUFFER_CAPACITY);
const scheduler = new SingleFlightScheduler();
const subscribers = new Set<SseSubscriber>();

let daemonStarted = false;
let daemonContext: TelemetryDaemonContext | null = null;

let apSignalHistory: Record<string, number[]> = {};
let cachedNetworkRadar: NetworkRadarOverview | null = null;
let cachedAdbOverview: AdbOverview | null = null;
let cachedServicesOverview: ServicesOverviewSnapshot | null = null;
let cachedListeningPorts: ListeningPortsSnapshot | null = null;
let cachedDockerOverview: DockerOverview | null = null;
let cachedDockerStats: DockerContainerStat[] = [];
let cachedWslOverview: WslOverview | null = null;
let cachedVmOverview: VmOverview | null = null;
let cachedLocalAiRuntime: LocalRuntimeOverview | null = null;

function broadcastEvent(
  eventName: 'fast-tick' | 'subsystem-update',
  payload: TelemetryStreamFastTickEvent | TelemetryStreamSubsystemEvent
): void {
  for (const sub of subscribers) {
    try {
      sub(eventName, payload);
    } catch {
      // Ignore individual subscriber write errors
    }
  }
}

async function runFastResourceTick(forceFreshSlow = false): Promise<ResourceSnapshot | null> {
  if (!daemonContext) return resourceRingBuffer.latest();
  const res = await scheduler.runIfIdle('tier0-resources', async () => {
    const snap = await collectResourceSnapshot(daemonContext!.getWorkspaceRoot(), {
      forceFreshSlow,
    });
    if (resourceRingBuffer.size() === 0) {
      const baseMs = Date.parse(snap.timestamp) || Date.now();
      resourceRingBuffer.prewarm(snap, (seed, indexFromOldest, total) => ({
        ...seed,
        timestamp: new Date(baseMs - (total - 1 - indexFromOldest) * 1000).toISOString(),
      }));
    } else {
      resourceRingBuffer.push(snap);
    }
    broadcastEvent('fast-tick', {
      timestamp: snap.timestamp,
      resource: snap,
    });
    return snap;
  });
  return res.result ?? resourceRingBuffer.latest();
}

async function runNetworkRadarTick(): Promise<NetworkRadarOverview | null> {
  if (!daemonContext) return cachedNetworkRadar;
  const res = await scheduler.runIfIdle('tier2-network-radar', async () => {
    const raw = await getNetworkRadarOverview();
    const hydrated: NetworkRadarOverview = {
      ...raw,
      knownDevices: daemonContext!.getKnownLanDevices(),
    };
    cachedNetworkRadar = hydrated;
    apSignalHistory = updateApSignalHistory(apSignalHistory, hydrated.wifiNetworks, 30, 24);
    broadcastEvent('subsystem-update', {
      timestamp: new Date().toISOString(),
      subsystem: 'network-radar',
      networkRadar: hydrated,
      apSignalHistory,
    });
    return hydrated;
  });
  return res.result ?? cachedNetworkRadar;
}

async function runAdbTick(): Promise<AdbOverview | null> {
  const res = await scheduler.runIfIdle('tier3-adb', async () => {
    const overview = await getAdbOverview();
    cachedAdbOverview = overview;
    broadcastEvent('subsystem-update', {
      timestamp: new Date().toISOString(),
      subsystem: 'adb',
      adbOverview: overview,
    });
    return overview;
  });
  return res.result ?? cachedAdbOverview;
}

async function runSystemOpsTick(): Promise<void> {
  await scheduler.runIfIdle('tier3-ops', async () => {
    const [services, ports, docker, statsRes] = await Promise.all([
      listSystemServices().catch(() => null),
      listListeningPorts().catch(() => null),
      getDockerOverview().catch(() => null),
      getDockerStats().catch(() => ({ stats: [] as DockerContainerStat[] })),
    ]);
    if (services) cachedServicesOverview = services;
    if (ports) cachedListeningPorts = ports;
    if (docker) cachedDockerOverview = docker;
    if (statsRes?.stats) cachedDockerStats = statsRes.stats;

    broadcastEvent('subsystem-update', {
      timestamp: new Date().toISOString(),
      subsystem: 'ops',
      servicesOverview: cachedServicesOverview ?? undefined,
      listeningPorts: cachedListeningPorts ?? undefined,
      dockerOverview: cachedDockerOverview ?? undefined,
      dockerStats: cachedDockerStats,
    });
  });
}

async function runVirtualizationTick(): Promise<void> {
  if (!daemonContext) return;
  await scheduler.runIfIdle('tier3-virt', async () => {
    const wsRoot = daemonContext!.getWorkspaceRoot();
    const [wsl, vms] = await Promise.all([
      listWslDistros().catch(() => null),
      listLocalVms(wsRoot).catch(() => null),
    ]);
    if (wsl) cachedWslOverview = wsl;
    if (vms) cachedVmOverview = vms;

    broadcastEvent('subsystem-update', {
      timestamp: new Date().toISOString(),
      subsystem: 'virt',
      wslOverview: cachedWslOverview ?? undefined,
      vmOverview: cachedVmOverview ?? undefined,
    });
  });
}

async function runLocalAiTick(): Promise<LocalRuntimeOverview | null> {
  if (!daemonContext) return cachedLocalAiRuntime;
  const res = await scheduler.runIfIdle('tier3-local-ai', async () => {
    const conns = daemonContext!.getConnections();
    const ollamaConn = conns.find((c) => c.provider === 'ollama');
    const lmConn = conns.find((c) => c.id === 'conn-lmstudio');
    const overview = await inspectLocalAiRuntime(
      ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
      lmConn?.baseUrl || 'http://127.0.0.1:1234'
    );
    cachedLocalAiRuntime = overview;
    broadcastEvent('subsystem-update', {
      timestamp: new Date().toISOString(),
      subsystem: 'local-ai',
      localAiRuntime: overview,
    });
    return overview;
  });
  return res.result ?? cachedLocalAiRuntime;
}

export function startTelemetryDaemon(context: TelemetryDaemonContext): void {
  daemonContext = context;
  if (daemonStarted) return;
  daemonStarted = true;

  // Immediate boot-time warmup across all tiers (runs while user is on Vault Gate)
  void runFastResourceTick(true);
  void runNetworkRadarTick();
  void runAdbTick();
  void runSystemOpsTick();
  void runVirtualizationTick();
  void runLocalAiTick();

  // Tier 0/1: 1,000ms fast CPU/RAM/Net/Process/GPU ring buffer tick
  const fastTimer = setInterval(() => {
    void runFastResourceTick(false);
  }, 1000);
  fastTimer.unref?.();

  // Tier 2: 3,000ms Wi-Fi Spectrum, LAN ARP & Active Socket Radar tick
  const radarTimer = setInterval(() => {
    void runNetworkRadarTick();
  }, 3000);
  radarTimer.unref?.();

  // Tier 3A: 5,000ms Android ADB & System Ops tick
  const opsAdbTimer = setInterval(() => {
    void runAdbTick();
    void runSystemOpsTick();
  }, 5000);
  opsAdbTimer.unref?.();

  // Tier 3B: 6,000ms WSL2/Hyper-V Virtualization & Local AI Runtime tick
  const virtAiTimer = setInterval(() => {
    void runVirtualizationTick();
    void runLocalAiTick();
  }, 6000);
  virtAiTimer.unref?.();
}

export async function getTelemetryBootstrapPayload(): Promise<TelemetryBootstrapPayload> {
  if (resourceRingBuffer.size() === 0) {
    await runFastResourceTick(true);
  }
  const history = resourceRingBuffer.toArray();
  const latestResource = resourceRingBuffer.latest();
  const knownDevices = daemonContext?.getKnownLanDevices() ?? [];

  return {
    serverStartedAt,
    sampledAt: new Date().toISOString(),
    ringBufferSize: history.length,
    resourceHistory: history,
    apSignalHistory,
    latestResource,
    networkRadar: cachedNetworkRadar
      ? { ...cachedNetworkRadar, knownDevices }
      : null,
    adbOverview: cachedAdbOverview,
    servicesOverview: cachedServicesOverview,
    listeningPorts: cachedListeningPorts,
    dockerOverview: cachedDockerOverview,
    dockerStats: cachedDockerStats,
    wslOverview: cachedWslOverview,
    vmOverview: cachedVmOverview,
    localAiRuntime: cachedLocalAiRuntime,
  };
}

export function subscribeTelemetryStream(listener: SseSubscriber): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export async function refreshTelemetryTierNow(
  tier: 'resources' | 'network-radar' | 'adb' | 'ops' | 'virt' | 'local-ai'
): Promise<void> {
  if (tier === 'resources') {
    await runFastResourceTick(true);
  } else if (tier === 'network-radar') {
    await runNetworkRadarTick();
  } else if (tier === 'adb') {
    await runAdbTick();
  } else if (tier === 'ops') {
    await runSystemOpsTick();
  } else if (tier === 'virt') {
    await runVirtualizationTick();
  } else if (tier === 'local-ai') {
    await runLocalAiTick();
  }
}

export async function getCachedOrFreshResourceSnapshot(forceFresh = false): Promise<ResourceSnapshot> {
  const latest = resourceRingBuffer.latest();
  if (latest && !forceFresh) {
    return latest;
  }
  const snap = await runFastResourceTick(true);
  if (snap) return snap;
  return collectResourceSnapshot(daemonContext?.getWorkspaceRoot() || process.cwd(), {
    forceFreshSlow: true,
  });
}

export async function getCachedOrFreshNetworkRadar(forceFresh = false): Promise<NetworkRadarOverview> {
  const knownDevices = daemonContext?.getKnownLanDevices() ?? [];
  if (cachedNetworkRadar && !forceFresh) {
    return { ...cachedNetworkRadar, knownDevices };
  }
  const fresh = await runNetworkRadarTick();
  if (fresh) return { ...fresh, knownDevices };
  const raw = await getNetworkRadarOverview();
  return { ...raw, knownDevices };
}

export async function getCachedOrFreshAdbOverview(forceFresh = false): Promise<AdbOverview> {
  if (cachedAdbOverview && !forceFresh) {
    return cachedAdbOverview;
  }
  const fresh = await runAdbTick();
  if (fresh) return fresh;
  return getAdbOverview();
}

export async function getCachedOrFreshServicesOverview(forceFresh = false): Promise<ServicesOverviewSnapshot> {
  if (cachedServicesOverview && !forceFresh) {
    return cachedServicesOverview;
  }
  await runSystemOpsTick();
  if (cachedServicesOverview) return cachedServicesOverview;
  return listSystemServices();
}

export async function getCachedOrFreshListeningPorts(forceFresh = false): Promise<ListeningPortsSnapshot> {
  if (cachedListeningPorts && !forceFresh) {
    return cachedListeningPorts;
  }
  await runSystemOpsTick();
  if (cachedListeningPorts) return cachedListeningPorts;
  return listListeningPorts();
}

export async function getCachedOrFreshDockerOverview(forceFresh = false): Promise<DockerOverview> {
  if (cachedDockerOverview && !forceFresh) {
    return cachedDockerOverview;
  }
  await runSystemOpsTick();
  if (cachedDockerOverview) return cachedDockerOverview;
  return getDockerOverview();
}

export async function getCachedOrFreshDockerStats(forceFresh = false): Promise<{ stats: DockerContainerStat[]; note?: string }> {
  if (cachedDockerStats.length > 0 && !forceFresh) {
    return { stats: cachedDockerStats };
  }
  await runSystemOpsTick();
  return { stats: cachedDockerStats };
}

export async function getCachedOrFreshWslOverview(forceFresh = false): Promise<WslOverview> {
  if (cachedWslOverview && !forceFresh) {
    return cachedWslOverview;
  }
  await runVirtualizationTick();
  if (cachedWslOverview) return cachedWslOverview;
  return listWslDistros();
}

export async function getCachedOrFreshVmOverview(
  workspaceRoot: string,
  forceFresh = false
): Promise<VmOverview> {
  if (cachedVmOverview && !forceFresh) {
    return cachedVmOverview;
  }
  await runVirtualizationTick();
  if (cachedVmOverview) return cachedVmOverview;
  return listLocalVms(workspaceRoot);
}

export async function getCachedOrFreshLocalAiRuntime(forceFresh = false): Promise<LocalRuntimeOverview> {
  if (cachedLocalAiRuntime && !forceFresh) {
    return cachedLocalAiRuntime;
  }
  const fresh = await runLocalAiTick();
  if (fresh) return fresh;
  const conns = daemonContext?.getConnections() ?? [];
  const ollamaConn = conns.find((c) => c.provider === 'ollama');
  const lmConn = conns.find((c) => c.id === 'conn-lmstudio');
  return inspectLocalAiRuntime(
    ollamaConn?.baseUrl || 'http://127.0.0.1:11434',
    lmConn?.baseUrl || 'http://127.0.0.1:1234'
  );
}
