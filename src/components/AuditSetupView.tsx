import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  Download,
  FileDown,
  FileText,
  RefreshCw,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatGeminiModelLabel } from '../lib/geminiModels';
import { buildWindowsLauncherScript } from '../lib/policyEngine';
import {
  LOCAL_IIS_SETUP_SECTIONS,
  LOCAL_PC_REQUIREMENTS,
  buildIisWebConfig,
  buildLocalIisSetupScript,
  buildLocalPcIisSetupMarkdown,
  buildNssmNodeServiceScript,
  buildUpgradeMoneyDeckScript,
} from '../lib/advancedSetupDoc';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { InlineProgressBar, useTransferProgress } from '../lib/TransferProgressContext';
import { AdvancedSettingsPanel } from './AdvancedSettingsPanel';
import type {
  AiUsageTelemetry,
  ApiConnectionConfig,
  AppPermission,
  AuditEntry,
  DeckSettings,
  ExecutionMode,
  GeminiDiagnosticResult,
  StackReadinessCheck,
  SystemInfo,
} from '../types/moneydeck';

interface AuditSetupViewProps {
  token: string;
  systemInfo: SystemInfo | null;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  connections: ApiConnectionConfig[];
  settings: DeckSettings;
  aiUsage: AiUsageTelemetry | null;
  auditEntries: AuditEntry[];
  onPoliciesUpdated: (mode: ExecutionMode, apps: AppPermission[]) => void;
  onConnectionsUpdated: (connections: ApiConnectionConfig[]) => void;
  onSettingsUpdated: (settings: DeckSettings) => void;
  onBackupRestored: () => void;
  onRefreshAudit: () => void;
}

type SettingsSectionTab = 'preferences' | 'iis-audit';
type ExportTab = 'iis-webconfig' | 'iis-setup' | 'nssm-service' | 'upgrade-script' | 'ps1-launcher';
type ManualTab = 'pc' | 'iis' | 'site' | 'service' | 'verify' | 'full-md';

export function AuditSetupView({
  token,
  systemInfo,
  connections,
  settings,
  aiUsage,
  auditEntries,
  onSettingsUpdated,
  onBackupRestored,
}: AuditSetupViewProps) {
  const { privateMode, mPath, mText } = usePrivacy();
  const toast = useToast();
  const transfer = useTransferProgress();
  const [sectionTab, setSectionTab] = useState<SettingsSectionTab>('preferences');
  const [exportTab, setExportTab] = useState<ExportTab>('iis-webconfig');
  const [manualTab, setManualTab] = useState<ManualTab>('pc');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadingBundle, setDownloadingBundle] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  const [diagTarget, setDiagTarget] = useState<string>('conn-gemini::gemini-4-hydrogen');
  const [testingDiag, setTestingDiag] = useState(false);
  const [diagResult, setDiagResult] = useState<GeminiDiagnosticResult | null>(null);

  const [readinessChecks, setReadinessChecks] = useState<StackReadinessCheck[]>([]);
  const [readinessCheckedAt, setReadinessCheckedAt] = useState<string | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(false);

  const loadReadiness = useCallback(async () => {
    setLoadingReadiness(true);
    try {
      const res = await api.getSystemReadiness(token);
      setReadinessChecks(res.checks ?? []);
      setReadinessCheckedAt(res.checkedAt ?? null);
    } catch {
      // Non-fatal
    } finally {
      setLoadingReadiness(false);
    }
  }, [token]);

  useEffect(() => {
    if (sectionTab === 'iis-audit') {
      loadReadiness();
    }
  }, [sectionTab, loadReadiness]);

  const launcherScript = useMemo(() => buildWindowsLauncherScript(3000), []);
  const iisWebConfig = useMemo(() => buildIisWebConfig(3000), []);
  const iisSetupScript = useMemo(() => buildLocalIisSetupScript('C:\\inetpub\\moneydeck', 'moneydeck.local'), []);
  const nssmScript = useMemo(() => buildNssmNodeServiceScript('C:\\MoneyDeck'), []);
  const upgradeScript = useMemo(() => buildUpgradeMoneyDeckScript('C:\\MoneyDeck', 'MoneyDeck'), []);
  const localIisManualMd = useMemo(() => buildLocalPcIisSetupMarkdown(), []);

  const activeSnippet =
    exportTab === 'iis-webconfig'
      ? { filename: 'web.config', content: iisWebConfig }
      : exportTab === 'iis-setup'
        ? { filename: 'setup-local-iis.ps1', content: iisSetupScript }
        : exportTab === 'nssm-service'
          ? { filename: 'install-node-service.ps1', content: nssmScript }
          : exportTab === 'upgrade-script'
            ? { filename: 'upgrade-moneydeck.ps1', content: upgradeScript }
            : { filename: 'start-moneydeck.ps1', content: launcherScript };

  const activeManualSection = useMemo(
    () => LOCAL_IIS_SETUP_SECTIONS.find((s) => s.id === manualTab) ?? LOCAL_IIS_SETUP_SECTIONS[0],
    [manualTab]
  );

  function downloadFile(filename: string, content: string) {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function copyText(key: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function handleDownloadCleanZip() {
    setZipError(null);
    setDownloadingZip(true);
    const taskId = `clean-install-zip-${Date.now()}`;
    transfer.startTask({
      id: taskId,
      category: 'zip-export',
      title: 'Clean Local IIS Install Bundle (.zip)',
      subtitle: 'Packing web.config, PowerShell installers & clean workspace...',
      pct: 55,
    });
    try {
      const blob = await api.downloadInstallBundle(token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'moneydeck-local-iis-install.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      transfer.completeTask(taskId, 'Downloaded moneydeck-local-iis-install.zip');
    } catch {
      transfer.failTask(taskId, 'Could not download clean install ZIP');
      setZipError('Could not download the clean install ZIP. Please try again.');
    } finally {
      setDownloadingZip(false);
    }
  }

  async function handleRunDiagnostics() {
    if (testingDiag) return;
    const [connId, modelId] = diagTarget.split('::');
    setTestingDiag(true);
    try {
      const res = await api.testGeminiConnection(token, modelId || 'gemini-4-hydrogen', connId || 'conn-gemini');
      setDiagResult(res);
    } catch (err) {
      setDiagResult({
        ok: false,
        model: modelId || 'gemini-4-hydrogen',
        latencyMs: 0,
        statusCode: 500,
        message: err instanceof ApiError ? err.message : 'Diagnostics failed.',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setTestingDiag(false);
    }
  }

  async function handleDownloadRedactedLogs() {
    if (downloadingBundle) return;
    setDownloadingBundle(true);
    const taskId = `redacted-logs-${Date.now()}`;
    transfer.startTask({
      id: taskId,
      category: 'zip-export',
      title: 'Redacted Support Diagnostics Bundle (.json)',
      subtitle: 'Stripping secrets and packing diagnostics...',
      pct: 55,
    });
    try {
      const blob = await api.downloadRedactedLogsBundle(token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moneydeck-redacted-logs-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      transfer.completeTask(taskId, 'Redacted support diagnostics bundle downloaded.');
      toast.success('Redacted support diagnostics bundle downloaded.');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to export redacted logs bundle.';
      transfer.failTask(taskId, msg);
      toast.error(msg);
    } finally {
      setDownloadingBundle(false);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Settings & IIS Deploy Section Switcher */}
      <div
        role="tablist"
        aria-label="Settings and IIS sections"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'preferences', label: 'Host Preferences, AI Failover & State Backup' },
              { id: 'iis-audit', label: 'IIS Setup, Stack Readiness & Clean Install ZIP' },
            ] as Array<{ id: SettingsSectionTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sectionTab === tab.id}
              onClick={() => setSectionTab(tab.id)}
              className={`px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
                sectionTab === tab.id
                  ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                  : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
          AI Provider endpoints live in <strong className="text-[#1E6F3C] dark:text-[#3FB950]">[4] AI Model Studio → Providers &amp; Routing</strong>
        </span>
      </div>

      {(downloadingZip || downloadingBundle) && (
        <InlineProgressBar
          title={
            downloadingZip
              ? 'Packing Clean Local IIS Install Bundle (.zip)'
              : 'Packing Redacted Support Diagnostics Bundle (.json)'
          }
          subtitle="Streaming archive from local loopback server..."
          pct={65}
          status="running"
        />
      )}

      {sectionTab === 'preferences' && (
        <AdvancedSettingsPanel
          token={token}
          settings={settings}
          aiUsage={aiUsage}
          connections={connections}
          onSettingsUpdated={onSettingsUpdated}
          onBackupRestored={onBackupRestored}
        />
      )}

      {sectionTab === 'iis-audit' && (
        <>

      {/* Live API & Connection Diagnostics Card */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Wifi className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Quick API &amp; Local Stack Diagnostics
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="diag-model-select" className="sr-only">
              Select provider and model to test
            </label>
            <select
              id="diag-model-select"
              value={diagTarget}
              onChange={(e) => setDiagTarget(e.target.value)}
              className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] px-2.5 py-1 text-[11px] text-[#111820] dark:text-[#E6EDF3]"
            >
              {connections
                .filter((conn) => conn.models.length > 0)
                .map((conn) => (
                  <optgroup key={conn.id} label={conn.name}>
                    {conn.models.map((m) => (
                      <option key={`${conn.id}::${m}`} value={`${conn.id}::${m}`}>
                        {conn.provider === 'gemini' ? formatGeminiModelLabel(m) : m}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </select>
            <button
              type="button"
              onClick={handleRunDiagnostics}
              disabled={testingDiag}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              <Wifi className="w-3 h-3" aria-hidden="true" />
              <span>{testingDiag ? 'Pinging API...' : 'Run API Connection Test'}</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13]">
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Server GEMINI_API_KEY</p>
              <p
                className={`font-semibold mt-0.5 ${
                  systemInfo?.geminiConfigured
                    ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                    : 'text-[#B91C1C] dark:text-[#F85149]'
                }`}
              >
                {systemInfo?.geminiConfigured ? 'Configured (server-side)' : 'Missing in .env'}
              </p>
            </div>
            <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13]">
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Workspace Root</p>
              <p className="font-semibold text-[#111820] dark:text-[#E6EDF3] mt-0.5 truncate">
                {systemInfo?.workspaceRoot ? mPath(systemInfo.workspaceRoot) : '—'}
              </p>
            </div>
            <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13]">
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Last API Probe</p>
              <p className="font-semibold text-[#111820] dark:text-[#E6EDF3] mt-0.5 tabular-nums">
                {diagResult
                  ? `${diagResult.ok ? 'Connected' : `HTTP ${diagResult.statusCode}`} · ${diagResult.latencyMs} ms`
                  : 'Not tested yet'}
              </p>
            </div>
          </div>

          {diagResult && (
            <div
              role="status"
              className={`tui-pane border px-3.5 py-2.5 text-xs ${
                diagResult.ok
                  ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#A7F3D0] dark:border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                  : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#FECACA] dark:border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
              }`}
            >
              <p className="font-semibold">
                {diagResult.ok ? 'API Connection Verified' : 'API Diagnostic Notice'} · {diagResult.model} ({diagResult.latencyMs} ms)
              </p>
              <p className="text-[11px] mt-0.5 opacity-95">{diagResult.message}</p>
            </div>
          )}
        </div>
      </section>

      {/* Local Stack Readiness Checklist & Support Diagnostics */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Local Stack Readiness Checklist &amp; Diagnostics Bundle
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate">
                Live verification of Node.js, Workspace Root, PowerShell, Audit Chain, and Vault Policy.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadRedactedLogs}
              disabled={downloadingBundle}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF] hover:bg-[#58A6FF]/10 disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown className="w-3 h-3" aria-hidden="true" />
              <span>{downloadingBundle ? 'Packing...' : 'Download Redacted Logs Bundle'}</span>
            </button>
            <button
              type="button"
              onClick={loadReadiness}
              disabled={loadingReadiness}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] whitespace-nowrap"
            >
              <RefreshCw className={`w-3 h-3 ${loadingReadiness ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Re-Check</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {readinessChecks.map((chk) => (
              <div
                key={chk.id}
                className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] space-y-1"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-bold text-[11px] text-[#111820] dark:text-[#E6EDF3] truncate">
                    {chk.label}
                  </span>
                  {chk.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#B45309] dark:text-[#D29922] shrink-0" aria-hidden="true" />
                  )}
                </div>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] break-words">
                  {(chk.id.includes('workspace') || chk.label.toLowerCase().includes('workspace')) && privateMode
                    ? 'Writable: [PRIVATE-WORKSPACE]'
                    : mText(chk.detail)}
                </p>
              </div>
            ))}
            {readinessChecks.length === 0 && (
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] col-span-full">
                {loadingReadiness ? 'Probing local stack readiness...' : 'Click Re-Check to run local stack diagnostics.'}
              </p>
            )}
          </div>
          {readinessCheckedAt && (
            <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] tabular-nums">
              Last checked at {new Date(readinessCheckedAt).toLocaleTimeString()} · Redacted bundle strips all secrets, keys, and tokens automatically.
            </p>
          )}
        </div>
      </section>

      {/* Full Local Windows PC & Microsoft IIS Setup Manual */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Local Windows PC &amp; Microsoft IIS Full Setup Document (127.0.0.1 Only)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadCleanZip}
              disabled={downloadingZip}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              <Archive className="w-3 h-3" aria-hidden="true" />
              <span>{downloadingZip ? 'Packing ZIP...' : 'Download Clean Install (.zip)'}</span>
            </button>
            <button
              type="button"
              onClick={() => copyText('manual-md', localIisManualMd)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24] whitespace-nowrap"
            >
              <Copy className="w-3 h-3" aria-hidden="true" />
              <span>{copiedKey === 'manual-md' ? 'Copied' : 'Copy Full Guide'}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadFile('MONEYDECK-IIS-LOCAL-SETUP.md', localIisManualMd)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24] whitespace-nowrap"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>Download .md</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {zipError && (
            <div
              role="alert"
              className="text-xs text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#FECACA] dark:border-[#F85149]/50 tui-pane px-3 py-2"
            >
              {zipError}
            </div>
          )}
          {/* Section Navigation Bar */}
          <div
            role="tablist"
            aria-label="Local PC and IIS setup document sections"
            className="flex flex-wrap items-center gap-1 border-b border-[#CBD2D9] dark:border-[#263038] pb-2.5"
          >
            {(
              [
                { id: 'pc', label: '[01] PC & Node Setup' },
                { id: 'iis', label: '[02] IIS & ARR Modules' },
                { id: 'site', label: '[03] Local HTTPS & Site' },
                { id: 'service', label: '[04] Node Windows Service' },
                { id: 'verify', label: '[05] Lockdown & Debug' },
                { id: 'full-md', label: '[MD] Full Document' },
              ] as Array<{ id: ManualTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={manualTab === tab.id}
                onClick={() => setManualTab(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-medium tui-pane border transition-colors whitespace-nowrap ${
                  manualTab === tab.id
                    ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950]'
                    : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {manualTab === 'full-md' ? (
            <pre className="tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-[11px] p-4 max-h-[460px] overflow-auto console-scroll leading-relaxed whitespace-pre-wrap">
              {localIisManualMd}
            </pre>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    {activeManualSection.code}. {activeManualSection.title}
                  </h3>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] mt-0.5">
                    {activeManualSection.subtitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(`snippet-${activeManualSection.id}`, activeManualSection.snippet)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#EAECE8] dark:hover:bg-[#161D24] whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {copiedKey === `snippet-${activeManualSection.id}` ? 'Copied Commands' : 'Copy Commands'}
                  </span>
                </button>
              </div>

              {/* Local PC Requirements Table on Section 01 */}
              {manualTab === 'pc' && (
                <div className="overflow-x-auto border border-[#CBD2D9] dark:border-[#263038] tui-pane">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[#475569] dark:text-[#8B98A5]">
                        <th className="py-2 px-3 font-semibold">Component</th>
                        <th className="py-2 px-3 font-semibold">Local PC Requirement</th>
                        <th className="py-2 px-3 font-semibold">Role in MoneyDeck</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                      {LOCAL_PC_REQUIREMENTS.map((row) => (
                        <tr key={row.component} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                          <td className="py-2 px-3 font-semibold text-[#111820] dark:text-[#3FB950] whitespace-nowrap">
                            {row.component}
                          </td>
                          <td className="py-2 px-3 text-[#111820] dark:text-[#E6EDF3]">{row.requirement}</td>
                          <td className="py-2 px-3 text-[#475569] dark:text-[#8B98A5]">{row.purpose}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* 2x2 Key Engineering Checklist */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {activeManualSection.bullets.map((item) => (
                  <div
                    key={item.label}
                    className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] space-y-1"
                  >
                    <p className="font-bold text-[11px] text-[#111820] dark:text-[#58A6FF]">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>

              {/* Copyable Script / Configuration Block */}
              <div className="space-y-1.5">
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  {activeManualSection.snippetTitle}
                </p>
                <pre className="tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-[11px] p-4 max-h-[300px] overflow-auto console-scroll leading-relaxed">
                  {activeManualSection.snippet}
                </pre>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Local IIS & Windows Service Deployable Files */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
            Local IIS &amp; Windows PC Setup Files (Node.js + IIS Only)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => copyText(`export-${exportTab}`, activeSnippet.content)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24] whitespace-nowrap"
            >
              <Copy className="w-3 h-3" aria-hidden="true" />
              <span>{copiedKey === `export-${exportTab}` ? 'Copied' : `Copy ${activeSnippet.filename}`}</span>
            </button>
            <button
              type="button"
              onClick={() => downloadFile(activeSnippet.filename, activeSnippet.content)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 whitespace-nowrap"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>Download {activeSnippet.filename}</span>
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4">
          {/* Runtime Info Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Detected Host</p>
              <p className="font-medium text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                {systemInfo ? `${systemInfo.platform} (${systemInfo.arch})` : 'loading'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">PowerShell Bridge</p>
              <p className="font-medium text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                {systemInfo?.isWindowsHost && systemInfo.localPowerShellEnabled
                  ? 'native pwsh.exe'
                  : 'safe allowlist & bridge'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Node Runtime</p>
              <p className="font-medium text-[#111820] dark:text-[#E6EDF3] mt-0.5 tabular-nums">
                {systemInfo?.nodeVersion ?? '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Gemini Model</p>
              <p className="font-medium text-[#111820] dark:text-[#E6EDF3] mt-0.5">
                {systemInfo?.modelName ?? 'gemini-4-hydrogen'}
              </p>
            </div>
          </div>

          {/* Code Tabs for IIS & Local Node Service */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1 border-b border-[#CBD2D9] dark:border-[#263038] pb-2">
              {(
                [
                  { id: 'iis-webconfig', label: 'web.config (IIS Proxy)' },
                  { id: 'iis-setup', label: 'setup-local-iis.ps1 (Auto IIS + TLS)' },
                  { id: 'nssm-service', label: 'install-node-service.ps1 (NSSM)' },
                  { id: 'upgrade-script', label: 'upgrade-moneydeck.ps1 (Upgrade)' },
                  { id: 'ps1-launcher', label: 'start-moneydeck.ps1 (Manual)' },
                ] as Array<{ id: ExportTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setExportTab(tab.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium tui-pane border transition-colors whitespace-nowrap ${
                    exportTab === tab.id
                      ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950]'
                      : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <pre className="tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-[11px] p-4 max-h-[320px] overflow-auto console-scroll leading-relaxed">
              {activeSnippet.content}
            </pre>
          </div>
        </div>
      </section>

      {/* Consolidated Audit Ledger Pointer */}
      <div className="px-4 py-3 bg-[#F8FAFC] dark:bg-[#0B0F13] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[#475569] dark:text-[#8B98A5]">
          <strong className="text-[#111820] dark:text-[#E6EDF3]">Authoritative Audit Ledger:</strong>{' '}
          The SHA-256 hash-chained Audit Ledger ({auditEntries.length} live events), App Access Matrix, and Command Guardrails are consolidated inside{' '}
          <strong className="text-[#1E6F3C] dark:text-[#3FB950]">[15] Zero-Trust &amp; Policies</strong>.
        </span>
      </div>
        </>
      )}
    </div>
  );
}
