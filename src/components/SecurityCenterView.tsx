import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Download,
  FlaskConical,
  Lock,
  Play,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { AppAccessView } from './AppAccessView';
import { PcHardeningPanel } from './PcHardeningPanel';
import { ZeroTrustSecurityPanel } from './ZeroTrustSecurityPanel';
import type {
  AppPermission,
  AuditArchiveSummary,
  AuditEntry,
  DeckSettings,
  ExecutionMode,
  ExfiltrationScanResult,
  PolicyEvaluation,
} from '../types/moneydeck';

export type SecuritySubTab =
  | 'zero-trust'
  | 'pc-hardening'
  | 'app-access'
  | 'audit-ledger'
  | 'command-rules';

interface SecurityCenterViewProps {
  token: string;
  initialTab?: SecuritySubTab;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  settings: DeckSettings;
  auditEntries: AuditEntry[];
  onPoliciesUpdated: (mode: ExecutionMode, apps: AppPermission[]) => void;
  onSettingsUpdated: (settings: DeckSettings) => void;
  onRefreshAudit: () => void;
}

const DECISION_LABELS: Record<AuditEntry['decision'], string> = {
  executed: 'Executed',
  'approved-and-executed': 'Approved & Run',
  blocked: 'Blocked',
  'agent-query': 'Agent Query',
};

const DECISION_TONES: Record<AuditEntry['decision'], string> = {
  executed: 'text-[#1E6F3C] dark:text-[#3FB950]',
  'approved-and-executed': 'text-[#B45309] dark:text-[#D29922]',
  blocked: 'text-[#B91C1C] dark:text-[#F85149]',
  'agent-query': 'text-[#1D4ED8] dark:text-[#58A6FF]',
};

export function SecurityCenterView({
  token,
  initialTab = 'zero-trust',
  executionMode,
  apps,
  settings,
  auditEntries,
  onPoliciesUpdated,
  onSettingsUpdated,
  onRefreshAudit,
}: SecurityCenterViewProps) {
  const { mText } = usePrivacy();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<SecuritySubTab>(initialTab);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | AuditEntry['decision']>('all');
  const [clearingAudit, setClearingAudit] = useState(false);

  // Dry-Run Policy Simulator state
  const [dryRunCommand, setDryRunCommand] = useState('git status');
  const [dryRunRunning, setDryRunRunning] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<{
    evaluation: PolicyEvaluation;
    exfiltration: ExfiltrationScanResult;
  } | null>(null);

  // Monthly JSONL Audit Archives state
  const [archives, setArchives] = useState<AuditArchiveSummary[]>([]);
  const [selectedArchiveMonth, setSelectedArchiveMonth] = useState<string>('live');
  const [archiveEntries, setArchiveEntries] = useState<AuditEntry[]>([]);
  const [loadingArchive, setLoadingArchive] = useState(false);

  // Custom Denylist / Allowlist & Vault Auto-Lock quick form
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(settings.autoLockMinutes);
  const [commandTimeoutSec, setCommandTimeoutSec] = useState<number>(settings.commandTimeoutSec);
  const [denylistText, setDenylistText] = useState<string>(settings.customDenylist.join('\n'));
  const [allowlistText, setAllowlistText] = useState<string>(settings.customAllowlist.join('\n'));
  const [savingRules, setSavingRules] = useState(false);
  const [rulesNotice, setRulesNotice] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setAutoLockMinutes(settings.autoLockMinutes);
    setCommandTimeoutSec(settings.commandTimeoutSec);
    setDenylistText(settings.customDenylist.join('\n'));
    setAllowlistText(settings.customAllowlist.join('\n'));
  }, [settings]);

  const loadArchives = useCallback(async () => {
    try {
      const res = await api.getAuditArchives(token);
      setArchives(res.archives ?? []);
    } catch {
      // Non-fatal
    }
  }, [token]);

  useEffect(() => {
    if (activeTab === 'audit-ledger') {
      loadArchives();
    }
  }, [activeTab, loadArchives]);

  async function handleSelectArchiveMonth(month: string) {
    setSelectedArchiveMonth(month);
    if (month === 'live') {
      setArchiveEntries([]);
      return;
    }
    setLoadingArchive(true);
    try {
      const res = await api.getAuditArchiveEntries(token, month);
      setArchiveEntries(res.entries ?? []);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to load monthly archive.');
      setSelectedArchiveMonth('live');
    } finally {
      setLoadingArchive(false);
    }
  }

  async function handleDownloadMonthlyArchive(month: string) {
    try {
      const blob = await api.downloadAuditArchive(token, month);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit-${month}.jsonl`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded audit-${month}.jsonl`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Archive download failed.');
    }
  }

  async function handleRunPolicyDryRun(e: React.FormEvent) {
    e.preventDefault();
    if (!dryRunCommand.trim() || dryRunRunning) return;
    setDryRunRunning(true);
    try {
      const res = await api.dryRunPolicy(token, dryRunCommand.trim());
      setDryRunResult(res);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Policy dry-run failed.');
    } finally {
      setDryRunRunning(false);
    }
  }

  const activeAuditSource = selectedArchiveMonth === 'live' ? auditEntries : archiveEntries;

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeAuditSource.filter((entry) => {
      if (filter !== 'all' && entry.decision !== filter) return false;
      if (!q) return true;
      return (
        entry.command.toLowerCase().includes(q) ||
        entry.actor.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q)
      );
    });
  }, [activeAuditSource, search, filter]);

  async function handleExportAudit(format: 'csv' | 'json') {
    try {
      const blob = await api.downloadAuditExport(token, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moneydeck-audit-log.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore export error
    }
  }

  async function handleClearAudit() {
    if (clearingAudit || auditEntries.length === 0) return;
    setClearingAudit(true);
    try {
      await api.clearAuditLog(token);
      onRefreshAudit();
    } finally {
      setClearingAudit(false);
    }
  }

  async function handleSaveCommandGuardrails(e: React.FormEvent) {
    e.preventDefault();
    setSavingRules(true);
    setRulesNotice(null);
    try {
      const allowedAutoLock: Array<DeckSettings['autoLockMinutes']> = [0, 5, 15, 60];
      const normalizedLock = allowedAutoLock.includes(
        Number(autoLockMinutes) as DeckSettings['autoLockMinutes']
      )
        ? (Number(autoLockMinutes) as DeckSettings['autoLockMinutes'])
        : 0;
      const nextSettings: DeckSettings = {
        ...settings,
        autoLockMinutes: normalizedLock,
        commandTimeoutSec: Math.max(5, Math.min(300, Number(commandTimeoutSec) || 30)),
        customDenylist: denylistText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        customAllowlist: allowlistText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      const res = await api.saveSettings(token, nextSettings);
      onSettingsUpdated(res.settings);
      setRulesNotice('Vault auto-lock, execution timeout, and custom command allowlist/denylist rules saved.');
    } catch {
      setRulesNotice('Failed to save command guardrails.');
    } finally {
      setSavingRules(false);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Security Category Sub-Navigation Bar */}
      <div
        role="tablist"
        aria-label="Security Center sections"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center gap-1.5"
      >
        {(
          [
            { id: 'zero-trust', label: 'Zero-Trust Fortress & DLP', icon: ShieldAlert },
            { id: 'pc-hardening', label: 'PC Hardening & RDP Manager', icon: Lock },
            { id: 'app-access', label: `App Access & Policies (${apps.length})`, icon: Shield },
            { id: 'command-rules', label: 'Command Allow/Denylist & Auto-Lock', icon: Lock },
            { id: 'audit-ledger', label: `SHA-256 Audit Ledger (${auditEntries.length})`, icon: Search },
          ] as Array<{
            id: SecuritySubTab;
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
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'zero-trust' && (
        <ZeroTrustSecurityPanel
          token={token}
          executionMode={executionMode}
          apps={apps}
          onPoliciesUpdated={onPoliciesUpdated}
          onRefreshAudit={onRefreshAudit}
        />
      )}

      {activeTab === 'pc-hardening' && (
        <PcHardeningPanel token={token} onRefreshAudit={onRefreshAudit} />
      )}

      {activeTab === 'app-access' && (
        <div className="space-y-4">
          {/* Dry-Run Policy Simulator */}
          <form
            onSubmit={handleRunPolicyDryRun}
            className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-3.5 h-3.5 text-[#FF8A00]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    Dry-Run Policy &amp; Exfiltration Simulator
                  </h2>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    Test any command against current Execution Mode ({executionMode}), App Access Matrix, custom allow/denylist, and Exfiltration Guard without executing it.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="policy-dry-run-input" className="sr-only">
                  Command to simulate against policy engine
                </label>
                <input
                  id="policy-dry-run-input"
                  type="text"
                  value={dryRunCommand}
                  onChange={(e) => setDryRunCommand(e.target.value)}
                  placeholder="e.g. docker ps  or  Remove-Item -Recurse -Force C:\Windows"
                  className="flex-1 min-w-[240px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={dryRunRunning || !dryRunCommand.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] text-[#FFF7ED] disabled:opacity-45 whitespace-nowrap"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>{dryRunRunning ? 'Simulating...' : 'Simulate Policy'}</span>
                </button>
              </div>

              {dryRunResult && (
                <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={`px-2 py-0.5 font-bold uppercase tui-pane border ${
                        dryRunResult.evaluation.decision === 'allow'
                          ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                          : dryRunResult.evaluation.decision === 'require-approval'
                            ? 'border-[#D29922] text-[#B45309] dark:text-[#D29922] bg-[#FFFBEB] dark:bg-[#231B0B]'
                            : 'border-[#F85149] text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215]'
                      }`}
                    >
                      Decision: {dryRunResult.evaluation.decision}
                    </span>
                    <span className="px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038]">
                      Risk Tier: <strong>{dryRunResult.evaluation.riskTier}</strong>
                    </span>
                    <span className="px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038]">
                      Matched App:{' '}
                      <strong>{dryRunResult.evaluation.matchedAppName ?? 'None (Unregistered)'}</strong>
                    </span>
                    <span
                      className={`px-2 py-0.5 tui-pane border ${
                        dryRunResult.exfiltration.status === 'clean'
                          ? 'border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                          : 'border-[#F85149]/60 text-[#B91C1C] dark:text-[#F85149]'
                      }`}
                    >
                      Exfil Scan: {dryRunResult.exfiltration.status.toUpperCase()} ({dryRunResult.exfiltration.score}/100)
                    </span>
                  </div>

                  {dryRunResult.evaluation.reasons.length > 0 && (
                    <ul className="list-disc list-inside text-[11px] text-[#475569] dark:text-[#8B98A5] space-y-0.5">
                      {dryRunResult.evaluation.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  )}

                  {dryRunResult.exfiltration.findings.length > 0 && (
                    <ul className="list-disc list-inside text-[11px] text-[#B91C1C] dark:text-[#F85149] space-y-0.5">
                      {dryRunResult.exfiltration.findings.map((f, i) => (
                        <li key={i}>Exfiltration Alert: {f}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </form>

          <AppAccessView
            token={token}
            executionMode={executionMode}
            apps={apps}
            onPoliciesUpdated={onPoliciesUpdated}
          />
        </div>
      )}

      {activeTab === 'command-rules' && (
        <form
          onSubmit={handleSaveCommandGuardrails}
          className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
        >
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Vault Auto-Lock, Process Timeout &amp; Custom Command Allowlist / Denylist
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Define custom substring patterns that are unconditionally blocked or pre-approved in Safe Allowlist mode.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingRules}
              className="px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 disabled:opacity-50"
            >
              {savingRules ? 'Saving...' : 'Save Security Rules'}
            </button>
          </div>

          <div className="p-4 space-y-4 text-xs">
            {rulesNotice && (
              <div
                role="status"
                className="px-3 py-2 tui-pane border border-[#3FB950]/50 bg-[#ECFDF5] dark:bg-[#0F2417] text-[#1E6F3C] dark:text-[#3FB950]"
              >
                {rulesNotice}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Idle Vault Auto-Lock (Minutes · 0 = disabled)
                </span>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={autoLockMinutes}
                  onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Max Command Execution Timeout (Seconds · 5–300)
                </span>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={commandTimeoutSec}
                  onChange={(e) => setCommandTimeoutSec(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#B91C1C] dark:text-[#F85149]">
                  Custom Command Denylist (1 pattern per line — always blocked)
                </span>
                <textarea
                  rows={5}
                  value={denylistText}
                  onChange={(e) => setDenylistText(e.target.value)}
                  placeholder="format-volume&#10;cipher /w&#10;Remove-Item -Recurse -Force C:\"
                  className="w-full px-2.5 py-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] font-mono text-[11px]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#1E6F3C] dark:text-[#3FB950]">
                  Custom Safe Allowlist Prefixes (1 command prefix per line)
                </span>
                <textarea
                  rows={5}
                  value={allowlistText}
                  onChange={(e) => setAllowlistText(e.target.value)}
                  placeholder="git status&#10;Get-Volume&#10;Get-Service"
                  className="w-full px-2.5 py-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] font-mono text-[11px]"
                />
              </label>
            </div>
          </div>
        </form>
      )}

      {activeTab === 'audit-ledger' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Cryptographic SHA-256 Execution &amp; Security Audit Ledger
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                {auditEntries.length} hash-chained events recorded
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-52">
                <Search
                  className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <label htmlFor="sec-audit-search-input" className="sr-only">
                  Search audit log
                </label>
                <input
                  id="sec-audit-search-input"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter commands..."
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] pl-8 pr-2.5 py-1 text-[11px]"
                />
              </div>

              <div className="flex items-center border border-[#CBD2D9] dark:border-[#263038] bg-[#F4F5F2] dark:bg-[#0A0D0F] tui-pane">
                {(['all', 'executed', 'approved-and-executed', 'blocked', 'agent-query'] as const).map(
                  (item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setFilter(item)}
                      className={`px-2 py-1 text-[11px] whitespace-nowrap shrink-0 border-r last:border-r-0 border-[#CBD2D9] dark:border-[#263038] ${
                        filter === item
                          ? 'bg-[#111820] text-white dark:bg-[#238636] dark:text-white font-semibold'
                          : 'text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                      }`}
                    >
                      {item === 'all' ? 'All' : DECISION_LABELS[item]}
                    </button>
                  )
                )}
              </div>

              <button
                type="button"
                onClick={() => handleExportAudit('csv')}
                disabled={auditEntries.length === 0}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] disabled:opacity-45 whitespace-nowrap"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>CSV</span>
              </button>

              <button
                type="button"
                onClick={() => handleExportAudit('json')}
                disabled={auditEntries.length === 0}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] disabled:opacity-45 whitespace-nowrap"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>JSON</span>
              </button>

              <button
                type="button"
                onClick={handleClearAudit}
                disabled={clearingAudit || auditEntries.length === 0 || selectedArchiveMonth !== 'live'}
                aria-label="Clear audit ledger"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#64748B] dark:text-[#8B98A5] hover:border-[#F85149] hover:text-[#B91C1C] dark:hover:text-[#F85149] disabled:opacity-45 whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onRefreshAudit();
                  loadArchives();
                }}
                aria-label="Refresh audit log"
                className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Monthly JSONL Archive Bar */}
          <div className="px-4 py-2 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <Archive className="w-3.5 h-3.5 text-[#58A6FF] shrink-0" aria-hidden="true" />
              <span className="font-semibold text-[#475569] dark:text-[#8B98A5]">
                Ledger Source (Monthly JSONL Archives):
              </span>
              <button
                type="button"
                onClick={() => handleSelectArchiveMonth('live')}
                className={`px-2 py-0.5 tui-pane border transition-colors ${
                  selectedArchiveMonth === 'live'
                    ? 'border-[#1E6F3C] dark:border-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417] text-[#1E6F3C] dark:text-[#3FB950] font-semibold'
                    : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                }`}
              >
                Live Ledger ({auditEntries.length})
              </button>
              {archives.map((arch) => (
                <button
                  key={arch.month}
                  type="button"
                  onClick={() => handleSelectArchiveMonth(arch.month)}
                  className={`px-2 py-0.5 tui-pane border transition-colors tabular-nums ${
                    selectedArchiveMonth === arch.month
                      ? 'border-[#FF8A00] bg-[#FFFBEB] dark:bg-[#140F0A] text-[#B45309] dark:text-[#FF8A00] font-semibold'
                      : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                  }`}
                >
                  {arch.month} ({arch.entryCount})
                </button>
              ))}
              {archives.length === 0 && (
                <span className="text-[#64748B] dark:text-[#8B98A5]">
                  (Archives auto-rotate into logs/audit-YYYY-MM.jsonl)
                </span>
              )}
            </div>

            {selectedArchiveMonth !== 'live' && (
              <button
                type="button"
                onClick={() => handleDownloadMonthlyArchive(selectedArchiveMonth)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 tui-pane border border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF] font-semibold whitespace-nowrap"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                <span>Download audit-{selectedArchiveMonth}.jsonl</span>
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#CBD2D9] dark:border-[#263038] text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5] bg-[#F8FAFC] dark:bg-[#0B0F13]">
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-3">Actor</th>
                  <th className="py-2.5 px-3">Command / Action</th>
                  <th className="py-2.5 px-3">Decision</th>
                  <th className="py-2.5 px-4 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038] text-xs">
                {loadingArchive ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                      Loading archived JSONL entries for {selectedArchiveMonth}...
                    </td>
                  </tr>
                ) : filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                      No audit entries match the current filter. Run a command or query an AI model in the Workbench to populate the SHA-256 ledger.
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                      <td className="py-2.5 px-4 text-[#64748B] dark:text-[#8B98A5] tabular-nums whitespace-nowrap">
                        {new Date(entry.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[#111820] dark:text-[#E6EDF3] whitespace-nowrap">
                        {mText(entry.actor)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-[#111820] dark:text-[#E6EDF3] break-all">
                          {mText(entry.command)}
                        </div>
                        <div className="text-[11px] text-[#64748B] dark:text-[#8B98A5] mt-0.5">
                          {entry.riskTier}
                          {entry.matchedAppName ? ` · ${entry.matchedAppName}` : ''} · {mText(entry.summary)}
                          {entry.entryHash && (
                            <span className="ml-2 text-[10px] text-[#58A6FF] font-mono">
                              [sha256:{entry.entryHash.slice(0, 12)}]
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 font-semibold whitespace-nowrap ${DECISION_TONES[entry.decision]}`}
                      >
                        {DECISION_LABELS[entry.decision]}
                      </td>
                      <td className="py-2.5 px-4 text-right text-[#64748B] dark:text-[#8B98A5] tabular-nums whitespace-nowrap">
                        {entry.durationMs} ms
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
