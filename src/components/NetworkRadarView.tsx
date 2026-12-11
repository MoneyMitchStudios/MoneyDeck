import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Download,
  Edit3,
  HardDrive,
  KeyRound,
  Network,
  Plus,
  Power,
  Radio,
  RefreshCw,
  Router,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  Wifi,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import { useToast } from '../lib/ToastContext';
import { AviationWifiRadar } from './AviationWifiRadar';
import type {
  KnownLanDevice,
  LanDeviceInfo,
  ManagedServerOs,
  ManagedServerSummary,
  NetworkRadarOverview,
  ServerInstallerBundleInfo,
} from '../types/moneydeck';

interface NetworkRadarViewProps {
  token: string;
  onSendCommandToWorkbench: (command: string, label?: string) => void;
  onOpenAndroidAdb?: (hostPort: string) => void;
  onRefreshAudit: () => void;
}

type RadarTab = 'wifi' | 'lan' | 'sockets' | 'servers';

export function NetworkRadarView({
  token,
  onSendCommandToWorkbench,
  onOpenAndroidAdb,
  onRefreshAudit,
}: NetworkRadarViewProps) {
  const { mIp, mEndpoint, mMac, mSsid, mHost, mText } = usePrivacy();
  const { pushToast } = useToast();
  const {
    networkRadar: storeRadar,
    apSignalHistory: storeApHistory,
    refreshNetworkRadar,
  } = useTelemetryStore();

  const [activeTab, setActiveTab] = useState<RadarTab>('wifi');
  const [overview, setOverview] = useState<NetworkRadarOverview | null>(() => storeRadar);
  const [loading, setLoading] = useState<boolean>(() => !storeRadar);
  const [autoScanSec, setAutoScanSec] = useState<0 | 10 | 30>(0);
  const [apSignalHistory, setApSignalHistory] = useState<Record<string, number[]>>(
    () => storeApHistory
  );
  const [selectedSparkBssid, setSelectedSparkBssid] = useState<string>(() => {
    const first = storeRadar?.wifiNetworks?.[0];
    return first ? first.bssid || first.ssid : '';
  });
  const [probingIp, setProbingIp] = useState<string | null>(null);
  const [probedResults, setProbedResults] = useState<
    Record<string, { latencyMs: number; openPorts: number[] }>
  >({});
  const [pingHistory, setPingHistory] = useState<Record<string, number[]>>({});
  const [pingingIp, setPingingIp] = useState<string | null>(null);
  const [editingMac, setEditingMac] = useState<string | null>(null);
  const [editNickname, setEditNickname] = useState('');
  const [editTrusted, setEditTrusted] = useState(true);
  const [customProbeIp, setCustomProbeIp] = useState('');
  const [statusNotice, setStatusNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Network Server Fleet & Client Agent state
  const [fleetServers, setFleetServers] = useState<ManagedServerSummary[]>([]);
  const [fleetLoading, setFleetLoading] = useState(false);
  const [suggestedControllerUrl, setSuggestedControllerUrl] = useState('');
  const [controllerUrlInput, setControllerUrlInput] = useState('');
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [installerInfo, setInstallerInfo] = useState<ServerInstallerBundleInfo | null>(null);
  const [installerLoading, setInstallerLoading] = useState(false);
  const [showInstallerPanel, setShowInstallerPanel] = useState(false);
  const [installerScriptTab, setInstallerScriptTab] = useState<'windows' | 'linux' | 'agent'>('windows');
  const [addingServer, setAddingServer] = useState(false);
  const [newServerName, setNewServerName] = useState('');
  const [newServerHost, setNewServerHost] = useState('');
  const [newServerOs, setNewServerOs] = useState<ManagedServerOs>('linux');
  const [newServerRole, setNewServerRole] = useState('LAN Server');
  const [remoteCmdInput, setRemoteCmdInput] = useState('');
  const [remoteCmdLabel, setRemoteCmdLabel] = useState('');
  const [queueingTask, setQueueingTask] = useState(false);

  // Sync live SSE updates from global TelemetryStore
  useEffect(() => {
    if (storeRadar) {
      setOverview(storeRadar);
      setLoading(false);
      if (storeRadar.wifiNetworks.length > 0) {
        setSelectedSparkBssid((curr) =>
          curr && storeRadar.wifiNetworks.some((w) => (w.bssid || w.ssid) === curr)
            ? curr
            : storeRadar.wifiNetworks[0].bssid || storeRadar.wifiNetworks[0].ssid
        );
      }
    }
  }, [storeRadar]);

  useEffect(() => {
    if (Object.keys(storeApHistory).length > 0) {
      setApSignalHistory(storeApHistory);
    }
  }, [storeApHistory]);

  const loadFleetServers = useCallback(async () => {
    setFleetLoading(true);
    try {
      const res = await api.getFleetServers(token);
      setFleetServers(res.servers);
      setSuggestedControllerUrl(res.suggestedControllerUrl);
      setControllerUrlInput((curr) => curr || res.suggestedControllerUrl);
      setSelectedServerId((curr) => {
        if (curr && res.servers.some((s) => s.id === curr)) return curr;
        return res.servers[0]?.id ?? null;
      });
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Unable to load managed network servers.',
        'error'
      );
    } finally {
      setFleetLoading(false);
    }
  }, [token, pushToast]);

  const loadRadar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await refreshNetworkRadar();
      if (res) {
        setOverview(res);
      }
    } catch (err) {
      setStatusNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to scan Wi-Fi and LAN devices.',
      });
    } finally {
      setLoading(false);
    }
  }, [refreshNetworkRadar]);

  useEffect(() => {
    if (!storeRadar) {
      void loadRadar();
    }
  }, [storeRadar, loadRadar]);

  useEffect(() => {
    void loadFleetServers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (autoScanSec === 0) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        void loadRadar();
        if (activeTab === 'servers') void loadFleetServers();
      }
    }, autoScanSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoScanSec, activeTab, loadRadar, loadFleetServers]);

  async function handleProbeDevice(ipAddress: string) {
    setProbingIp(ipAddress);
    setStatusNotice(null);
    try {
      const res = await api.probeLanDevice(token, ipAddress);
      setProbedResults((prev) => ({
        ...prev,
        [ipAddress]: { latencyMs: res.latencyMs, openPorts: res.openPorts },
      }));
      setStatusNotice({
        tone: 'ok',
        text: `Probed ${ipAddress} (${res.latencyMs} ms) — Open TCP Ports: ${
          res.openPorts.length > 0 ? res.openPorts.join(', ') : 'none detected'
        }`,
      });
      onRefreshAudit();
    } catch (err) {
      setStatusNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'LAN port probe failed.',
      });
    } finally {
      setProbingIp(null);
    }
  }

  async function handlePingHost(ipAddress: string) {
    setPingingIp(ipAddress);
    try {
      const res = await api.pingLanHost(token, ipAddress);
      setPingHistory((prev) => ({
        ...prev,
        [ipAddress]: [...(prev[ipAddress] ?? []).slice(-11), res.reachable ? res.latencyMs : -1],
      }));
      pushToast(
        res.reachable ? `Ping ${mIp(ipAddress)}: ${res.latencyMs} ms` : `Ping ${mIp(ipAddress)}: timeout`,
        res.reachable ? 'success' : 'warning'
      );
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Ping failed.', 'error');
    } finally {
      setPingingIp(null);
    }
  }

  async function handleSendWol(macAddress: string, label: string) {
    try {
      const res = await api.sendWakeOnLan(token, macAddress);
      setStatusNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message || `Sent Wake-on-LAN packet to ${label}.`, res.ok ? 'success' : 'error');
      onRefreshAudit();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Wake-on-LAN failed.', 'error');
    }
  }

  async function handleSaveKnownDevice(macAddress: string) {
    try {
      const res = await api.saveKnownLanDevice(token, {
        macAddress,
        nickname: editNickname.trim(),
        trusted: editTrusted,
      });
      setOverview((prev) => (prev ? { ...prev, knownDevices: res.knownDevices } : prev));
      setEditingMac(null);
      pushToast('Saved LAN device nickname & trust label.', 'success');
      onRefreshAudit();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to save LAN device.', 'error');
    }
  }

  function handleExportSnapshot(format: 'json' | 'csv') {
    if (!overview) return;
    let content = '';
    let mime = 'application/json;charset=utf-8';
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    if (format === 'json') {
      content = JSON.stringify(overview, null, 2);
    } else {
      mime = 'text/csv;charset=utf-8';
      const lines = ['type,name_or_ip,mac_or_bssid,band_or_vendor,signal_or_ports,security_or_state'];
      for (const w of overview.wifiNetworks) {
        lines.push(`wifi,"${w.ssid.replace(/"/g, '""')}",${w.bssid},${w.band} Ch${w.channel},${w.signalPct}% (${w.rssiDbm}dBm),"${w.authentication}/${w.encryption}"`);
      }
      for (const d of overview.lanDevices) {
        lines.push(`lan,${d.ipAddress},${d.macAddress},"${d.vendor.replace(/"/g, '""')}","${d.openPorts.join(' ')}",${d.state}`);
      }
      content = lines.join('\n');
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `moneydeck-radar-${stamp}.${format}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast(`Exported Wi-Fi & LAN snapshot (${format.toUpperCase()}).`, 'success');
  }

  async function handleOpenInstallerForServer(serverId: string, overrideControllerUrl?: string) {
    setSelectedServerId(serverId);
    setShowInstallerPanel(true);
    setInstallerLoading(true);
    try {
      const targetUrl = (overrideControllerUrl ?? controllerUrlInput) || suggestedControllerUrl || undefined;
      const bundle = await api.getFleetServerInstaller(token, serverId, targetUrl);
      setInstallerInfo(bundle);
      if (!controllerUrlInput && bundle.controllerUrl) {
        setControllerUrlInput(bundle.controllerUrl);
      }
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to load client agent installer bundle.',
        'error'
      );
    } finally {
      setInstallerLoading(false);
    }
  }

  async function handleAddServerSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newServerName.trim() || !newServerHost.trim() || addingServer) return;
    setAddingServer(true);
    try {
      const { summary } = await api.createFleetServer(token, {
        name: newServerName.trim(),
        host: newServerHost.trim(),
        os: newServerOs,
        role: newServerRole.trim() || 'LAN Server',
      });
      setFleetServers((prev) => [summary, ...prev]);
      setNewServerName('');
      setNewServerHost('');
      setSelectedServerId(summary.id);
      setInstallerScriptTab(summary.os === 'windows' ? 'windows' : 'linux');
      pushToast(`Registered ${summary.name} (${summary.host}).`, 'success');
      onRefreshAudit();
      await handleOpenInstallerForServer(summary.id);
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to add managed server.',
        'error'
      );
    } finally {
      setAddingServer(false);
    }
  }

  async function handleEnrollLanDevice(dev: LanDeviceInfo, known?: KnownLanDevice) {
    const inferredOs: ManagedServerOs =
      dev.openPorts.includes(3389) || dev.openPorts.includes(445)
        ? 'windows'
        : dev.openPorts.includes(22)
          ? 'linux'
          : 'unknown';
    const label =
      known?.nickname ||
      (dev.hostname && dev.hostname !== 'unknown' ? dev.hostname : dev.ipAddress);
    setAddingServer(true);
    try {
      const { summary } = await api.createFleetServer(token, {
        name: label,
        host: dev.ipAddress,
        os: inferredOs,
        role: 'LAN Node',
      });
      setFleetServers((prev) => [summary, ...prev]);
      setActiveTab('servers');
      setSelectedServerId(summary.id);
      setInstallerScriptTab(summary.os === 'windows' ? 'windows' : 'linux');
      pushToast(`Enrolled ${summary.name} into Network Servers.`, 'success');
      onRefreshAudit();
      await handleOpenInstallerForServer(summary.id);
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to enroll LAN device.',
        'error'
      );
    } finally {
      setAddingServer(false);
    }
  }

  async function handleRotateToken(serverId: string) {
    try {
      const { summary } = await api.rotateFleetServerToken(token, serverId);
      setFleetServers((prev) => prev.map((s) => (s.id === summary.id ? summary : s)));
      pushToast(`Rotated agent token for ${summary.name}.`, 'success');
      if (showInstallerPanel && selectedServerId === serverId) {
        await handleOpenInstallerForServer(serverId);
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to rotate agent token.', 'error');
    }
  }

  async function handleDeleteServer(srv: ManagedServerSummary) {
    try {
      await api.deleteFleetServer(token, srv.id);
      setFleetServers((prev) => {
        const next = prev.filter((s) => s.id !== srv.id);
        if (selectedServerId === srv.id) {
          setSelectedServerId(next[0]?.id ?? null);
          setShowInstallerPanel(false);
          setInstallerInfo(null);
        }
        return next;
      });
      pushToast(`Removed server ${srv.name}.`, 'info');
      onRefreshAudit();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to remove server.', 'error');
    }
  }

  async function handleDownloadServerZip(srv: ManagedServerSummary) {
    try {
      const blob = await api.downloadFleetServerZip(
        token,
        srv.id,
        controllerUrlInput || suggestedControllerUrl || undefined
      );
      const slug = srv.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || srv.id;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moneydeck-agent-${slug}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast(`Downloaded moneydeck-agent-${slug}.zip`, 'success');
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to download client agent ZIP.',
        'error'
      );
    }
  }

  async function handleQueueTask(serverId: string, command: string, label?: string) {
    if (!command.trim() || queueingTask) return;
    setQueueingTask(true);
    try {
      const res = await api.queueFleetServerTask(token, serverId, {
        command: command.trim(),
        label: label?.trim() || undefined,
      });
      setFleetServers((prev) => prev.map((s) => (s.id === res.summary.id ? res.summary : s)));
      if (!label) {
        setRemoteCmdInput('');
        setRemoteCmdLabel('');
      }
      pushToast(`Queued task "${res.task.label}" for agent check-in.`, 'success');
      onRefreshAudit();
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.message : 'Failed to queue remote server command.',
        'error'
      );
    } finally {
      setQueueingTask(false);
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      pushToast(`Copied ${label} to clipboard.`, 'success');
    } catch {
      pushToast('Clipboard unavailable in this browser context.', 'warning');
    }
  }

  const knownByMac = useMemo(() => {
    const map = new Map<string, KnownLanDevice>();
    for (const k of overview?.knownDevices ?? []) {
      map.set(k.macAddress.toLowerCase(), k);
    }
    return map;
  }, [overview?.knownDevices]);

  const unknownLanCount = useMemo(() => {
    return (overview?.lanDevices ?? []).filter((d) => {
      const mac = d.macAddress.toLowerCase();
      if (!mac || mac === 'ff:ff:ff:ff:ff:ff') return false;
      const known = knownByMac.get(mac);
      return !known || !known.trusted;
    }).length;
  }, [overview?.lanDevices, knownByMac]);

  const channelCongestion = useMemo(() => {
    const counts = new Map<string, { channel: number; band: string; count: number; maxSignal: number }>();
    for (const net of overview?.wifiNetworks ?? []) {
      const key = `${net.band}-${net.channel}`;
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
        existing.maxSignal = Math.max(existing.maxSignal, net.signalPct);
      } else {
        counts.set(key, { channel: net.channel, band: net.band, count: 1, maxSignal: net.signalPct });
      }
    }
    return Array.from(counts.values()).sort((a, b) => a.band.localeCompare(b.band) || a.channel - b.channel);
  }, [overview?.wifiNetworks]);

  const connectedWifi = overview?.wifiNetworks.find((w) => w.isConnected) ?? overview?.wifiNetworks[0];
  const openWifiCount =
    overview?.wifiNetworks.filter((w) => Boolean(w.securityWarning)).length ?? 0;
  const androidLanCount =
    overview?.lanDevices.filter((d) => d.deviceType === 'android' || d.openPorts.includes(5555))
      .length ?? 0;

  return (
    <div className="space-y-4 font-mono">
      {/* Top 4-Card Telemetry Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5">
          <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#8B98A5]">
            <span>Wi-Fi Spectrum &amp; APs</span>
            <Wifi className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
          </div>
          <p className="mt-1.5 text-lg font-bold text-[#111820] dark:text-[#E6EDF3] tabular-nums">
            {overview?.wifiNetworks.length ?? 0} APs · {connectedWifi?.band ?? 'No Wi-Fi'}
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] truncate">
            {connectedWifi
              ? `Active: ${mSsid(connectedWifi.ssid, 0)} (${connectedWifi.signalPct}%)`
              : 'No wireless link detected'}
          </p>
        </div>

        <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5">
          <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#8B98A5]">
            <span>LAN Devices Discovered</span>
            <Router className="w-4 h-4 text-[#0284C7] dark:text-[#58A6FF]" aria-hidden="true" />
          </div>
          <p className="mt-1.5 text-lg font-bold text-[#111820] dark:text-[#E6EDF3] tabular-nums">
            {overview?.lanDevices.length ?? 0} Hosts ({androidLanCount} Android)
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] truncate">
            Subnet: {mIp(overview?.subnetPrefix ?? '—')} ({mIp(overview?.localIp ?? '127.0.0.1')})
          </p>
        </div>

        <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5">
          <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#8B98A5]">
            <span>Active Socket Listener</span>
            <Activity className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
          </div>
          <p className="mt-1.5 text-lg font-bold text-[#111820] dark:text-[#E6EDF3] tabular-nums">
            {overview?.activeConnections.length ?? 0} Sockets
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
            {openWifiCount > 0
              ? `${openWifiCount} Open Wi-Fi warning nearby`
              : `${overview?.activeConnections.filter((c) => c.state === 'LISTEN').length ?? 0} Listening · ${overview?.activeConnections.filter((c) => !c.isLoopback).length ?? 0} Non-loopback`}
          </p>
        </div>

        <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#8B98A5]">
            <span>Managed Server Fleet</span>
            <Server className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
          </div>
          <p className="mt-1 text-base font-bold text-[#111820] dark:text-[#E6EDF3] tabular-nums">
            {fleetServers.filter((s) => s.online).length}/{fleetServers.length} Online
          </p>
          <div className="flex items-center gap-2 mt-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('servers')}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15"
            >
              <Server className="w-3 h-3" aria-hidden="true" />
              <span>Manage Fleet</span>
            </button>
            <button
              type="button"
              onClick={loadRadar}
              disabled={loading}
              aria-label="Rescan Wi-Fi and LAN"
              className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-white"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {overview?.note && (
        <div
          role="status"
          className="px-3.5 py-2 text-xs tui-pane border border-[#D29922]/50 bg-[#FEF3C7]/40 dark:bg-[#1C140A] text-[#78350F] dark:text-[#F5E7D6]"
        >
          {overview.note}
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className={`px-3.5 py-2 text-xs tui-pane border ${
            statusNotice.tone === 'ok'
              ? 'border-[#3FB950]/50 bg-[#ECFDF5] dark:bg-[#0F2417] text-[#1E6F3C] dark:text-[#3FB950]'
              : 'border-[#F85149]/50 bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]'
          }`}
        >
          {mText(statusNotice.text)}
        </div>
      )}

      {/* Sub-Tabs & Auto-Scan / Export Controls */}
      <div className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Wi-Fi and LAN Radar tabs"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              {
                id: 'wifi',
                label: `Wi-Fi Airwaves (${overview?.wifiNetworks.length ?? 0})`,
                icon: Radio,
              },
              {
                id: 'lan',
                label: `LAN Discovery (${overview?.lanDevices.length ?? 0})`,
                icon: Network,
              },
              {
                id: 'sockets',
                label: `Active Sockets (${overview?.activeConnections.length ?? 0})`,
                icon: Activity,
              },
              {
                id: 'servers',
                label: `Network Servers & Agent (${fleetServers.length})`,
                icon: Server,
              },
            ] as Array<{
              id: RadarTab;
              label: string;
              icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                    : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
            role="group"
            aria-label="Auto-scan interval"
          >
            <span className="px-2 py-1 text-[10px] text-[#64748B] dark:text-[#8B98A5] bg-[#F8FAFC] dark:bg-[#0B0F13]">
              Auto-Scan
            </span>
            {([0, 10, 30] as const).map((sec) => {
              const active = autoScanSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setAutoScanSec(sec)}
                  aria-pressed={active}
                  className={`px-2 py-1 text-[10px] font-medium tabular-nums ${
                    active
                      ? 'bg-[#111820] text-white dark:bg-[#1E293B] dark:text-[#3FB950]'
                      : 'text-[#475569] dark:text-[#8B98A5] hover:bg-[#EAECE8] dark:hover:bg-[#161D24]'
                  }`}
                >
                  {sec === 0 ? 'Off' : `${sec}s`}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={!overview}
            onClick={() => handleExportSnapshot('csv')}
            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:border-[#3FB950] disabled:opacity-45"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            disabled={!overview}
            onClick={() => handleExportSnapshot('json')}
            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:border-[#58A6FF] disabled:opacity-45"
          >
            <Download className="w-3 h-3" aria-hidden="true" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* TAB 1: Wi-Fi Airwaves & Access Points */}
      {activeTab === 'wifi' && (
        <div className="space-y-4">
          <AviationWifiRadar
            wifiNetworks={overview?.wifiNetworks ?? []}
            wifiInterface={overview?.wifiInterface}
            localIp={overview?.localIp}
            loading={loading}
          />

          {/* Channel Congestion & AP Signal Sparkline Strip */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <h3 className="font-display font-bold text-[#111820] dark:text-[#E6EDF3]">
                  2.4 GHz &amp; 5 GHz Channel Congestion
                </h3>
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                  {channelCongestion.length} active channels
                </span>
              </div>
              {channelCongestion.length === 0 ? (
                <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Channel occupancy bars will appear automatically when Wi-Fi access points are scanned.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {channelCongestion.map((ch) => {
                    const loadPct = Math.min(100, ch.count * 25);
                    return (
                      <div
                        key={`${ch.band}-${ch.channel}`}
                        className="p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-1 text-[11px] tabular-nums"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                            Ch {ch.channel} ({ch.band})
                          </span>
                          <span className="text-[#0284C7] dark:text-[#FF8A00] font-bold">
                            {ch.count} AP
                          </span>
                        </div>
                        <div className="h-1.5 bg-[#E2E8F0] dark:bg-[#1D262E] overflow-hidden">
                          <div
                            className={`h-full ${
                              ch.count >= 4
                                ? 'bg-[#DC2626] dark:bg-[#F85149]'
                                : ch.count >= 2
                                  ? 'bg-[#D97706] dark:bg-[#D29922]'
                                  : 'bg-[#0284C7] dark:bg-[#3FB950]'
                            }`}
                            style={{ width: `${loadPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="lg:col-span-5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <h3 className="font-display font-bold text-[#111820] dark:text-[#E6EDF3]">
                  AP Signal Trend Sparkline
                </h3>
                {(overview?.wifiNetworks ?? []).length > 0 && (
                  <select
                    aria-label="Select AP for signal history"
                    value={selectedSparkBssid}
                    onChange={(e) => setSelectedSparkBssid(e.target.value)}
                    className="px-2 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] max-w-[160px]"
                  >
                    {(overview?.wifiNetworks ?? []).map((w, idx) => (
                      <option key={w.bssid || w.ssid} value={w.bssid || w.ssid}>
                        {mSsid(w.ssid, idx)} ({w.signalPct}%)
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {(() => {
                const series = apSignalHistory[selectedSparkBssid] ?? [];
                if (series.length === 0) {
                  return (
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Enable Auto-Scan (10s/30s) or rescan to chart AP signal stability over time.
                    </p>
                  );
                }
                const pts = series.length === 1 ? [series[0], series[0]] : series;
                const poly = pts
                  .map((v, i) => {
                    const x = (i / (pts.length - 1)) * 240;
                    const y = 46 - (Math.max(0, Math.min(100, v)) / 100) * 40;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ');
                return (
                  <div className="space-y-1">
                    <svg viewBox="0 0 240 50" className="w-full h-12 bg-[#F8FAFC] dark:bg-[#07090B] border border-[#CBD2D9] dark:border-[#263038] tui-pane">
                      <polyline
                        points={poly}
                        fill="none"
                        stroke="#3FB950"
                        strokeWidth="2"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <div className="flex justify-between text-[10px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                      <span>{series.length} scan sample{series.length === 1 ? '' : 's'}</span>
                      <span>Latest: {series[series.length - 1]}%</span>
                    </div>
                  </div>
                );
              })()}
            </section>
          </div>

          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Wi-Fi Airwaves, BSSID Spectrum &amp; Encryption Monitor ({overview?.wifiInterface})
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Monitors nearby 2.4 GHz / 5 GHz / 6 GHz access points, signal dBm, channel congestion, and open/unencrypted AP risks.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onSendCommandToWorkbench(
                  'netsh wlan show networks mode=bssid',
                  'Scan Wi-Fi BSSIDs'
                )
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] hover:border-[#3FB950]"
            >
              <Terminal className="w-3 h-3" aria-hidden="true" />
              <span>Run netsh wlan in Workbench</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  <th className="py-2.5 px-4">SSID &amp; Status</th>
                  <th className="py-2.5 px-3">BSSID (MAC)</th>
                  <th className="py-2.5 px-3">Signal &amp; RSSI</th>
                  <th className="py-2.5 px-3">Channel &amp; Band</th>
                  <th className="py-2.5 px-4">Security / Encryption</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                {(overview?.wifiNetworks ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                      No nearby Wi-Fi networks detected on host ({overview?.wifiInterface || 'none'}). On Windows, ensure the WLAN AutoConfig service and Wi-Fi adapter are enabled.
                    </td>
                  </tr>
                ) : (
                  (overview?.wifiNetworks ?? []).map((net, idx) => (
                    <tr key={`${net.ssid}-${net.bssid}`} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[#111820] dark:text-[#E6EDF3]">
                            {mSsid(net.ssid, idx)}
                          </span>
                          {net.isConnected && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]">
                              CONNECTED
                            </span>
                          )}
                        </div>
                        {net.securityWarning && (
                          <p className="text-[11px] text-[#B91C1C] dark:text-[#F85149] mt-0.5 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{net.securityWarning}</span>
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569] dark:text-[#8B98A5] tabular-nums">
                        {mMac(net.bssid)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className="w-20 h-2 bg-[#E2E8F0] dark:bg-[#161D24] tui-pane overflow-hidden">
                            <div
                              className={`h-full ${
                                net.signalPct >= 75
                                  ? 'bg-[#3FB950]'
                                  : net.signalPct >= 50
                                    ? 'bg-[#D29922]'
                                    : 'bg-[#F85149]'
                              }`}
                              style={{ width: `${net.signalPct}%` }}
                            />
                          </div>
                          <span className="tabular-nums font-semibold">
                            {net.signalPct}% ({net.rssiDbm} dBm)
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 tabular-nums">
                        <span className="px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]">
                          Ch {net.channel} · {net.band}
                        </span>
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            net.securityWarning
                              ? 'text-[#B91C1C] dark:text-[#F85149]'
                              : 'text-[#1E6F3C] dark:text-[#3FB950]'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          {net.authentication} / {net.encryption}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
        </div>
      )}

      {/* TAB 2: LAN Device Discovery & Port Radar */}
      {activeTab === 'lan' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                LAN Device Discovery, ARP Neighbor Table &amp; Active TCP Port Prober
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Discovers routers, workstations, NAS servers, IoT nodes, and Android phones on {mIp(overview?.subnetPrefix)}.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (customProbeIp.trim()) handleProbeDevice(customProbeIp.trim());
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={customProbeIp}
                onChange={(e) => setCustomProbeIp(e.target.value)}
                placeholder="e.g. 192.168.1.1"
                className="px-2.5 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] w-36 tabular-nums"
              />
              <button
                type="submit"
                disabled={probingIp !== null || !customProbeIp.trim()}
                className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
              >
                {probingIp === customProbeIp ? 'Probing...' : 'Probe IP Ports'}
              </button>
            </form>
          </div>

          {unknownLanCount > 0 && (
            <div
              role="alert"
              className="px-4 py-2 bg-[#FFFBEB] dark:bg-[#241B0B] border-b border-[#D29922] text-xs text-[#92400E] dark:text-[#D29922] flex items-center gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>{unknownLanCount} untrusted / unnamed LAN device{unknownLanCount === 1 ? '' : 's'}</strong> detected on this subnet. Assign a nickname &amp; trust flag below to acknowledge known hardware.
              </span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  <th className="py-2.5 px-4">IP Address, Nickname &amp; Hostname</th>
                  <th className="py-2.5 px-3">MAC Address &amp; OUI Vendor</th>
                  <th className="py-2.5 px-3">Type / Ping</th>
                  <th className="py-2.5 px-3">Open TCP Ports</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                {(overview?.lanDevices ?? []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                      No ARP / LAN neighbor devices discovered on {mIp(overview?.subnetPrefix ?? 'host')}. Active host neighbors will appear here once seen in the OS ARP cache.
                    </td>
                  </tr>
                )}
                {(overview?.lanDevices ?? []).map((dev: LanDeviceInfo) => {
                  const probed = probedResults[dev.ipAddress];
                  const ports = probed ? probed.openPorts : dev.openPorts;
                  const latency = probed ? probed.latencyMs : dev.latencyMs;
                  const isAndroid = dev.deviceType === 'android' || ports.includes(5555);
                  const known = knownByMac.get(dev.macAddress.toLowerCase());
                  const pings = pingHistory[dev.ipAddress] ?? [];
                  const isEditing = editingMac === dev.macAddress;
                  return (
                    <tr key={dev.ipAddress} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-[#111820] dark:text-[#58A6FF] tabular-nums">
                            {mIp(dev.ipAddress)}
                          </span>
                          {known?.nickname && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]">
                              {known.nickname}
                            </span>
                          )}
                          {!known?.trusted && (
                            <span className="px-1.5 py-0.5 text-[10px] tui-pane border border-[#D29922]/50 text-[#B45309] dark:text-[#D29922]">
                              Unknown
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                          {mHost(dev.hostname)} · {latency} ms ({dev.state})
                        </div>
                        {isEditing && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={editNickname}
                              onChange={(e) => setEditNickname(e.target.value)}
                              placeholder="Device nickname..."
                              className="px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] w-36"
                            />
                            <label className="inline-flex items-center gap-1 text-[10px] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editTrusted}
                                onChange={(e) => setEditTrusted(e.target.checked)}
                              />
                              <span>Trusted</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => handleSaveKnownDevice(dev.macAddress)}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                            >
                              <Check className="w-2.5 h-2.5" aria-hidden="true" />
                              <span>Save</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingMac(null)}
                              className="px-1.5 py-0.5 text-[10px] text-[#64748B]"
                            >
                              Cancel
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono text-[#111820] dark:text-[#E6EDF3] tabular-nums">
                          {mMac(dev.macAddress)}
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                          {dev.vendor}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 space-y-1">
                        <span className="inline-block px-2 py-0.5 text-[10px] font-semibold uppercase tui-pane border border-[#CBD2D9] dark:border-[#263038]">
                          {dev.deviceType}
                        </span>
                        {pings.length > 0 && (
                          <div className="text-[10px] text-[#1E6F3C] dark:text-[#3FB950] tabular-nums">
                            Ping: {pings.map((p) => (p >= 0 ? `${p}ms` : 'err')).slice(-3).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        {ports.length === 0 ? (
                          <span className="text-[11px] text-[#64748B]">None / Unprobed</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {ports.map((p) => (
                              <span
                                key={p}
                                className={`px-1.5 py-0.5 text-[10px] font-bold tui-pane border tabular-nums ${
                                  p === 5555
                                    ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]'
                                    : 'border-[#58A6FF]/50 text-[#1D4ED8] dark:text-[#58A6FF]'
                                }`}
                              >
                                :{p}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex flex-wrap justify-end items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMac(dev.macAddress);
                              setEditNickname(known?.nickname ?? '');
                              setEditTrusted(known?.trusted ?? true);
                            }}
                            aria-label={`Edit nickname for ${dev.ipAddress}`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#58A6FF]"
                          >
                            <Edit3 className="w-3 h-3" aria-hidden="true" />
                            <span>Label</span>
                          </button>
                          <button
                            type="button"
                            disabled={pingingIp === dev.ipAddress}
                            onClick={() => handlePingHost(dev.ipAddress)}
                            className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#3FB950]"
                          >
                            <Zap className="w-3 h-3" aria-hidden="true" />
                            <span>{pingingIp === dev.ipAddress ? '...' : 'Ping'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSendWol(dev.macAddress, known?.nickname || dev.ipAddress)}
                            aria-label={`Send Wake-on-LAN to ${dev.macAddress}`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] tui-pane border border-[#D29922]/50 text-[#B45309] dark:text-[#D29922] hover:bg-[#D29922]/10"
                          >
                            <Power className="w-3 h-3" aria-hidden="true" />
                            <span>WoL</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleProbeDevice(dev.ipAddress)}
                            disabled={probingIp === dev.ipAddress}
                            className="px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#3FB950]"
                          >
                            {probingIp === dev.ipAddress ? 'Probing...' : 'Ports'}
                          </button>
                          {isAndroid && onOpenAndroidAdb && (
                            <button
                              type="button"
                              onClick={() => onOpenAndroidAdb(`${dev.ipAddress}:5555`)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] hover:bg-[#3FB950]/10"
                            >
                              <Smartphone className="w-3 h-3" aria-hidden="true" />
                              <span>ADB</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={addingServer}
                            onClick={() => handleEnrollLanDevice(dev, known)}
                            className="inline-flex items-center gap-0.5 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15 disabled:opacity-50"
                          >
                            <Server className="w-3 h-3" aria-hidden="true" />
                            <span>Enroll Server</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onSendCommandToWorkbench(
                                `Test-NetConnection -ComputerName ${dev.ipAddress} -InformationLevel Detailed`,
                                `Ping & Trace ${dev.ipAddress}`
                              )
                            }
                            className="px-1.5 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#58A6FF]"
                          >
                            PS
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: Active Network Socket Listener */}
      {activeTab === 'sockets' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Active Host TCP/UDP Socket Listener &amp; Outbound Traffic Monitor
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Live socket bindings and active outbound sessions with process PID attribution.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onSendCommandToWorkbench(
                  'Get-NetTCPConnection -State Listen,Established | Select-Object LocalAddress,LocalPort,RemoteAddress,RemotePort,State,OwningProcess',
                  'Inspect Active TCP Connections'
                )
              }
              className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#3FB950]"
            >
              Open Get-NetTCPConnection in Workbench
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  <th className="py-2.5 px-4">Protocol &amp; Scope</th>
                  <th className="py-2.5 px-3">Local Endpoint</th>
                  <th className="py-2.5 px-3">Remote Endpoint</th>
                  <th className="py-2.5 px-3">State</th>
                  <th className="py-2.5 px-4">Process (PID)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                {(overview?.activeConnections ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                      No active TCP/UDP host sockets returned.
                    </td>
                  </tr>
                ) : (
                  (overview?.activeConnections ?? []).map((conn) => (
                    <tr key={conn.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                      <td className="py-2.5 px-4">
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold tui-pane border ${
                            conn.isLoopback
                              ? 'border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                              : 'border-[#58A6FF]/50 text-[#1D4ED8] dark:text-[#58A6FF]'
                          }`}
                        >
                          {conn.protocol} · {conn.isLoopback ? 'LOOPBACK' : 'LAN / WAN'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-semibold tabular-nums">
                        {mEndpoint(conn.localAddress, conn.localPort)}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569] dark:text-[#8B98A5] tabular-nums">
                        {mEndpoint(conn.remoteAddress, conn.remotePort)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-[#1E6F3C] dark:text-[#3FB950]">
                        {conn.state}
                      </td>
                      <td className="py-2.5 px-4 tabular-nums">
                        {conn.processName} <span className="text-[#64748B]">(PID {conn.pid})</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: Network Servers & Installable Client Agent */}
      {activeTab === 'servers' && (
        <div className="space-y-4">
          {/* Add Server Form */}
          <form
            onSubmit={handleAddServerSubmit}
            className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Network Server Fleet &amp; Cross-Platform Client Agent Enrollment
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Register Linux, Windows, or macOS servers on your LAN/WAN, deploy the lightweight zero-dependency client agent, monitor live telemetry, and dispatch queued remote commands.
                </p>
              </div>
              <button
                type="button"
                onClick={loadFleetServers}
                disabled={fleetLoading}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#3FB950]"
              >
                <RefreshCw className={`w-3 h-3 ${fleetLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Fleet</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end text-xs">
              <label className="sm:col-span-3 block space-y-1">
                <span className="text-[10px] font-semibold uppercase text-[#475569] dark:text-[#8B98A5]">
                  Server Name
                </span>
                <input
                  type="text"
                  required
                  value={newServerName}
                  onChange={(e) => setNewServerName(e.target.value)}
                  placeholder="prod-db-01"
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
                />
              </label>
              <label className="sm:col-span-3 block space-y-1">
                <span className="text-[10px] font-semibold uppercase text-[#475569] dark:text-[#8B98A5]">
                  Host / IP Address
                </span>
                <input
                  type="text"
                  required
                  value={newServerHost}
                  onChange={(e) => setNewServerHost(e.target.value)}
                  placeholder="192.168.1.40"
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] tabular-nums"
                />
              </label>
              <label className="sm:col-span-2 block space-y-1">
                <span className="text-[10px] font-semibold uppercase text-[#475569] dark:text-[#8B98A5]">
                  Operating System
                </span>
                <select
                  value={newServerOs}
                  onChange={(e) => setNewServerOs(e.target.value as ManagedServerOs)}
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
                >
                  <option value="linux">Linux (systemd)</option>
                  <option value="windows">Windows (Scheduled Task)</option>
                  <option value="macos">macOS (launchd / Node)</option>
                  <option value="unknown">Auto / Generic</option>
                </select>
              </label>
              <label className="sm:col-span-2 block space-y-1">
                <span className="text-[10px] font-semibold uppercase text-[#475569] dark:text-[#8B98A5]">
                  Role / Group
                </span>
                <input
                  type="text"
                  value={newServerRole}
                  onChange={(e) => setNewServerRole(e.target.value)}
                  placeholder="Compute Node"
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
                />
              </label>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={addingServer || !newServerName.trim() || !newServerHost.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{addingServer ? 'Adding...' : 'Add Server'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Fleet Inventory & Selected Server Remote Ops */}
          {(() => {
            const selectedServer =
              fleetServers.find((s) => s.id === selectedServerId) ?? fleetServers[0] ?? null;

            return (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                {/* Left: Managed Servers List */}
                <section className="xl:col-span-6 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between text-xs">
                    <span className="font-display font-bold text-[#111820] dark:text-[#E6EDF3]">
                      Enrolled Fleet Inventory ({fleetServers.length})
                    </span>
                    <span className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                      {fleetServers.filter((s) => s.online).length} Online ·{' '}
                      {fleetServers.filter((s) => !s.online).length} Offline
                    </span>
                  </div>

                  {fleetServers.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B98A5]">
                      No network servers registered yet. Add one above or click <strong>Enroll Server</strong> on any discovered LAN host.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                      {fleetServers.map((srv) => {
                        const isSelected = selectedServer?.id === srv.id;
                        const t = srv.telemetry;
                        return (
                          <div
                            key={srv.id}
                            onClick={() => setSelectedServerId(srv.id)}
                            className={`p-3.5 space-y-2.5 cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-[#F0F9FF] dark:bg-[#141A21]'
                                : 'hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/50'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-bold uppercase tui-pane border ${
                                    srv.online
                                      ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                                      : 'border-[#94A3B8] text-[#475569] dark:text-[#8B98A5]'
                                  }`}
                                >
                                  {srv.online ? 'ONLINE' : 'OFFLINE'}
                                </span>
                                <span className="font-bold text-xs text-[#111820] dark:text-[#E6EDF3] truncate">
                                  {srv.name}
                                </span>
                                <span className="px-1.5 py-0.5 text-[10px] uppercase tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]">
                                  {srv.os}
                                </span>
                              </div>
                              <span className="text-[11px] font-semibold text-[#0284C7] dark:text-[#58A6FF] tabular-nums">
                                {mIp(srv.host)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                              <span>
                                Role: {srv.role} · Token:{' '}
                                <code className="text-[#111820] dark:text-[#E6EDF3]">
                                  {srv.tokenPreview}
                                </code>
                              </span>
                              <span>
                                {srv.lastSeenAt
                                  ? `Last seen: ${new Date(srv.lastSeenAt).toLocaleTimeString()}`
                                  : 'Awaiting first check-in'}
                              </span>
                            </div>

                            {t && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[10px] tabular-nums">
                                <div className="p-1.5 border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] space-y-1">
                                  <div className="flex justify-between">
                                    <span>CPU</span>
                                    <span className="font-bold">{t.cpuPct}%</span>
                                  </div>
                                  <div className="h-1 bg-[#E2E8F0] dark:bg-[#1E293B]">
                                    <div
                                      className="h-full bg-[#0284C7] dark:bg-[#FF8A00]"
                                      style={{ width: `${Math.min(100, Math.max(0, t.cpuPct))}%` }}
                                    />
                                  </div>
                                </div>
                                <div className="p-1.5 border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] space-y-1">
                                  <div className="flex justify-between">
                                    <span>RAM</span>
                                    <span className="font-bold">{t.ramPct}%</span>
                                  </div>
                                  <div className="h-1 bg-[#E2E8F0] dark:bg-[#1E293B]">
                                    <div
                                      className="h-full bg-[#1E6F3C] dark:bg-[#3FB950]"
                                      style={{ width: `${Math.min(100, Math.max(0, t.ramPct))}%` }}
                                    />
                                  </div>
                                </div>
                                <div className="p-1.5 border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] truncate">
                                  <span className="block text-[#64748B]">UPTIME</span>
                                  <span className="font-bold text-[#111820] dark:text-[#E6EDF3]">
                                    {Math.floor(t.uptimeSeconds / 3600)}h{' '}
                                    {Math.floor((t.uptimeSeconds % 3600) / 60)}m
                                  </span>
                                </div>
                                <div className="p-1.5 border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] truncate">
                                  <span className="block text-[#64748B]">AGENT / GPU</span>
                                  <span className="font-bold text-[#111820] dark:text-[#E6EDF3] truncate">
                                    v{t.agentVersion}
                                    {t.gpuName ? ` · ${t.gpuName}` : ''}
                                  </span>
                                </div>
                              </div>
                            )}

                            {t?.disks && t.disks.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 text-[10px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                                {t.disks.slice(0, 3).map((d) => (
                                  <span
                                    key={d.mount}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
                                  >
                                    <HardDrive className="w-2.5 h-2.5" />
                                    {d.mount}: {d.freeGb} GB free ({d.usedPct}%)
                                  </span>
                                ))}
                              </div>
                            )}

                            <div
                              className="flex flex-wrap items-center gap-1.5 pt-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => handleOpenInstallerForServer(srv.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15"
                              >
                                <Download className="w-3 h-3" />
                                <span>Install Client Agent</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRotateToken(srv.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#58A6FF]"
                              >
                                <KeyRound className="w-3 h-3" />
                                <span>Rotate Token</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteServer(srv)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] tui-pane border border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149] hover:bg-[#F85149]/10"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Remove</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Right: Selected Server Remote Task Queue & Installer Bundle */}
                <div className="xl:col-span-6 space-y-4">
                  {/* Remote Command Queue */}
                  <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD2D9] dark:border-[#263038] pb-2">
                      <div>
                        <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                          Remote Command Queue
                          {selectedServer ? ` · ${selectedServer.name}` : ''}
                        </h3>
                        <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                          Commands run through MoneyDeck guardrails and execute on the agent&apos;s next heartbeat.
                        </p>
                      </div>
                      {selectedServer && (
                        <button
                          type="button"
                          onClick={() => handleOpenInstallerForServer(selectedServer.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#3FB950]"
                        >
                          <Terminal className="w-3 h-3" />
                          <span>{showInstallerPanel ? 'Refresh Installer' : 'Installer Bundle'}</span>
                        </button>
                      )}
                    </div>

                    {!selectedServer ? (
                      <p className="text-xs text-[#64748B] dark:text-[#8B98A5]">
                        Select a managed server on the left to queue remote commands or view task execution logs.
                      </p>
                    ) : (
                      <>
                        <div className="flex flex-wrap gap-1.5 text-[10px]">
                          {(
                            [
                              { label: 'Hostname & OS', cmd: 'hostname && uname -a' },
                              {
                                label: 'Disk Usage',
                                cmd:
                                  selectedServer.os === 'windows'
                                    ? 'Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free'
                                    : 'df -hT',
                              },
                              {
                                label: 'Active Services',
                                cmd:
                                  selectedServer.os === 'windows'
                                    ? 'Get-Service | Where-Object {$_.Status -eq "Running"} | Select-Object -First 20 Name,DisplayName'
                                    : 'systemctl list-units --type=service --state=running --no-pager | head -n 25',
                              },
                            ] as const
                          ).map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              disabled={queueingTask}
                              onClick={() =>
                                handleQueueTask(selectedServer.id, preset.cmd, preset.label)
                              }
                              className="px-2 py-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
                            >
                              + {preset.label}
                            </button>
                          ))}
                        </div>

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleQueueTask(
                              selectedServer.id,
                              remoteCmdInput,
                              remoteCmdLabel || undefined
                            );
                          }}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs"
                        >
                          <input
                            type="text"
                            value={remoteCmdLabel}
                            onChange={(e) => setRemoteCmdLabel(e.target.value)}
                            placeholder="Label (optional)"
                            className="sm:col-span-3 px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
                          />
                          <input
                            type="text"
                            value={remoteCmdInput}
                            onChange={(e) => setRemoteCmdInput(e.target.value)}
                            placeholder="Shell / PowerShell command to dispatch..."
                            className="sm:col-span-7 px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
                          />
                          <button
                            type="submit"
                            disabled={queueingTask || !remoteCmdInput.trim()}
                            className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
                          >
                            <Send className="w-3 h-3" />
                            <span>Queue</span>
                          </button>
                        </form>

                        <div className="space-y-2 max-h-64 overflow-y-auto console-scroll">
                          {selectedServer.tasks.length === 0 ? (
                            <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                              No remote commands queued yet for {selectedServer.name}.
                            </p>
                          ) : (
                            selectedServer.tasks.map((task) => (
                              <div
                                key={task.id}
                                className="p-2.5 border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-1 text-[11px]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                                    {task.label} ·{' '}
                                    <code className="text-[10px] text-[#0284C7] dark:text-[#58A6FF]">
                                      {task.command}
                                    </code>
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 text-[10px] font-bold uppercase border ${
                                      task.status === 'completed'
                                        ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]'
                                        : task.status === 'failed'
                                          ? 'border-[#F85149] text-[#B91C1C] dark:text-[#F85149]'
                                          : 'border-[#D29922] text-[#B45309] dark:text-[#D29922]'
                                    }`}
                                  >
                                    {task.status}
                                    {task.exitCode !== null && task.exitCode !== undefined
                                      ? ` (exit ${task.exitCode})`
                                      : ''}
                                  </span>
                                </div>
                                {(task.stdout || task.stderr) && (
                                  <pre className="p-2 bg-white dark:bg-[#050709] border border-[#CBD2D9] dark:border-[#263038] text-[10px] overflow-x-auto max-h-28 console-scroll whitespace-pre-wrap">
                                    {task.stdout || ''}
                                    {task.stderr ? `\n[stderr] ${task.stderr}` : ''}
                                  </pre>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      </>
                    )}
                  </section>

                  {/* Install Client Agent Panel */}
                  {showInstallerPanel && selectedServer && (
                    <section className="bg-white dark:bg-[#101418] border border-[#0284C7] dark:border-[#FF8A00] tui-pane p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="font-display text-xs font-bold text-[#0284C7] dark:text-[#FF8A00]">
                            Install Client Agent · {selectedServer.name}
                          </h3>
                          <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                            Zero-dependency Node ESM agent with systemd / Task Scheduler auto-start.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadServerZip(selectedServer)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download Client ZIP</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-end gap-2">
                        <label className="flex-1 min-w-[200px] block space-y-1">
                          <span className="text-[10px] font-semibold uppercase text-[#475569] dark:text-[#8B98A5]">
                            Controller URL (reachable from remote server)
                          </span>
                          <input
                            type="text"
                            value={controllerUrlInput}
                            onChange={(e) => setControllerUrlInput(e.target.value)}
                            placeholder="http://192.168.1.10:3000"
                            className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={installerLoading}
                          onClick={() =>
                            handleOpenInstallerForServer(selectedServer.id, controllerUrlInput)
                          }
                          className="px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
                        >
                          {installerLoading ? 'Loading...' : 'Reload Scripts'}
                        </button>
                      </div>

                      {installerInfo && (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 gap-2">
                            <div className="p-2 border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-1">
                              <div className="flex items-center justify-between text-[10px] font-bold">
                                <span>WINDOWS POWERSHELL 1-LINER</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText(
                                      installerInfo.windowsOneLiner,
                                      'Windows PowerShell 1-liner'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-[#0284C7] dark:text-[#FF8A00] hover:underline"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </button>
                              </div>
                              <code className="block text-[10px] break-all text-[#111820] dark:text-[#E6EDF3]">
                                {installerInfo.windowsOneLiner}
                              </code>
                            </div>

                            <div className="p-2 border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-1">
                              <div className="flex items-center justify-between text-[10px] font-bold">
                                <span>LINUX / MACOS BASH 1-LINER</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleCopyText(
                                      installerInfo.linuxOneLiner,
                                      'Linux Bash 1-liner'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-[#0284C7] dark:text-[#FF8A00] hover:underline"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </button>
                              </div>
                              <code className="block text-[10px] break-all text-[#111820] dark:text-[#E6EDF3]">
                                {installerInfo.linuxOneLiner}
                              </code>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 border-b border-[#CBD2D9] dark:border-[#263038] pb-1.5 text-[11px]">
                            {(
                              [
                                { id: 'windows', label: 'install-windows.ps1' },
                                { id: 'linux', label: 'install-linux.sh' },
                                { id: 'agent', label: 'moneydeck-agent.mjs' },
                              ] as const
                            ).map((st) => (
                              <button
                                key={st.id}
                                type="button"
                                onClick={() => setInstallerScriptTab(st.id)}
                                className={`px-2 py-1 border text-[10px] ${
                                  installerScriptTab === st.id
                                    ? 'border-[#0284C7] dark:border-[#FF8A00] font-bold text-[#0284C7] dark:text-[#FF8A00]'
                                    : 'border-transparent text-[#64748B] dark:text-[#8B98A5]'
                                }`}
                              >
                                {st.label}
                              </button>
                            ))}
                          </div>

                          <pre className="p-2.5 bg-[#F8FAFC] dark:bg-[#07090B] border border-[#CBD2D9] dark:border-[#263038] text-[10px] max-h-48 overflow-auto console-scroll">
                            {installerScriptTab === 'windows'
                              ? installerInfo.windowsScript
                              : installerScriptTab === 'linux'
                                ? installerInfo.linuxScript
                                : installerInfo.agentSource}
                          </pre>
                        </div>
                      )}
                    </section>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
