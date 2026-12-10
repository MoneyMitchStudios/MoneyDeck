import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  HardDriveDownload,
  Package,
  RefreshCw,
  Search,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { InlineProgressBar, useTransferProgress } from '../lib/TransferProgressContext';
import { useToast } from '../lib/ToastContext';
import type {
  DriversUpdatesScanResult,
  HardwareDriverItem,
  SoftwarePackageUpdate,
  WinSuiteEnvProbe,
} from '../types/moneydeck';

interface WindowsUpdatesTabProps {
  token: string;
  env?: WinSuiteEnvProbe | null;
  onRefreshAudit: () => void;
}

export function WindowsUpdatesTab({ token, env: propEnv = null, onRefreshAudit }: WindowsUpdatesTabProps) {
  const toast = useToast();
  const { startTask, updateTask, completeTask, failTask } = useTransferProgress();

  const [probedEnv, setProbedEnv] = useState<WinSuiteEnvProbe | null>(propEnv);
  const env = propEnv ?? probedEnv;
  const [query, setQuery] = useState('nvidia');
  const [scanResult, setScanResult] = useState<DriversUpdatesScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [upgradingId, setUpgradingId] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<{
    pct: number;
    stage: string;
    status: 'running' | 'completed' | 'error';
  } | null>(null);
  const [softwareFilter, setSoftwareFilter] = useState<'all' | 'updates'>('all');

  const runScan = useCallback(
    async (searchTerm: string) => {
      if (scanning) return;
      setScanning(true);
      const taskId = startTask({
        title: searchTerm.trim()
          ? `Driver & Software Audit (${searchTerm.trim()})`
          : 'Drivers & Software Update Scan',
        category: 'driver-scan',
        stageText: 'Probing WinGet, WUA COM, PnP drivers & winget.run API...',
        progressPct: 18,
      });
      setScanProgress({
        pct: 18,
        stage: 'Querying local WinGet CLI, WUA COM & winget.run v2 catalog...',
        status: 'running',
      });

      const timer = window.setInterval(() => {
        setScanProgress((prev) => {
          if (!prev || prev.status !== 'running' || prev.pct >= 84) return prev;
          const next = Math.min(84, prev.pct + 12);
          updateTask(taskId, {
            progressPct: next,
            stageText:
              next < 50
                ? 'Enumerating PnP signed hardware drivers...'
                : 'Cross-checking winget.run REST API v2 manifests...',
          });
          return {
            ...prev,
            pct: next,
            stage:
              next < 50
                ? 'Enumerating PnP signed hardware drivers...'
                : 'Cross-checking winget.run REST API v2 manifests...',
          };
        });
      }, 320);

      try {
        const res = await api.scanWinSuiteUpdates(token, searchTerm.trim());
        window.clearInterval(timer);
        setScanResult(res);
        const updateCount =
          res.software.filter((s) => s.hasUpdate).length +
          res.drivers.filter((d) => d.status === 'update-available').length;
        completeTask(
          taskId,
          `Scan complete · ${res.software.length} packages · ${updateCount} pending updates`
        );
        setScanProgress({
          pct: 100,
          stage: `Completed via ${res.sourcesUsed.join(', ') || 'host bridge'}`,
          status: 'completed',
        });
      } catch (err) {
        window.clearInterval(timer);
        const msg = err instanceof ApiError ? err.message : 'Driver & software scan failed.';
        failTask(taskId, msg);
        setScanProgress({ pct: 100, stage: msg, status: 'error' });
        toast.error(msg);
      } finally {
        setScanning(false);
      }
    },
    [scanning, token, startTask, updateTask, completeTask, failTask, toast]
  );

  useEffect(() => {
    if (!propEnv) {
      api
        .getWinSuiteEnv(token)
        .then((res) => setProbedEnv(res.env))
        .catch(() => {});
    }
    runScan('nvidia');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUpgradePackage(pkg: SoftwarePackageUpdate) {
    if (upgradingId) return;
    setUpgradingId(pkg.id);
    const taskId = startTask({
      title: `WinGet Upgrade: ${pkg.name}`,
      category: 'software-update',
      stageText: `Invoking winget upgrade --id ${pkg.id}...`,
      progressPct: 22,
    });
    try {
      updateTask(taskId, {
        progressPct: 60,
        stageText: `Downloading & validating installer for ${pkg.id}...`,
      });
      const res = await api.upgradeWinGetPackage(token, pkg.id);
      completeTask(taskId, res.message);
      toast.info(res.message);
      onRefreshAudit();
      await runScan(query);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : `Upgrade failed for ${pkg.id}.`;
      failTask(taskId, msg);
      toast.error(msg);
    } finally {
      setUpgradingId(null);
    }
  }

  function handleCopyInstallCommand(pkgId: string) {
    const cmd = `winget install --id ${pkgId} -e --source winget`;
    navigator.clipboard?.writeText(cmd).then(
      () => toast.success(`Copied: ${cmd}`),
      () => toast.error('Clipboard unavailable.')
    );
  }

  const displayedSoftware = useMemo(() => {
    const list = scanResult?.software ?? [];
    if (softwareFilter === 'updates') {
      return list.filter((s) => s.hasUpdate);
    }
    return list;
  }, [scanResult, softwareFilter]);

  const activeEnv = scanResult?.env ?? env;
  const pendingSoftwareCount =
    scanResult?.software.filter((s) => s.hasUpdate).length ?? 0;
  const pendingDriverCount =
    scanResult?.drivers.filter((d) => d.status === 'update-available').length ?? 0;

  return (
    <div className="space-y-4 font-mono">
      {/* Control Strip & Query Bar */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Drivers &amp; Software Update Center
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#8B98A5] mt-0.5 tabular-nums">
              {activeEnv
                ? `${activeEnv.osEdition} (${activeEnv.osBuild}) · WinGet ${
                    activeEnv.wingetInstalled ? activeEnv.wingetVersion || 'Ready' : 'Not detected'
                  } · GPU: ${activeEnv.gpuName}`
                : 'Probing host package managers and hardware drivers...'}
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs tabular-nums">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8B98A5] block">
                Pending Apps
              </span>
              <span className="font-bold text-[#0284C7] dark:text-[#FF8A00]">
                {pendingSoftwareCount}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8B98A5] block">
                Driver Advisories
              </span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {pendingDriverCount}
              </span>
            </div>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runScan(query);
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="relative flex-1 min-w-[220px]">
            <Search
              className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <label htmlFor="winget-run-query-input" className="sr-only">
              Search winget.run package catalog
            </label>
            <input
              id="winget-run-query-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search winget.run v2 packages (e.g. nvidia, git, powershell, amd)..."
              className="w-full pl-8 pr-3 py-1.5 text-xs tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
            />
          </div>

          <button
            type="submit"
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? 'Scanning Sources...' : 'Scan Updates & Drivers'}</span>
          </button>
        </form>

        {scanProgress && (
          <InlineProgressBar
            compact
            title="Windows Update, WinGet & Driver Probe"
            stageText={scanProgress.stage}
            progressPct={scanProgress.pct}
            status={scanProgress.status}
          />
        )}

        {scanResult?.note && (
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">{scanResult.note}</p>
        )}
      </section>

      {/* Installed Software & WinGet Upgrade Queue */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
            <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Installed Packages &amp; WinGet Updates ({displayedSoftware.length})
            </h3>
          </div>
          <div className="flex items-center border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] tui-pane">
            {(['all', 'updates'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSoftwareFilter(mode)}
                className={`px-2.5 py-1 text-[11px] border-r last:border-r-0 border-[#CBD5E1] dark:border-[#263038] ${
                  softwareFilter === mode
                    ? 'bg-[#0284C7] dark:bg-[#FF8A00] text-white dark:text-[#0A0D0F] font-semibold'
                    : 'text-[#475569] dark:text-[#8B98A5]'
                }`}
              >
                {mode === 'all'
                  ? `All (${scanResult?.software.length ?? 0})`
                  : `Updates (${pendingSoftwareCount})`}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#CBD5E1] dark:border-[#263038] text-[11px] text-[#475569] dark:text-[#8B98A5] bg-[#F8FAFC] dark:bg-[#0B0F13]">
                <th className="py-2 px-4">Package</th>
                <th className="py-2 px-3">WinGet ID</th>
                <th className="py-2 px-3">Installed</th>
                <th className="py-2 px-3">Available</th>
                <th className="py-2 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD5E1] dark:divide-[#263038]">
              {displayedSoftware.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                    {scanning
                      ? 'Scanning local WinGet inventory...'
                      : 'No matching local packages discovered in current host context.'}
                  </td>
                </tr>
              ) : (
                displayedSoftware.map((pkg) => (
                  <tr key={pkg.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                    <td className="py-2.5 px-4 font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                      {pkg.name}
                      <span className="block text-[10px] font-normal text-[#64748B] dark:text-[#8B98A5]">
                        {pkg.publisher} · {pkg.source}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[#475569] dark:text-[#8B98A5]">{pkg.id}</td>
                    <td className="py-2.5 px-3 tabular-nums text-[#0F172A] dark:text-[#E6EDF3]">
                      {pkg.installedVersion}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {pkg.hasUpdate && pkg.availableVersion ? (
                        <span className="font-semibold text-[#0284C7] dark:text-[#FF8A00]">
                          {pkg.availableVersion}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#16A34A] dark:text-[#3FB950]">
                          <CheckCircle2 className="w-3 h-3" />
                          Up to date
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {pkg.hasUpdate ? (
                        <button
                          type="button"
                          onClick={() => handleUpgradePackage(pkg)}
                          disabled={upgradingId === pkg.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15 disabled:opacity-50"
                        >
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                          <span>{upgradingId === pkg.id ? 'Upgrading...' : 'Upgrade'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleCopyInstallCommand(pkg.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-[#CBD5E1] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy CLI</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Hardware Drivers & Live winget.run Catalog Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex items-center gap-2">
            <Cpu className="w-4 h-4 text-[#16A34A] dark:text-[#3FB950]" aria-hidden="true" />
            <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Hardware Drivers &amp; Windows Update COM ({scanResult?.drivers.length ?? 0})
            </h3>
          </div>
          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-[360px] overflow-y-auto console-scroll">
            {(scanResult?.drivers ?? []).map((drv: HardwareDriverItem) => (
              <div key={drv.id} className="p-3 text-xs flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                    {drv.deviceName}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
                    {drv.deviceClass} · {drv.manufacturer} · v{drv.driverVersion} ({drv.driverDate})
                  </p>
                  <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                    INF: {drv.infName} · Source: {drv.source}
                    {drv.updateTitle ? ` · ${drv.updateTitle}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <span
                    className={`text-[11px] font-semibold block ${
                      drv.status === 'update-available'
                        ? 'text-[#D97706] dark:text-[#FF8A00]'
                        : drv.status === 'up-to-date'
                          ? 'text-[#16A34A] dark:text-[#3FB950]'
                          : 'text-[#64748B] dark:text-[#8B98A5]'
                    }`}
                  >
                    {drv.status === 'update-available'
                      ? `Update ${drv.latestVersion || 'Ready'}`
                      : drv.status === 'up-to-date'
                        ? 'Current'
                        : 'Checked'}
                  </span>
                  {drv.downloadUrl && (
                    <a
                      href={drv.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[10px] text-[#0284C7] dark:text-[#58A6FF] hover:underline mt-0.5"
                    >
                      <span>Portal</span>
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex items-center gap-2">
            <HardDriveDownload
              className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]"
              aria-hidden="true"
            />
            <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Live winget.run v2 Catalog Results ({scanResult?.wingetRunCatalogMatches.length ?? 0})
            </h3>
          </div>
          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-[360px] overflow-y-auto console-scroll">
            {(scanResult?.wingetRunCatalogMatches ?? []).length === 0 ? (
              <p className="p-4 text-xs text-[#64748B] dark:text-[#8B98A5]">
                No live winget.run matches for &ldquo;{query}&rdquo;. Try another query like git,
                python, vscode, or amd.
              </p>
            ) : (
              (scanResult?.wingetRunCatalogMatches ?? []).map((item) => (
                <div key={item.id} className="p-3 text-xs flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                      {item.id} · Latest {item.availableVersion || 'N/A'} · {item.publisher}
                    </p>
                    <div className="flex items-center gap-3 mt-1 text-[10px]">
                      {item.homepageUrl && (
                        <a
                          href={item.homepageUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#0284C7] dark:text-[#58A6FF] hover:underline"
                        >
                          <span>Homepage</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                      {item.releaseNotesUrl && (
                        <a
                          href={item.releaseNotesUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#0284C7] dark:text-[#58A6FF] hover:underline"
                        >
                          <span>Release Notes</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyInstallCommand(item.id)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Install CLI</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
