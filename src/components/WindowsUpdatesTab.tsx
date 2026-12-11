import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Copy,
  Cpu,
  DatabaseBackup,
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
  const [query, setQuery] = useState('');
  const [scanResult, setScanResult] = useState<DriversUpdatesScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [backingUpDrivers, setBackingUpDrivers] = useState(false);
  const [upgradingId, setUpgradingId] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<{
    pct: number;
    stage: string;
    status: 'running' | 'completed' | 'error';
  } | null>(null);
  const [softwareFilter, setSoftwareFilter] = useState<'all' | 'updates'>('all');
  const [driverSourceFilter, setDriverSourceFilter] = useState<
    'all' | 'updates-only' | 'nvidia-api' | 'amd-api' | 'intel-dsa' | 'ms-catalog' | 'host'
  >('all');
  const [catalogSourceFilter, setCatalogSourceFilter] = useState<
    'all' | 'winget.run' | 'choco' | 'scoop'
  >('all');

  const runScan = useCallback(
    async (searchTerm: string) => {
      if (scanning) return;
      setScanning(true);
      const taskId = startTask({
        title: searchTerm.trim()
          ? `Multi-Source Update Audit (${searchTerm.trim()})`
          : 'Drivers & Software Update Scan',
        category: 'driver-scan',
        stageText: 'Probing WinGet, Chocolatey, Scoop, MS Update Catalog & NVIDIA WHQL API...',
        progressPct: 18,
      });
      setScanProgress({
        pct: 18,
        stage: 'Querying winget.run, Chocolatey OData, Scoop buckets, MS Catalog & NVIDIA API...',
        status: 'running',
      });

      let tickPct = 18;
      const timer = window.setInterval(() => {
        if (tickPct >= 84) return;
        tickPct = Math.min(84, tickPct + 12);
        const stageMsg =
          tickPct < 50
            ? 'Cross-checking Chocolatey OData v2 & Scoop Main/Extras buckets...'
            : 'Fetching NVIDIA WHQL DCH & Microsoft Update Catalog drivers...';
        updateTask(taskId, { progressPct: tickPct, stageText: stageMsg });
        setScanProgress({ pct: tickPct, stage: stageMsg, status: 'running' });
      }, 320);

      try {
        const res = await api.scanWinSuiteUpdates(token, searchTerm.trim());
        window.clearInterval(timer);
        setScanResult(res);
        const catalogCount = (res.softwareCatalogMatches ?? res.wingetRunCatalogMatches).length;
        const updateCount =
          res.software.filter((s) => s.hasUpdate).length +
          res.drivers.filter((d) => d.status === 'update-available').length;
        completeTask(
          taskId,
          `Scan complete · ${catalogCount} catalog matches · ${updateCount} pending updates`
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
    runScan('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUpgradePackage(pkg: SoftwarePackageUpdate) {
    if (upgradingId) return;
    setUpgradingId(pkg.id);
    const upgradeSource: 'winget' | 'choco' | 'scoop' =
      pkg.source === 'choco' ? 'choco' : pkg.source === 'scoop' ? 'scoop' : 'winget';
    const taskId = startTask({
      title: `Package Upgrade (${upgradeSource}): ${pkg.name}`,
      category: 'software-update',
      stageText: pkg.installCommand || `Upgrading ${pkg.id} via ${upgradeSource}...`,
      progressPct: 22,
    });
    try {
      updateTask(taskId, {
        progressPct: 60,
        stageText: `Downloading & validating installer for ${pkg.id}...`,
      });
      const res = await api.upgradeWinGetPackage(token, pkg.id, upgradeSource);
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

  function handleCopyInstallCommand(pkg: Pick<SoftwarePackageUpdate, 'id' | 'source' | 'installCommand'>) {
    const cmd =
      pkg.installCommand ||
      (pkg.source === 'choco'
        ? `choco install ${pkg.id} -y`
        : pkg.source === 'scoop'
          ? `scoop install ${pkg.id}`
          : `winget install --id ${pkg.id} -e --source winget`);
    navigator.clipboard?.writeText(cmd).then(
      () => toast.success(`Copied: ${cmd}`),
      () => toast.error('Clipboard unavailable.')
    );
  }

  async function handleBackupDrivers() {
    if (backingUpDrivers) return;
    setBackingUpDrivers(true);
    try {
      const res = await api.backupWinSuiteDrivers(token);
      toast.success(res.message);
      onRefreshAudit();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Driver backup failed.');
    } finally {
      setBackingUpDrivers(false);
    }
  }

  const displayedSoftware = useMemo(() => {
    const list = scanResult?.software ?? [];
    if (softwareFilter === 'updates') {
      return list.filter((s) => s.hasUpdate);
    }
    return list;
  }, [scanResult, softwareFilter]);

  const allDrivers = useMemo(() => scanResult?.drivers ?? [], [scanResult]);
  const displayedDrivers = useMemo(() => {
    if (driverSourceFilter === 'all') return allDrivers;
    if (driverSourceFilter === 'updates-only') {
      return allDrivers.filter((d) => d.status === 'update-available');
    }
    if (driverSourceFilter === 'host') {
      return allDrivers.filter((d) => d.source === 'wua-com' || d.source === 'pnp-wmi');
    }
    return allDrivers.filter((d) => d.source === driverSourceFilter);
  }, [allDrivers, driverSourceFilter]);

  const allCatalogMatches = useMemo(
    () => scanResult?.softwareCatalogMatches ?? scanResult?.wingetRunCatalogMatches ?? [],
    [scanResult]
  );
  const displayedCatalogMatches = useMemo(() => {
    if (catalogSourceFilter === 'all') return allCatalogMatches;
    return allCatalogMatches.filter((item) => item.source === catalogSourceFilter);
  }, [allCatalogMatches, catalogSourceFilter]);

  const activeEnv = scanResult?.env ?? env;
  const gpuSummaryLabel = useMemo(() => {
    if (!activeEnv) return '';
    if (Array.isArray(activeEnv.gpus) && activeEnv.gpus.length > 0) {
      return activeEnv.gpus
        .map((g) => (g.driverVersion ? `${g.name} (v${g.driverVersion})` : g.name))
        .join(' + ');
    }
    return activeEnv.gpuName;
  }, [activeEnv]);
  const pendingSoftwareCount =
    scanResult?.software.filter((s) => s.hasUpdate).length ?? 0;
  const pendingDriverCount =
    allDrivers.filter((d) => d.status === 'update-available').length;

  const nvidiaDriverCount = allDrivers.filter((d) => d.source === 'nvidia-api').length;
  const amdDriverCount = allDrivers.filter((d) => d.source === 'amd-api').length;
  const intelDsaDriverCount = allDrivers.filter((d) => d.source === 'intel-dsa').length;
  const msCatalogDriverCount = allDrivers.filter((d) => d.source === 'ms-catalog').length;
  const hostDriverCount = allDrivers.filter(
    (d) => d.source === 'wua-com' || d.source === 'pnp-wmi'
  ).length;

  const wingetCatalogCount = allCatalogMatches.filter((m) => m.source === 'winget.run').length;
  const chocoCatalogCount = allCatalogMatches.filter((m) => m.source === 'choco').length;
  const scoopCatalogCount = allCatalogMatches.filter((m) => m.source === 'scoop').length;

  const deviceSuggestions = useMemo(() => {
    const detected = scanResult?.detectedHardwareDevices ?? [];
    if (detected.length > 0) {
      const seen = new Set<string>();
      const out: Array<{ key: string; searchTerm: string; label: string }> = [];
      for (const dev of detected) {
        const friendly = (dev.resolvedDevice || dev.deviceName || '').trim();
        if (!friendly || /^(PCI|USB|HDAUDIO|ACPI|VEN_|DEV_)/i.test(friendly)) continue;
        const norm = friendly.toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        out.push({ key: `${norm}-${out.length}`, searchTerm: friendly, label: friendly });
        if (out.length >= 6) break;
      }
      if (out.length > 0) return out;
    }
    return [
      { key: 's-nv', searchTerm: 'NVIDIA GeForce', label: 'NVIDIA GeForce' },
      { key: 's-intel', searchTerm: 'Intel', label: 'Intel Graphics & Wi-Fi' },
      { key: 's-realtek', searchTerm: 'Realtek', label: 'Realtek Audio & LAN' },
      { key: 's-amd', searchTerm: 'AMD Radeon', label: 'AMD Radeon' },
    ];
  }, [scanResult]);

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
                  } · Choco ${
                    activeEnv.chocoInstalled ? activeEnv.chocoVersion || 'Ready' : 'N/A'
                  } · Scoop ${
                    activeEnv.scoopInstalled ? 'Ready' : 'N/A'
                  } · ${
                    (activeEnv.gpus?.length ?? 0) > 1 ? 'GPUs' : 'GPU'
                  }: ${gpuSummaryLabel}`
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
            <div>
              <span className="text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8B98A5] block">
                Catalog Feeds
              </span>
              <span className="font-bold text-[#16A34A] dark:text-[#3FB950]">
                {scanResult?.sourcesUsed.length ?? 0}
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
              className="w-3.5 h-3.5 text-[#64748B] dark:text-[#8B98A5] absolute left-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="winget-run-query-input" className="sr-only">
              Filter detected host drivers or search software catalogs by device or package name
            </label>
            <input
              id="winget-run-query-input"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter detected host drivers or search software (e.g. NVIDIA, Intel Wi-Fi, Realtek, git)..."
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

          <button
            type="button"
            disabled={backingUpDrivers}
            onClick={handleBackupDrivers}
            title="Export all installed third-party Windows drivers via pnputil /export-driver *"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#16A34A] dark:border-[#3FB950] text-[#15803D] dark:text-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417] hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
          >
            <DatabaseBackup className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{backingUpDrivers ? 'Exporting Drivers...' : 'Backup Drivers (pnputil)'}</span>
          </button>
        </form>

        {/* Detected Host Hardware Quick Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="uppercase tracking-wider font-semibold text-[#64748B] dark:text-[#8B98A5] mr-1">
            {(scanResult?.detectedHardwareDevices?.length ?? 0) > 0
              ? 'Detected Host Devices:'
              : 'Quick Device Filter:'}
          </span>
          {query && (
            <button
              type="button"
              disabled={scanning}
              onClick={() => {
                setQuery('');
                runScan('');
              }}
              className="px-2 py-0.5 border border-[#0284C7] dark:border-[#FF8A00] bg-[#E0F2FE] dark:bg-[#FF8A00]/15 text-[#0369A1] dark:text-[#FF8A00] font-semibold transition-colors"
            >
              All Host Hardware
            </button>
          )}
          {deviceSuggestions.map((item) => (
            <button
              key={item.key}
              type="button"
              disabled={scanning}
              onClick={() => {
                setQuery(item.searchTerm);
                runScan(item.searchTerm);
              }}
              className="px-2 py-0.5 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#FF8A00] transition-colors truncate max-w-[260px]"
              title={`Scan drivers for ${item.label}`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Resolved Hardware Device Banner */}
        {scanResult?.queriedHardwareMatch && (
          <div className="px-3 py-2 border border-[#16A34A]/50 dark:border-[#3FB950]/50 bg-[#F0FDF4] dark:bg-[#3FB950]/10 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#16A34A] dark:text-[#3FB950] mr-2">
                {scanResult.queriedHardwareMatch.bus} DEVICE MATCHED
              </span>
              <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                {scanResult.queriedHardwareMatch.vendorName || 'Detected Vendor'}
                {' · '}
                {scanResult.queriedHardwareMatch.deviceName || 'Matched Host Device'}
              </span>
            </div>
          </div>
        )}

        {/* Live Source Status Strip */}
        {(scanResult?.sourceStatuses ?? []).length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-2">
            {(scanResult?.sourceStatuses ?? []).map((src) => (
              <div
                key={src.id}
                className="px-2.5 py-1.5 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] tui-pane flex items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <span className="block font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                    {src.label}
                  </span>
                  <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate">
                    {src.kind === 'hwid' ? 'DEVICE DB' : src.kind === 'driver' ? 'DRIVER' : 'SOFTWARE'} · {src.detail}
                  </span>
                </div>
                <span
                  className={`shrink-0 font-bold tabular-nums ${
                    src.ok
                      ? 'text-[#16A34A] dark:text-[#3FB950]'
                      : 'text-[#64748B] dark:text-[#8B98A5]'
                  }`}
                >
                  {src.count.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}

        {scanProgress && (
          <InlineProgressBar
            compact
            title="Multi-Source Update, Catalog & Driver Probe"
            stageText={scanProgress.stage}
            progressPct={scanProgress.pct}
            status={scanProgress.status}
          />
        )}

        {scanResult?.note && (
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">{scanResult.note}</p>
        )}
      </section>

      {/* Installed Software & Multi-Source Upgrade Queue */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Package className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
            <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Installed Host Packages ({displayedSoftware.length})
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
                <th className="py-2 px-3">Package ID</th>
                <th className="py-2 px-3">Installed</th>
                <th className="py-2 px-3">Available</th>
                <th className="py-2 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD5E1] dark:divide-[#263038]">
              {displayedSoftware.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                    {scanning
                      ? 'Scanning local WinGet, Chocolatey & Scoop host inventory...'
                      : 'Local WinGet / Chocolatey / Scoop host upgrade queue populates automatically on Windows 10/11. Live multi-source catalogs below are active now.'}
                  </td>
                </tr>
              ) : (
                displayedSoftware.map((pkg) => (
                  <tr key={`${pkg.source}-${pkg.id}`} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                    <td className="py-2.5 px-4 font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                      {pkg.name}
                      <span className="block text-[10px] font-normal text-[#64748B] dark:text-[#8B98A5]">
                        {pkg.publisher} · [{pkg.source.toUpperCase()}]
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
                          onClick={() => handleCopyInstallCommand(pkg)}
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

      {/* Hardware Drivers & Multi-Source Software Catalog Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Drivers Panel: NVIDIA WHQL API + Microsoft Update Catalog + WUA COM / PnP */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#16A34A] dark:text-[#3FB950]" aria-hidden="true" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                Driver Updates &amp; Catalogs ({displayedDrivers.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] tui-pane">
              {(
                [
                  { id: 'all', label: `All (${allDrivers.length})` },
                  { id: 'updates-only', label: `Updates (${pendingDriverCount})` },
                  { id: 'nvidia-api', label: `NVIDIA (${nvidiaDriverCount})` },
                  { id: 'amd-api', label: `AMD (${amdDriverCount})` },
                  { id: 'intel-dsa', label: `Intel DSA (${intelDsaDriverCount})` },
                  { id: 'ms-catalog', label: `MS Catalog (${msCatalogDriverCount})` },
                  { id: 'host', label: `WUA/PnP (${hostDriverCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDriverSourceFilter(tab.id)}
                  className={`px-2 py-1 text-[10px] border-r last:border-r-0 border-[#CBD5E1] dark:border-[#263038] ${
                    driverSourceFilter === tab.id
                      ? 'bg-[#0284C7] dark:bg-[#FF8A00] text-white dark:text-[#0A0D0F] font-semibold'
                      : 'text-[#475569] dark:text-[#8B98A5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-[420px] overflow-y-auto console-scroll">
            {displayedDrivers.length === 0 ? (
              <p className="p-4 text-xs text-[#64748B] dark:text-[#8B98A5]">
                {driverSourceFilter === 'updates-only'
                  ? 'No newer driver updates found for your detected host hardware in this scan.'
                  : 'No driver matches found for the current host hardware filter.'}
              </p>
            ) : (
            displayedDrivers.map((drv: HardwareDriverItem) => (
              <div key={drv.id} className="p-3 text-xs flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[#0F172A] dark:text-[#E6EDF3] shrink-0">
                      {drv.source === 'nvidia-api'
                        ? 'NVIDIA WHQL'
                        : drv.source === 'amd-api'
                          ? 'AMD ADRENALIN'
                          : drv.source === 'intel-dsa'
                            ? 'INTEL DSA'
                            : drv.source === 'ms-catalog'
                              ? 'MS CATALOG'
                              : drv.source === 'wua-com'
                                ? 'WUA COM'
                                : 'PNP WMI'}
                    </span>
                    {drv.matchedDeviceName && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = drv.matchedDeviceName || '';
                          if (!target) return;
                          setQuery(target);
                          runScan(target);
                        }}
                        className="px-1.5 py-0.5 text-[9px] font-semibold border border-[#16A34A]/60 text-[#16A34A] dark:border-[#3FB950]/60 dark:text-[#3FB950] shrink-0 hover:underline truncate max-w-[220px]"
                        title={`Matched host device: ${drv.matchedDeviceName}`}
                      >
                        For: {drv.matchedDeviceName}
                      </button>
                    )}
                    <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                      {drv.deviceName}
                    </p>
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] tabular-nums mt-1">
                    {drv.deviceClass} · {drv.manufacturer} · v{drv.driverVersion} ({drv.driverDate})
                    {drv.fileSize ? ` · ${drv.fileSize}` : ''}
                  </p>
                  <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate">
                    {drv.infName}
                    {drv.updateTitle ? ` · ${drv.updateTitle}` : ''}
                    {drv.sha1Hash ? ` · SHA1 ${drv.sha1Hash.slice(0, 10)}…` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums space-y-1">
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
                  <div className="flex items-center justify-end gap-2">
                    {drv.releaseNotesUrl && (
                      <a
                        href={drv.releaseNotesUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-[10px] text-[#475569] dark:text-[#8B98A5] hover:underline"
                      >
                        <span>Notes</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                    {drv.downloadUrl && (
                      <a
                        href={drv.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15"
                      >
                        <span>
                          {drv.source === 'nvidia-api' || drv.source === 'intel-dsa'
                            ? 'Download .EXE'
                            : drv.source === 'ms-catalog'
                              ? 'Catalog .CAB'
                              : 'Portal'}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            ))
            )}
          </div>
        </section>

        {/* Software Catalog Panel: winget.run + Chocolatey OData v2 + Scoop Buckets */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDriveDownload
                className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]"
                aria-hidden="true"
              />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                Software Catalogs ({displayedCatalogMatches.length})
              </h3>
            </div>
            <div className="flex flex-wrap items-center border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] tui-pane">
              {(
                [
                  { id: 'all', label: `All (${allCatalogMatches.length})` },
                  { id: 'winget.run', label: `winget (${wingetCatalogCount})` },
                  { id: 'choco', label: `Choco (${chocoCatalogCount})` },
                  { id: 'scoop', label: `Scoop (${scoopCatalogCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCatalogSourceFilter(tab.id)}
                  className={`px-2 py-1 text-[10px] border-r last:border-r-0 border-[#CBD5E1] dark:border-[#263038] ${
                    catalogSourceFilter === tab.id
                      ? 'bg-[#0284C7] dark:bg-[#FF8A00] text-white dark:text-[#0A0D0F] font-semibold'
                      : 'text-[#475569] dark:text-[#8B98A5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-[420px] overflow-y-auto console-scroll">
            {displayedCatalogMatches.length === 0 ? (
              <p className="p-4 text-xs text-[#64748B] dark:text-[#8B98A5]">
                No matches in this filter for &ldquo;{query}&rdquo;. Try another query like git,
                python, vscode, 7zip, or amd.
              </p>
            ) : (
              displayedCatalogMatches.map((item, idx) => (
                <div
                  key={`${item.source}-${item.id}-${item.availableVersion || idx}`}
                  className="p-3 text-xs flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 text-[9px] font-bold uppercase border shrink-0 ${
                          item.source === 'choco'
                            ? 'border-[#0284C7]/50 text-[#0284C7] dark:border-[#58A6FF]/50 dark:text-[#58A6FF]'
                            : item.source === 'scoop'
                              ? 'border-[#16A34A]/50 text-[#16A34A] dark:border-[#3FB950]/50 dark:text-[#3FB950]'
                              : 'border-[#CBD5E1] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                        }`}
                      >
                        {item.source === 'choco'
                          ? 'CHOCO'
                          : item.source === 'scoop'
                            ? 'SCOOP'
                            : 'WINGET'}
                      </span>
                      <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                        {item.name}
                      </p>
                    </div>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums mt-1">
                      {item.id} · v{item.availableVersion || 'N/A'} · {item.publisher}
                    </p>
                    {item.description && (
                      <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate mt-0.5">
                        {item.description}
                      </p>
                    )}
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
                          <span>Manifest / Notes</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyInstallCommand(item)}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
                    aria-label={`Copy install CLI for ${item.id} from ${item.source}`}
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
