import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { updateApSignalHistory } from './telemetryMath';
import type {
  AdbOverview,
  DockerContainerStat,
  DockerOverview,
  ListeningPortsSnapshot,
  LocalRuntimeOverview,
  NetworkRadarOverview,
  ResourceSnapshot,
  ServicesOverviewSnapshot,
  VmOverview,
  WslOverview,
} from '../types/moneydeck';

const MAX_RING_SAMPLES = 45;

export interface TelemetryStoreState {
  bootstrapped: boolean;
  liveStreamConnected: boolean;
  resourceHistory: ResourceSnapshot[];
  latestResource: ResourceSnapshot | null;
  apSignalHistory: Record<string, number[]>;
  networkRadar: NetworkRadarOverview | null;
  adbOverview: AdbOverview | null;
  servicesOverview: ServicesOverviewSnapshot | null;
  listeningPorts: ListeningPortsSnapshot | null;
  dockerOverview: DockerOverview | null;
  dockerStats: DockerContainerStat[];
  wslOverview: WslOverview | null;
  vmOverview: VmOverview | null;
  localAiRuntime: LocalRuntimeOverview | null;
  refreshResources: (forceFresh?: boolean) => Promise<ResourceSnapshot | null>;
  refreshNetworkRadar: () => Promise<NetworkRadarOverview | null>;
  refreshAdbOverview: () => Promise<AdbOverview | null>;
  refreshOpsServicesAndPorts: () => Promise<void>;
  refreshDocker: () => Promise<void>;
  refreshWsl: () => Promise<WslOverview | null>;
  refreshVms: () => Promise<VmOverview | null>;
  refreshLocalAiRuntime: () => Promise<LocalRuntimeOverview | null>;
}

const TelemetryContext = createContext<TelemetryStoreState | null>(null);

export function TelemetryProvider({
  token,
  children,
}: {
  token: string | null;
  children: React.ReactNode;
}) {
  const [bootstrapped, setBootstrapped] = useState(false);
  const [liveStreamConnected, setLiveStreamConnected] = useState(false);
  const [resourceHistory, setResourceHistory] = useState<ResourceSnapshot[]>([]);
  const [apSignalHistory, setApSignalHistory] = useState<Record<string, number[]>>({});
  const [networkRadar, setNetworkRadar] = useState<NetworkRadarOverview | null>(null);
  const [adbOverview, setAdbOverview] = useState<AdbOverview | null>(null);
  const [servicesOverview, setServicesOverview] = useState<ServicesOverviewSnapshot | null>(null);
  const [listeningPorts, setListeningPorts] = useState<ListeningPortsSnapshot | null>(null);
  const [dockerOverview, setDockerOverview] = useState<DockerOverview | null>(null);
  const [dockerStats, setDockerStats] = useState<DockerContainerStat[]>([]);
  const [wslOverview, setWslOverview] = useState<WslOverview | null>(null);
  const [vmOverview, setVmOverview] = useState<VmOverview | null>(null);
  const [localAiRuntime, setLocalAiRuntime] = useState<LocalRuntimeOverview | null>(null);

  const pushResourceSample = useCallback((sample: ResourceSnapshot) => {
    setResourceHistory((prev) => {
      if (prev.length === 0) {
        const baseMs = Date.parse(sample.timestamp) || Date.now();
        return Array.from({ length: MAX_RING_SAMPLES }, (_, idx) => ({
          ...sample,
          timestamp: new Date(baseMs - (MAX_RING_SAMPLES - 1 - idx) * 1000).toISOString(),
        }));
      }
      const next = [...prev, sample];
      return next.length > MAX_RING_SAMPLES ? next.slice(-MAX_RING_SAMPLES) : next;
    });
  }, []);

  // 1. Instant Bootstrap + Live SSE Stream on Vault Unlock
  useEffect(() => {
    if (!token) {
      setBootstrapped(false);
      setLiveStreamConnected(false);
      return;
    }

    let cancelled = false;
    const abortCtrl = new AbortController();
    let reconnectTimer: number | null = null;

    // Fetch full 45-sample ring buffer & all cached subsystem snapshots in one <5ms request
    api
      .getTelemetryBootstrap(token)
      .then((payload) => {
        if (cancelled) return;
        if (payload.resourceHistory.length > 0) {
          setResourceHistory(payload.resourceHistory.slice(-MAX_RING_SAMPLES));
        } else if (payload.latestResource) {
          pushResourceSample(payload.latestResource);
        }
        if (payload.apSignalHistory && Object.keys(payload.apSignalHistory).length > 0) {
          setApSignalHistory(payload.apSignalHistory);
        }
        if (payload.networkRadar) setNetworkRadar(payload.networkRadar);
        if (payload.adbOverview) setAdbOverview(payload.adbOverview);
        if (payload.servicesOverview) setServicesOverview(payload.servicesOverview);
        if (payload.listeningPorts) setListeningPorts(payload.listeningPorts);
        if (payload.dockerOverview) setDockerOverview(payload.dockerOverview);
        if (payload.dockerStats) setDockerStats(payload.dockerStats);
        if (payload.wslOverview) setWslOverview(payload.wslOverview);
        if (payload.vmOverview) setVmOverview(payload.vmOverview);
        if (payload.localAiRuntime) setLocalAiRuntime(payload.localAiRuntime);
        setBootstrapped(true);
      })
      .catch(() => {
        if (!cancelled) setBootstrapped(true);
      });

    // Open persistent SSE push stream with automatic reconnect
    const connectStream = async () => {
      if (cancelled) return;
      try {
        setLiveStreamConnected(true);
        await api.streamTelemetry(
          token,
          {
            onFastTick: (evt) => {
              if (!cancelled && evt.resource) {
                pushResourceSample(evt.resource);
              }
            },
            onSubsystemUpdate: (evt) => {
              if (cancelled) return;
              if (evt.networkRadar) setNetworkRadar(evt.networkRadar);
              if (evt.apSignalHistory) setApSignalHistory(evt.apSignalHistory);
              if (evt.adbOverview) setAdbOverview(evt.adbOverview);
              if (evt.servicesOverview) setServicesOverview(evt.servicesOverview);
              if (evt.listeningPorts) setListeningPorts(evt.listeningPorts);
              if (evt.dockerOverview) setDockerOverview(evt.dockerOverview);
              if (evt.dockerStats) setDockerStats(evt.dockerStats);
              if (evt.wslOverview) setWslOverview(evt.wslOverview);
              if (evt.vmOverview) setVmOverview(evt.vmOverview);
              if (evt.localAiRuntime) setLocalAiRuntime(evt.localAiRuntime);
            },
          },
          abortCtrl.signal
        );
      } catch {
        if (!cancelled) {
          setLiveStreamConnected(false);
          reconnectTimer = window.setTimeout(() => {
            void connectStream();
          }, 2000);
        }
      }
    };

    void connectStream();

    return () => {
      cancelled = true;
      abortCtrl.abort();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
    };
  }, [token, pushResourceSample]);

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  const refreshResources = useCallback(
    async (forceFresh = true): Promise<ResourceSnapshot | null> => {
      const tok = tokenRef.current;
      if (!tok) return null;
      const snap = await api.getSystemResources(tok, forceFresh);
      pushResourceSample(snap);
      return snap;
    },
    [pushResourceSample]
  );

  const refreshNetworkRadar = useCallback(async (): Promise<NetworkRadarOverview | null> => {
    const tok = tokenRef.current;
    if (!tok) return null;
    const res = await api.getNetworkRadarOverview(tok);
    setNetworkRadar(res);
    if (res.wifiNetworks.length > 0) {
      setApSignalHistory((prev) => updateApSignalHistory(prev, res.wifiNetworks, 30, 24));
    }
    return res;
  }, []);

  const refreshAdbOverview = useCallback(async (): Promise<AdbOverview | null> => {
    const tok = tokenRef.current;
    if (!tok) return null;
    const res = await api.getAdbOverview(tok);
    setAdbOverview(res);
    return res;
  }, []);

  const refreshOpsServicesAndPorts = useCallback(async (): Promise<void> => {
    const tok = tokenRef.current;
    if (!tok) return;
    const [svcRes, portRes] = await Promise.all([
      api.getServices(tok),
      api.getListeningPorts(tok),
    ]);
    setServicesOverview(svcRes);
    setListeningPorts(portRes);
  }, []);

  const refreshDocker = useCallback(async (): Promise<void> => {
    const tok = tokenRef.current;
    if (!tok) return;
    const [dockerRes, statsRes] = await Promise.all([
      api.getDockerOverview(tok),
      api.getDockerStats(tok).catch(() => ({ stats: [] as DockerContainerStat[] })),
    ]);
    setDockerOverview(dockerRes);
    setDockerStats(statsRes.stats);
  }, []);

  const refreshWsl = useCallback(async (): Promise<WslOverview | null> => {
    const tok = tokenRef.current;
    if (!tok) return null;
    const res = await api.getWslOverview(tok);
    setWslOverview(res);
    return res;
  }, []);

  const refreshVms = useCallback(async (): Promise<VmOverview | null> => {
    const tok = tokenRef.current;
    if (!tok) return null;
    const res = await api.getVmOverview(tok);
    setVmOverview(res);
    return res;
  }, []);

  const refreshLocalAiRuntime = useCallback(async (): Promise<LocalRuntimeOverview | null> => {
    const tok = tokenRef.current;
    if (!tok) return null;
    const res = await api.getLocalAiRuntime(tok);
    setLocalAiRuntime(res);
    return res;
  }, []);

  const latestResource =
    resourceHistory.length > 0 ? resourceHistory[resourceHistory.length - 1] : null;

  const value = useMemo<TelemetryStoreState>(
    () => ({
      bootstrapped,
      liveStreamConnected,
      resourceHistory,
      latestResource,
      apSignalHistory,
      networkRadar,
      adbOverview,
      servicesOverview,
      listeningPorts,
      dockerOverview,
      dockerStats,
      wslOverview,
      vmOverview,
      localAiRuntime,
      refreshResources,
      refreshNetworkRadar,
      refreshAdbOverview,
      refreshOpsServicesAndPorts,
      refreshDocker,
      refreshWsl,
      refreshVms,
      refreshLocalAiRuntime,
    }),
    [
      bootstrapped,
      liveStreamConnected,
      resourceHistory,
      latestResource,
      apSignalHistory,
      networkRadar,
      adbOverview,
      servicesOverview,
      listeningPorts,
      dockerOverview,
      dockerStats,
      wslOverview,
      vmOverview,
      localAiRuntime,
      refreshResources,
      refreshNetworkRadar,
      refreshAdbOverview,
      refreshOpsServicesAndPorts,
      refreshDocker,
      refreshWsl,
      refreshVms,
      refreshLocalAiRuntime,
    ]
  );

  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>;
}

export function useTelemetryStore(): TelemetryStoreState {
  const ctx = useContext(TelemetryContext);
  if (!ctx) {
    throw new Error('useTelemetryStore must be used within a TelemetryProvider');
  }
  return ctx;
}
