import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  Download,
  Edit3,
  Network,
  Power,
  Radio,
  RefreshCw,
  Router,
  Server,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Terminal,
  Wifi,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import { useToast } from '../lib/ToastContext';
import { AviationWifiRadar } from './AviationWifiRadar';
import type { KnownLanDevice, LanDeviceInfo, NetworkRadarOverview } from '../types/moneydeck';

interface NetworkRadarViewProps {
  token: string;
  onSendCommandToWorkbench: (command: string, label?: string) => void;
  onOpenAndroidAdb?: (hostPort: string) => void;
  onRefreshAudit: () => void;
}

type RadarTab = 'wifi' | 'lan' | 'sockets';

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

  // AI Network Security Audit state
  const [auditingAi, setAuditingAi] = useState(false);
  const [aiAuditResult, setAiAuditResult] = useState<{
    report: string;
    suggestedCommand: string | null;
    modelUsed: string;
    connectionName: string;
    latencyMs: number;
  } | null>(null);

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
    if (autoScanSec === 0) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadRadar();
    }, autoScanSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoScanSec, loadRadar]);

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

  async function handleRunAiNetworkAudit() {
    setAuditingAi(true);
    setStatusNotice(null);
    try {
      const res = await api.runNetworkAiAudit(token);
      setAiAuditResult(res);
      onRefreshAudit();
    } catch (err) {
      setStatusNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'AI Network Audit failed.',
      });
    } finally {
      setAuditingAi(false);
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
            <span>AI Network Auditor</span>
            <Bot className="w-4 h-4 text-[#58A6FF]" aria-hidden="true" />
          </div>
          <div className="flex items-center gap-2 mt-2">
            <button
              type="button"
              onClick={handleRunAiNetworkAudit}
              disabled={auditingAi}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] text-[#FFF7ED] disabled:opacity-50"
            >
              <Bot className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{auditingAi ? 'Auditing...' : 'AI Audit Wi-Fi & LAN'}</span>
            </button>
            <button
              type="button"
              onClick={loadRadar}
              disabled={loading}
              aria-label="Rescan Wi-Fi and LAN"
              className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-white"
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

      {aiAuditResult && (
        <section className="bg-white dark:bg-[#101418] border border-[#FF8A00]/60 tui-pane p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#B45309] dark:text-[#FF8A00]">
              AI Wi-Fi &amp; LAN Security Report ({aiAuditResult.connectionName} ·{' '}
              {aiAuditResult.modelUsed} · {aiAuditResult.latencyMs} ms)
            </span>
            <div className="flex items-center gap-2">
              {aiAuditResult.suggestedCommand && (
                <button
                  type="button"
                  onClick={() =>
                    onSendCommandToWorkbench(
                      aiAuditResult.suggestedCommand!,
                      'AI Network Audit Command'
                    )
                  }
                  className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                >
                  Run in Workbench
                </button>
              )}
              <button
                type="button"
                onClick={() => setAiAuditResult(null)}
                className="px-2 py-1 text-[11px] text-[#64748B] hover:text-[#111820] dark:hover:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
          <div className="text-[11px] text-[#111820] dark:text-[#E6EDF3] whitespace-pre-wrap leading-relaxed">
            {mText(aiAuditResult.report)}
          </div>
        </section>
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
                label: `Wi-Fi Airwaves & Access Points (${overview?.wifiNetworks.length ?? 0})`,
                icon: Radio,
              },
              {
                id: 'lan',
                label: `LAN Device Discovery & Port Radar (${overview?.lanDevices.length ?? 0})`,
                icon: Network,
              },
              {
                id: 'sockets',
                label: `Active Network Socket Listener (${overview?.activeConnections.length ?? 0})`,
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
    </div>
  );
}
