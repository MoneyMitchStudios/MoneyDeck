import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Box,
  Check,
  GitBranch,
  GitCommit,
  Layers,
  Network,
  Play,
  Radio,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  Sparkles,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import type {
  DockerContainerStat,
  DockerOverview,
  GitStatusSummary,
  ListeningPortEntry,
  ServiceEntry,
} from '../types/moneydeck';

interface SystemOpsViewProps {
  token: string;
  onRefreshAudit: () => void;
}

type OpsTab = 'services' | 'git' | 'docker';

export function SystemOpsView({ token, onRefreshAudit }: SystemOpsViewProps) {
  const { mIp } = usePrivacy();
  const { pushToast } = useToast();
  const telemetry = useTelemetryStore();
  const [activeTab, setActiveTab] = useState<OpsTab>('services');
  const [autoRefreshSec, setAutoRefreshSec] = useState<0 | 5 | 15>(0);

  // Services & Ports state — pre-hydrated from background telemetry store
  const [services, setServices] = useState<ServiceEntry[]>(
    () => telemetry.servicesOverview?.services ?? []
  );
  const [servicesNote, setServicesNote] = useState<string | null>(
    () => telemetry.servicesOverview?.note ?? null
  );
  const [canControlServices, setCanControlServices] = useState<boolean>(
    () => telemetry.servicesOverview?.canControl ?? false
  );
  const [ports, setPorts] = useState<ListeningPortEntry[]>(
    () => telemetry.listeningPorts?.ports ?? []
  );
  const [serviceFilter, setServiceFilter] = useState('');
  const [loadingServices, setLoadingServices] = useState(false);
  const [pendingServiceConfirm, setPendingServiceConfirm] = useState<{
    name: string;
    action: 'start' | 'stop' | 'restart';
  } | null>(null);
  const [pendingKillPort, setPendingKillPort] = useState<{
    pid: number;
    processName: string;
    port: number;
  } | null>(null);

  // Git Workbench state
  const [gitStatus, setGitStatus] = useState<GitStatusSummary | null>(null);
  const [selectedDiffFile, setSelectedDiffFile] = useState<string | null>(null);
  const [diffText, setDiffText] = useState('');
  const [loadingGit, setLoadingGit] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [aiReviewText, setAiReviewText] = useState<string | null>(null);
  const [aiReviewMeta, setAiReviewMeta] = useState<string | null>(null);
  const [loadingAiGit, setLoadingAiGit] = useState(false);

  // Docker state — pre-hydrated from background telemetry store
  const [docker, setDocker] = useState<DockerOverview | null>(() => telemetry.dockerOverview);
  const [dockerStats, setDockerStats] = useState<Record<string, DockerContainerStat>>(() => {
    const map: Record<string, DockerContainerStat> = {};
    for (const s of telemetry.dockerStats) {
      map[s.name] = s;
    }
    return map;
  });
  const [loadingDocker, setLoadingDocker] = useState(false);
  const [selectedLogContainer, setSelectedLogContainer] = useState<string | null>(null);
  const [containerLogs, setContainerLogs] = useState('');
  const [streamingDockerLogs, setStreamingDockerLogs] = useState(false);
  const dockerStreamAbortRef = useRef<AbortController | null>(null);
  const [pendingDockerConfirm, setPendingDockerConfirm] = useState<{
    container: string;
    action: 'start' | 'stop' | 'restart';
  } | null>(null);
  const [runningCompose, setRunningCompose] = useState(false);
  const [confirmComposeDown, setConfirmComposeDown] = useState(false);
  const [composeOutput, setComposeOutput] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Keep synced with live SSE daemon broadcasts
  useEffect(() => {
    if (telemetry.servicesOverview) {
      setServices(telemetry.servicesOverview.services);
      setCanControlServices(telemetry.servicesOverview.canControl);
      setServicesNote(telemetry.servicesOverview.note ?? null);
    }
  }, [telemetry.servicesOverview]);

  useEffect(() => {
    if (telemetry.listeningPorts) {
      setPorts(telemetry.listeningPorts.ports);
    }
  }, [telemetry.listeningPorts]);

  useEffect(() => {
    if (telemetry.dockerOverview) {
      setDocker(telemetry.dockerOverview);
    }
  }, [telemetry.dockerOverview]);

  useEffect(() => {
    if (telemetry.dockerStats.length > 0) {
      const map: Record<string, DockerContainerStat> = {};
      for (const s of telemetry.dockerStats) {
        map[s.name] = s;
      }
      setDockerStats(map);
    }
  }, [telemetry.dockerStats]);

  const loadServicesAndPorts = useCallback(async () => {
    setLoadingServices(true);
    try {
      const [svcRes, portRes] = await Promise.all([
        api.getServices(token),
        api.getListeningPorts(token),
      ]);
      setServices(svcRes.services);
      setCanControlServices(svcRes.canControl);
      setServicesNote(svcRes.note ?? null);
      setPorts(portRes.ports);
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to query services & ports.',
      });
    } finally {
      setLoadingServices(false);
    }
  }, [token]);

  const loadGit = useCallback(async () => {
    setLoadingGit(true);
    try {
      const status = await api.getGitStatus(token);
      setGitStatus(status);
      if (status.isGitRepo) {
        const diffRes = await api.getGitDiff(token, selectedDiffFile ?? undefined, false).catch(() => ({
          diff: '',
        }));
        setDiffText(diffRes.diff);
      }
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to inspect Git repository.',
      });
    } finally {
      setLoadingGit(false);
    }
  }, [token, selectedDiffFile]);

  const loadDocker = useCallback(async () => {
    setLoadingDocker(true);
    try {
      const [data, statsRes] = await Promise.all([
        api.getDockerOverview(token),
        api.getDockerStats(token).catch(() => ({ stats: [] as DockerContainerStat[] })),
      ]);
      setDocker(data);
      const map: Record<string, DockerContainerStat> = {};
      for (const s of statsRes.stats) {
        map[s.name] = s;
      }
      setDockerStats(map);
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to query Docker engine.',
      });
    } finally {
      setLoadingDocker(false);
    }
  }, [token]);

  useEffect(() => {
    if (activeTab === 'services' && !telemetry.servicesOverview) void loadServicesAndPorts();
    else if (activeTab === 'git') void loadGit();
    else if (activeTab === 'docker' && !telemetry.dockerOverview) void loadDocker();
  }, [activeTab, telemetry.servicesOverview, telemetry.dockerOverview, loadServicesAndPorts, loadGit, loadDocker]);

  useEffect(() => {
    if (autoRefreshSec === 0) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (activeTab === 'services') void loadServicesAndPorts();
      else if (activeTab === 'git') void loadGit();
      else if (activeTab === 'docker') void loadDocker();
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSec, activeTab, loadServicesAndPorts, loadGit, loadDocker]);

  useEffect(() => {
    return () => {
      dockerStreamAbortRef.current?.abort();
    };
  }, []);

  async function executeServiceAction(name: string, action: 'start' | 'stop' | 'restart') {
    setPendingServiceConfirm(null);
    setNotice(null);
    try {
      const res = await api.controlService(token, name, action);
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      onRefreshAudit();
      void loadServicesAndPorts();
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Service action failed.',
      });
    }
  }

  async function handleInspectFileDiff(filePath: string, staged: boolean) {
    setSelectedDiffFile(filePath);
    try {
      const res = await api.getGitDiff(token, filePath, staged);
      setDiffText(res.diff || '(No textual diff — file may be untracked or binary)');
    } catch (err) {
      setDiffText(err instanceof ApiError ? err.message : 'Unable to load file diff.');
    }
  }

  async function handleGitAction(
    action: 'stage' | 'unstage' | 'stage-all' | 'commit' | 'checkout' | 'pull' | 'push',
    extra?: { filePath?: string; message?: string; branch?: string }
  ) {
    setNotice(null);
    try {
      const res = await api.runGitAction(token, { action, ...extra });
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.output });
      if (action === 'commit' && res.ok) setCommitMessage('');
      onRefreshAudit();
      void loadGit();
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : `Git ${action} failed.`,
      });
    }
  }

  async function handleGitAi(mode: 'review' | 'commit-message') {
    setLoadingAiGit(true);
    setNotice(null);
    try {
      const res = await api.requestGitAiReview(token, mode, false);
      if (mode === 'commit-message') {
        const firstLine = res.text.trim().split('\n')[0]?.replace(/^["`]+|["`]+$/g, '') || res.text.trim();
        setCommitMessage(firstLine.slice(0, 120));
        setAiReviewText(res.text);
      } else {
        setAiReviewText(res.text);
      }
      setAiReviewMeta(`${res.connectionName} · ${res.modelUsed} · ${res.latencyMs} ms`);
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'AI diff analysis failed.',
      });
    } finally {
      setLoadingAiGit(false);
    }
  }

  async function executeKillPortPid(pid: number, processName: string) {
    setPendingKillPort(null);
    setNotice(null);
    try {
      const res = await api.killHostProcess(token, pid, true);
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message || `Terminated ${processName} (PID ${pid}).`, res.ok ? 'success' : 'error');
      onRefreshAudit();
      void loadServicesAndPorts();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : `Failed to kill PID ${pid}.`;
      setNotice({ tone: 'err', text: msg });
      pushToast(msg, 'error');
    }
  }

  function stopDockerLogStream() {
    dockerStreamAbortRef.current?.abort();
    dockerStreamAbortRef.current = null;
    setStreamingDockerLogs(false);
  }

  async function handleInspectDockerLogs(containerName: string) {
    stopDockerLogStream();
    setSelectedLogContainer(containerName);
    setContainerLogs('Loading container logs...');
    try {
      const res = await api.getDockerLogs(token, containerName, 100);
      setContainerLogs(res.logs);
    } catch (err) {
      setContainerLogs(err instanceof ApiError ? err.message : 'Failed to fetch logs.');
    }
  }

  async function handleStartDockerLogStream(containerName: string) {
    stopDockerLogStream();
    setSelectedLogContainer(containerName);
    setContainerLogs('');
    setStreamingDockerLogs(true);
    const controller = new AbortController();
    dockerStreamAbortRef.current = controller;
    try {
      await api.streamDockerLogs(
        token,
        containerName,
        80,
        (line) => {
          setContainerLogs((prev) => {
            const combined = prev ? `${prev}\n${line}` : line;
            return combined.length > 40000 ? combined.slice(-40000) : combined;
          });
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        const msg = err instanceof ApiError ? err.message : 'Docker log stream disconnected.';
        setContainerLogs((prev) => `${prev}\n[stream ended] ${msg}`);
      }
    } finally {
      if (dockerStreamAbortRef.current === controller) {
        dockerStreamAbortRef.current = null;
      }
      setStreamingDockerLogs(false);
    }
  }

  async function handleRunCompose(action: 'up' | 'down' | 'restart') {
    setConfirmComposeDown(false);
    setRunningCompose(true);
    setNotice(null);
    try {
      const res = await api.runDockerCompose(token, action);
      setComposeOutput(res.output);
      pushToast(`docker compose ${action} ${res.ok ? 'completed' : 'finished with errors'}.`, res.ok ? 'success' : 'warning');
      onRefreshAudit();
      void loadDocker();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : `docker compose ${action} failed.`;
      setNotice({ tone: 'err', text: msg });
      pushToast(msg, 'error');
    } finally {
      setRunningCompose(false);
    }
  }

  async function executeDockerAction(container: string, action: 'start' | 'stop' | 'restart') {
    setPendingDockerConfirm(null);
    setNotice(null);
    try {
      const res = await api.runDockerAction(token, container, action);
      setNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
      onRefreshAudit();
      void loadDocker();
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Docker action failed.',
      });
    }
  }

  const filteredServices = services.filter((s) => {
    const q = serviceFilter.trim().toLowerCase();
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || s.displayName.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-4 font-mono">
      {/* Unified System & Ops Header Tabs */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="System and Operations sub-views" className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'services', label: 'Services & Ports', icon: Server },
              { id: 'git', label: 'Git Workbench', icon: GitBranch },
              { id: 'docker', label: 'Docker Stacks', icon: Box },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab.id);
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
                  active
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
            aria-label="Auto-refresh interval"
          >
            <span className="px-2 py-1 text-[10px] text-[#64748B] dark:text-[#8B98A5] bg-[#F8FAFC] dark:bg-[#0B0F13]">
              Auto
            </span>
            {([0, 5, 15] as const).map((sec) => {
              const active = autoRefreshSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setAutoRefreshSec(sec)}
                  aria-pressed={active}
                  className={`px-2 py-1 text-[10px] font-medium tabular-nums transition-colors ${
                    active
                      ? 'bg-[#111820] text-[#E6EDF3] dark:bg-[#1E293B] dark:text-[#3FB950]'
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
            onClick={() => {
              if (activeTab === 'services') void loadServicesAndPorts();
              else if (activeTab === 'git') void loadGit();
              else void loadDocker();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#EAECE8] dark:hover:bg-[#161D24]"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${
                loadingServices || loadingGit || loadingDocker ? 'animate-spin' : ''
              }`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {notice && (
        <div
          role="status"
          className={`tui-pane border px-4 py-2.5 text-xs ${
            notice.tone === 'ok'
              ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#A7F3D0] dark:border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
              : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#FECACA] dark:border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* TAB 1: WINDOWS SERVICES & LISTENING PORTS */}
      {activeTab === 'services' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <section className="xl:col-span-7 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  System Services &amp; Daemons
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                  {filteredServices.length} visible · {canControlServices ? 'Live Windows Control' : 'Read-Only Preview'}
                </p>
              </div>
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <label htmlFor="svc-filter" className="sr-only">Filter services</label>
                <input
                  id="svc-filter"
                  type="text"
                  value={serviceFilter}
                  onChange={(e) => setServiceFilter(e.target.value)}
                  placeholder="Filter services..."
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] pl-8 pr-2.5 py-1 text-[11px]"
                />
              </div>
            </div>

            {servicesNote && (
              <div className="px-4 py-2 text-[11px] bg-[#F8FAFC] dark:bg-[#0B0F13] border-b border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]">
                {servicesNote}
              </div>
            )}

            {pendingServiceConfirm && (
              <div className="px-4 py-2.5 bg-[#FFFBEB] dark:bg-[#241B0B] border-b border-[#D29922] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#92400E] dark:text-[#D29922]">
                  Confirm <strong>{pendingServiceConfirm.action.toUpperCase()}</strong> on service{' '}
                  <code>{pendingServiceConfirm.name}</code>?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingServiceConfirm(null)}
                    className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      executeServiceAction(pendingServiceConfirm.name, pendingServiceConfirm.action)
                    }
                    className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#D29922] bg-[#D29922] text-[#0A0D0F]"
                  >
                    Approve &amp; Execute
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto max-h-[460px] overflow-y-auto console-scroll">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <th className="py-2 px-3">Service</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Start</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                  {filteredServices.map((svc) => (
                    <tr key={svc.name} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                      <td className="py-2 px-3">
                        <div className="font-semibold text-[#111820] dark:text-[#E6EDF3]">{svc.name}</div>
                        <div className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate max-w-[220px]">
                          {svc.displayName}
                        </div>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={`text-[11px] font-semibold ${
                            svc.status === 'Running'
                              ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                              : svc.status === 'Stopped'
                                ? 'text-[#B91C1C] dark:text-[#F85149]'
                                : 'text-[#64748B] dark:text-[#8B98A5]'
                          }`}
                        >
                          {svc.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-[11px] text-[#64748B] dark:text-[#8B98A5] whitespace-nowrap">
                        {svc.startType}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!canControlServices}
                            onClick={() => setPendingServiceConfirm({ name: svc.name, action: 'start' })}
                            title="Start service"
                            aria-label={`Start ${svc.name}`}
                            className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#1E6F3C] dark:text-[#3FB950] disabled:opacity-35"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={!canControlServices}
                            onClick={() => setPendingServiceConfirm({ name: svc.name, action: 'restart' })}
                            title="Restart service"
                            aria-label={`Restart ${svc.name}`}
                            className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#B45309] dark:text-[#D29922] disabled:opacity-35"
                          >
                            <RotateCw className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={!canControlServices}
                            onClick={() => setPendingServiceConfirm({ name: svc.name, action: 'stop' })}
                            title="Stop service"
                            aria-label={`Stop ${svc.name}`}
                            className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#B91C1C] dark:text-[#F85149] disabled:opacity-35"
                          >
                            <Square className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="xl:col-span-5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Network className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF]" aria-hidden="true" />
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Active Listening TCP Ports
                </h2>
              </div>
              <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                {ports.length} bound
              </span>
            </div>
            {pendingKillPort && (
              <div className="px-4 py-2.5 bg-[#FEF2F2] dark:bg-[#2A1215] border-b border-[#F85149] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#B91C1C] dark:text-[#F85149]">
                  Confirm killing <strong>{pendingKillPort.processName}</strong> (PID{' '}
                  {pendingKillPort.pid}) bound to :{pendingKillPort.port}?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingKillPort(null)}
                    className="px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      executeKillPortPid(pendingKillPort.pid, pendingKillPort.processName)
                    }
                    className="px-2 py-0.5 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                  >
                    Approve Kill PID
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto max-h-[460px] overflow-y-auto console-scroll">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <th className="py-2 px-3">Port</th>
                    <th className="py-2 px-3">Address</th>
                    <th className="py-2 px-3">Process</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                  {ports.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-[#64748B] dark:text-[#8B98A5]">
                        No active TCP listeners reported.
                      </td>
                    </tr>
                  ) : (
                    ports.map((p, i) => (
                      <tr key={`${p.localAddress}:${p.port}-${i}`} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                        <td className="py-2 px-3 font-bold text-[#1E6F3C] dark:text-[#3FB950]">
                          :{p.port}
                        </td>
                        <td className="py-2 px-3 text-[#475569] dark:text-[#8B98A5]">
                          {mIp(p.localAddress)}
                        </td>
                        <td className="py-2 px-3 text-[#111820] dark:text-[#E6EDF3]">
                          {p.processName}
                          {p.pid ? ` (${p.pid})` : ''}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {p.pid ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingKillPort({
                                  pid: p.pid!,
                                  processName: p.processName,
                                  port: p.port,
                                })
                              }
                              aria-label={`Kill PID ${p.pid} on port ${p.port}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#B91C1C] dark:text-[#F85149] hover:border-[#F85149]"
                            >
                              <XCircle className="w-3 h-3" aria-hidden="true" />
                              <span>Kill</span>
                            </button>
                          ) : (
                            <span className="text-[10px] text-[#64748B]">—</span>
                          )}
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

      {/* TAB 2: GIT WORKBENCH */}
      {activeTab === 'git' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          {!gitStatus || !gitStatus.isGitRepo ? (
            <div className="p-6 text-xs text-[#475569] dark:text-[#8B98A5] space-y-2">
              <p className="font-bold text-[#111820] dark:text-[#E6EDF3]">
                Git Workbench Ready
              </p>
              <p>
                {gitStatus?.note ||
                  'Workspace root is not initialized as a Git repository. Open a Git folder inside X:\\MD-Workspace to inspect diffs, switch branches, commit, and run AI Diff Reviews.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
              {/* Top Git Action Bar */}
              <div className="px-4 py-2.5 bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
                    <label htmlFor="git-branch-select" className="sr-only">Switch Git branch</label>
                    <select
                      id="git-branch-select"
                      value={gitStatus.branch}
                      onChange={(e) => handleGitAction('checkout', { branch: e.target.value })}
                      className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] px-2 py-1 text-xs font-semibold text-[#111820] dark:text-[#E6EDF3]"
                    >
                      {gitStatus.branches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                  {gitStatus.upstream && (
                    <span className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                      {gitStatus.upstream} · +{gitStatus.ahead}/-{gitStatus.behind}
                    </span>
                  )}
                  <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                    {gitStatus.files.length} changed file{gitStatus.files.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleGitAction('stage-all')}
                    className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] hover:border-[#3FB950]"
                  >
                    Stage All
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGitAction('pull')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] hover:border-[#58A6FF]"
                  >
                    <ArrowDownToLine className="w-3 h-3" aria-hidden="true" />
                    <span>Pull</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGitAction('push')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] hover:border-[#D29922]"
                  >
                    <ArrowUpFromLine className="w-3 h-3" aria-hidden="true" />
                    <span>Push</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingAiGit}
                    onClick={() => handleGitAi('review')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#FF8A00] text-[#B45309] dark:text-[#FF8A00] bg-white dark:bg-[#140F0A] hover:bg-[#FF8A00]/10 disabled:opacity-45"
                  >
                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                    <span>{loadingAiGit ? 'Analyzing...' : 'AI Diff Review'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-[#CBD2D9] dark:divide-[#263038]">
                {/* Changed Files + Commit Composer */}
                <div className="xl:col-span-5 p-4 space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-[11px] font-bold text-[#475569] dark:text-[#8B98A5] uppercase">
                      Working Tree ({gitStatus.files.length})
                    </h3>
                    {gitStatus.files.length === 0 ? (
                      <p className="text-xs text-[#64748B] dark:text-[#8B98A5]">
                        Working tree clean.
                      </p>
                    ) : (
                      <div className="space-y-1 max-h-56 overflow-y-auto console-scroll">
                        {gitStatus.files.map((f) => (
                          <div
                            key={f.path}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs tui-pane border ${
                              selectedDiffFile === f.path
                                ? 'border-[#1E6F3C] dark:border-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                                : 'border-[#E2E8F0] dark:border-[#1E2730] bg-[#FAFBF9] dark:bg-[#0A0D0F]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleInspectFileDiff(f.path, f.staged)}
                              className="text-left truncate flex-1 text-[#111820] dark:text-[#E6EDF3]"
                            >
                              <span className="inline-block w-6 text-[10px] font-bold text-[#D29922]">
                                {f.untracked ? '??' : `${f.indexStatus}${f.workTreeStatus}`}
                              </span>
                              <span>{f.path}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleGitAction(f.staged ? 'unstage' : 'stage', { filePath: f.path })
                              }
                              className="px-2 py-0.5 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#C9D1D9] shrink-0"
                            >
                              {f.staged ? 'Unstage' : 'Stage'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Commit Form */}
                  <div className="space-y-2 pt-2 border-t border-[#CBD2D9] dark:border-[#263038]">
                    <div className="flex items-center justify-between">
                      <label htmlFor="git-commit-msg" className="text-[11px] font-bold text-[#111820] dark:text-[#E6EDF3]">
                        Commit Message
                      </label>
                      <button
                        type="button"
                        disabled={loadingAiGit}
                        onClick={() => handleGitAi('commit-message')}
                        className="inline-flex items-center gap-1 text-[11px] text-[#1D4ED8] dark:text-[#58A6FF] hover:underline disabled:opacity-45"
                      >
                        <Sparkles className="w-3 h-3" aria-hidden="true" />
                        <span>AI Suggest</span>
                      </button>
                    </div>
                    <input
                      id="git-commit-msg"
                      type="text"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      placeholder="feat: describe your staged changes"
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!commitMessage.trim()}
                      onClick={() => handleGitAction('commit', { message: commitMessage })}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                    >
                      <GitCommit className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Commit Staged Changes</span>
                    </button>
                  </div>

                  {/* Recent Commits */}
                  {gitStatus.recentCommits.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-[#CBD2D9] dark:border-[#263038]">
                      <h3 className="text-[11px] font-bold text-[#475569] dark:text-[#8B98A5] uppercase">
                        Recent Commits
                      </h3>
                      <div className="space-y-1 max-h-40 overflow-y-auto console-scroll">
                        {gitStatus.recentCommits.map((c) => (
                          <div key={c.hash} className="text-[11px] flex items-baseline gap-2">
                            <span className="text-[#1D4ED8] dark:text-[#58A6FF] font-semibold shrink-0">
                              {c.hash}
                            </span>
                            <span className="text-[#111820] dark:text-[#E6EDF3] truncate flex-1">
                              {c.subject}
                            </span>
                            <span className="text-[10px] text-[#64748B] shrink-0">{c.date}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Diff Viewer & AI Review Pane */}
                <div className="xl:col-span-7 p-4 space-y-3">
                  {aiReviewText && (
                    <div className="tui-pane border border-[#FF8A00]/60 bg-[#FFFBEB] dark:bg-[#140F0A] p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-[#B45309] dark:text-[#FF8A00]">
                          AI Diff Analysis ({aiReviewMeta})
                        </span>
                        <button
                          type="button"
                          onClick={() => setAiReviewText(null)}
                          className="text-[#64748B] hover:text-[#111820] dark:hover:text-white"
                        >
                          Dismiss
                        </button>
                      </div>
                      <pre className="text-xs text-[#111820] dark:text-[#E6EDF3] whitespace-pre-wrap leading-relaxed">
                        {aiReviewText}
                      </pre>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <span>Diff Inspector: {selectedDiffFile || 'All Unstaged Changes'}</span>
                    {selectedDiffFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDiffFile(null);
                          void loadGit();
                        }}
                        className="text-[#1D4ED8] dark:text-[#58A6FF] hover:underline"
                      >
                        Show Full Diff
                      </button>
                    )}
                  </div>
                  <div
                    className="tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-[11px] p-3 max-h-[420px] overflow-auto console-scroll leading-relaxed font-mono"
                    aria-label="Syntax-highlighted Git diff output"
                  >
                    {!diffText ? (
                      <span className="text-[#8B98A5]">No active diff lines to display.</span>
                    ) : (
                      diffText.split('\n').map((line, idx) => {
                        const cls = line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')
                          ? 'text-[#FF8A00] font-semibold'
                          : line.startsWith('@@')
                            ? 'text-[#58A6FF] bg-[#58A6FF]/10'
                            : line.startsWith('+')
                              ? 'text-[#3FB950] bg-[#3FB950]/10'
                              : line.startsWith('-')
                                ? 'text-[#F85149] bg-[#F85149]/10'
                                : 'text-[#C9D1D9]';
                        return (
                          <div key={idx} className={`whitespace-pre px-1 ${cls}`}>
                            {line || ' '}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: DOCKER & LOCAL STACKS */}
      {activeTab === 'docker' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Docker Containers &amp; Local Stack Control
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                {docker?.available
                  ? `Docker Engine v${docker.version} · ${docker.diskUsageSummary || `${docker.containers.length} containers`}`
                  : 'Waiting for local Docker Desktop daemon'}
              </p>
            </div>
          </div>

          {!docker?.available ? (
            <div className="p-6 text-xs text-[#475569] dark:text-[#8B98A5] space-y-2">
              <p className="font-bold text-[#111820] dark:text-[#E6EDF3]">
                Docker Engine Readiness
              </p>
              <p className="leading-relaxed">
                {docker?.note ||
                  'Docker Engine is not reachable in this preview environment. When running MoneyDeck on your local Windows PC with Docker Desktop active, live container start/stop/restart, image inventory, and tail logs activate automatically.'}
              </p>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {pendingDockerConfirm && (
                <div className="px-3.5 py-2.5 bg-[#FFFBEB] dark:bg-[#241B0B] border border-[#D29922] tui-pane flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#92400E] dark:text-[#D29922]">
                    Confirm <strong>docker {pendingDockerConfirm.action}</strong> on{' '}
                    <code>{pendingDockerConfirm.container}</code>?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingDockerConfirm(null)}
                      className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        executeDockerAction(
                          pendingDockerConfirm.container,
                          pendingDockerConfirm.action
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#D29922] bg-[#D29922] text-[#0A0D0F]"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>Approve</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Docker Compose Workspace Stack Bar */}
              <div className="px-3.5 py-2.5 bg-[#F8FAFC] dark:bg-[#0D1115] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF]" aria-hidden="true" />
                  <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                    Workspace Docker Compose Stack
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={runningCompose}
                    onClick={() => handleRunCompose('up')}
                    className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] disabled:opacity-45"
                  >
                    Compose Up -d
                  </button>
                  <button
                    type="button"
                    disabled={runningCompose}
                    onClick={() => handleRunCompose('restart')}
                    className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#B45309] dark:text-[#D29922] disabled:opacity-45"
                  >
                    Compose Restart
                  </button>
                  {confirmComposeDown ? (
                    <button
                      type="button"
                      disabled={runningCompose}
                      onClick={() => handleRunCompose('down')}
                      className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                    >
                      Confirm Compose Down
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={runningCompose}
                      onClick={() => setConfirmComposeDown(true)}
                      className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#B91C1C] dark:text-[#F85149] disabled:opacity-45"
                    >
                      Compose Down
                    </button>
                  )}
                </div>
              </div>

              {composeOutput && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <span>Compose Output</span>
                    <button
                      type="button"
                      onClick={() => setComposeOutput(null)}
                      className="text-[#64748B] hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                    >
                      Dismiss
                    </button>
                  </div>
                  <pre className="tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-[11px] p-2.5 max-h-40 overflow-auto console-scroll whitespace-pre-wrap">
                    {composeOutput}
                  </pre>
                </div>
              )}

              <div className="overflow-x-auto border border-[#CBD2D9] dark:border-[#263038] tui-pane">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                      <th className="py-2 px-3">Container</th>
                      <th className="py-2 px-3">Image</th>
                      <th className="py-2 px-3">State</th>
                      <th className="py-2 px-3">CPU / Mem</th>
                      <th className="py-2 px-3">Ports</th>
                      <th className="py-2 px-3 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                    {docker.containers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-[#64748B]">
                          No Docker containers found on host.
                        </td>
                      </tr>
                    ) : (
                      docker.containers.map((c) => {
                        const stat = dockerStats[c.name] || dockerStats[c.id];
                        return (
                          <tr key={c.id}>
                            <td className="py-2 px-3 font-semibold text-[#111820] dark:text-[#E6EDF3]">
                              {c.name}
                              <div className="text-[10px] text-[#64748B]">{c.id}</div>
                            </td>
                            <td className="py-2 px-3 text-[#475569] dark:text-[#8B98A5]">{c.image}</td>
                            <td className="py-2 px-3">
                              <span
                                className={`font-semibold ${
                                  c.state === 'running'
                                    ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                                    : 'text-[#64748B] dark:text-[#8B98A5]'
                                }`}
                              >
                                {c.status || c.state}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-[11px] tabular-nums text-[#475569] dark:text-[#C9D1D9]">
                              {stat ? (
                                <div>
                                  <span className="font-semibold text-[#0284C7] dark:text-[#FF8A00]">
                                    {stat.cpuPct}
                                  </span>
                                  <div className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                                    {stat.memUsage} ({stat.memPct})
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                              {c.ports || '—'}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleInspectDockerLogs(c.name)}
                                  className="px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] inline-flex items-center gap-1"
                                >
                                  <Terminal className="w-3 h-3" aria-hidden="true" />
                                  <span>Logs</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDockerConfirm({ container: c.name, action: 'start' })}
                                  aria-label={`Start ${c.name}`}
                                  className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#3FB950]"
                                >
                                  <Play className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDockerConfirm({ container: c.name, action: 'restart' })}
                                  aria-label={`Restart ${c.name}`}
                                  className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#D29922]"
                                >
                                  <RotateCw className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDockerConfirm({ container: c.name, action: 'stop' })}
                                  aria-label={`Stop ${c.name}`}
                                  className="p-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#F85149]"
                                >
                                  <Square className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {selectedLogContainer && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    <span className="inline-flex items-center gap-1.5">
                      <span>Container Logs: {selectedLogContainer}</span>
                      {streamingDockerLogs && (
                        <span className="inline-flex items-center gap-1 text-[#1E6F3C] dark:text-[#3FB950] font-semibold">
                          <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" />
                          <span>LIVE SSE</span>
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2">
                      {streamingDockerLogs ? (
                        <button
                          type="button"
                          onClick={stopDockerLogStream}
                          className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#F85149] text-[#B91C1C] dark:text-[#F85149]"
                        >
                          Stop Live Stream
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStartDockerLogStream(selectedLogContainer)}
                          className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]"
                        >
                          Live Stream (SSE)
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleInspectDockerLogs(selectedLogContainer)}
                        className="text-[#1D4ED8] dark:text-[#58A6FF] hover:underline"
                      >
                        Reload Tail
                      </button>
                    </div>
                  </div>
                  <pre className="tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-[11px] p-3 max-h-64 overflow-auto console-scroll">
                    {containerLogs}
                  </pre>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
