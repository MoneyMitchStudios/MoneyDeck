import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Lock,
  Monitor,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  UserX,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import type { PcHardeningPosture, RegistryBackupSnapshot } from '../types/moneydeck';

interface PcHardeningPanelProps {
  token: string;
  onRefreshAudit: () => void;
}

export function PcHardeningPanel({ token, onRefreshAudit }: PcHardeningPanelProps) {
  const toast = useToast();
  const [posture, setPosture] = useState<PcHardeningPosture | null>(null);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);

  // Editable hardening form controls
  const [rdpEnabled, setRdpEnabled] = useState(false);
  const [nlaRequired, setNlaRequired] = useState(true);
  const [rdpPort, setRdpPort] = useState(3389);
  const [syncFirewall, setSyncFirewall] = useState(true);
  const [disableSmbv1, setDisableSmbv1] = useState(true);
  const [disableLlmnr, setDisableLlmnr] = useState(true);
  const [enableDefenderRealtime, setEnableDefenderRealtime] = useState(true);
  const [selectedAsrIds, setSelectedAsrIds] = useState<string[]>([
    '9e6c4e1f-7d60-472f-ba1a-a39ef669e4b2',
    'd4f940ab-401b-4efc-aadc-ad5f3c50688a',
  ]);
  const [createRestorePoint, setCreateRestorePoint] = useState(false);

  const [lastOutcome, setLastOutcome] = useState<{
    message: string;
    snapshot: RegistryBackupSnapshot;
    script: string;
    executedOnHost: boolean;
  } | null>(null);

  const loadPosture = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getPcHardeningPosture(token);
      setPosture(res);
      setRdpEnabled(res.rdpEnabled);
      setNlaRequired(res.rdpNlaRequired);
      setRdpPort(res.rdpPort || 3389);
      setDisableSmbv1(!res.smbv1Enabled);
      setDisableLlmnr(res.llmnrDisabled);
      setEnableDefenderRealtime(res.defenderRealtime);
      const activeAsr = res.asrRules.filter((r) => r.action === 'block').map((r) => r.id);
      if (activeAsr.length > 0) setSelectedAsrIds(activeAsr);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to probe PC hardening state.');
    } finally {
      setLoading(false);
    }
  }, [token, toast]);

  useEffect(() => {
    loadPosture();
  }, [loadPosture]);

  function toggleAsrRule(id: string) {
    setSelectedAsrIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleApplyHardening(e: React.FormEvent) {
    e.preventDefault();
    if (applying) return;
    if (!Number.isInteger(rdpPort) || rdpPort < 1024 || rdpPort > 65535) {
      toast.error('RDP TCP port must be between 1024 and 65535.');
      return;
    }
    setApplying(true);
    try {
      const res = await api.applyPcHardening(token, {
        rdpEnabled,
        nlaRequired,
        port: rdpPort,
        syncFirewall,
        disableSmbv1,
        disableLlmnr,
        enableDefenderRealtime,
        enableAsrRuleIds: selectedAsrIds,
        createRestorePoint,
      });
      setLastOutcome({
        message: res.message,
        snapshot: res.snapshot,
        script: res.script,
        executedOnHost: res.executedOnHost,
      });
      onRefreshAudit();
      toast.success(
        res.executedOnHost
          ? `Hardening applied (Backup ${res.snapshot.id})`
          : `Backup ${res.snapshot.id} saved & PowerShell hardening script generated`
      );
      await loadPosture();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to apply hardening changes.');
    } finally {
      setApplying(false);
    }
  }

  async function handleLogoffSession(sessionId: number) {
    try {
      const res = await api.logoffRdpSession(token, sessionId);
      toast.info(res.message);
      onRefreshAudit();
      await loadPosture();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to disconnect session.');
    }
  }

  function handleCopyScript() {
    if (!lastOutcome?.script) return;
    navigator.clipboard?.writeText(lastOutcome.script).then(
      () => toast.success('Hardening PowerShell script copied to clipboard.'),
      () => toast.error('Clipboard copy unavailable.')
    );
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Header Summary Strip */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              PC Endpoint Hardening &amp; Remote Desktop (RDP) Manager
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#8B98A5] mt-0.5">
              {posture
                ? `${posture.platform === 'win32' ? 'Windows Host' : 'Preview Bridge'} · ${
                    posture.isElevated ? 'Administrator Elevated' : 'Standard Context'
                  } · BitLocker: ${posture.bitLockerStatus}`
                : 'Inspecting Windows RDP, SMBv1, LLMNR, Firewall, and Defender ASR state...'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {posture && (
              <div className="text-right tabular-nums">
                <span className="block text-[10px] uppercase tracking-wider text-[#64748B] dark:text-[#8B98A5]">
                  Hardening Index
                </span>
                <span
                  className={`font-display text-base font-bold ${
                    posture.hardeningScore >= 85
                      ? 'text-[#16A34A] dark:text-[#3FB950]'
                      : posture.hardeningScore >= 65
                        ? 'text-[#D97706] dark:text-[#FF8A00]'
                        : 'text-[#DC2626] dark:text-[#F85149]'
                  }`}
                >
                  {posture.hardeningScore}/100
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={loadPosture}
              disabled={loading}
              aria-label="Refresh PC Hardening Posture"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#FF8A00] whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Re-Scan Host</span>
            </button>
          </div>
        </div>
      </section>

      <form onSubmit={handleApplyHardening} className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Left Column: Remote Desktop (RDP) Governance */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#263038] pb-2">
            <div className="flex items-center gap-2">
              <Monitor className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                Remote Desktop (RDP) Access &amp; Firewall Sync
              </h3>
            </div>
            <span className="text-[11px] tabular-nums text-[#475569] dark:text-[#8B98A5]">
              {rdpEnabled ? 'Enabled · NLA Guarded' : 'Disabled · Hardened'}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-start justify-between gap-3 p-2.5 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] cursor-pointer">
              <div>
                <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] block">
                  Enable Remote Desktop Connections (fDenyTSConnections = {rdpEnabled ? '0' : '1'})
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Disable entirely if you only administer this machine locally or via MoneyDeck.
                </span>
              </div>
              <input
                type="checkbox"
                checked={rdpEnabled}
                onChange={(e) => setRdpEnabled(e.target.checked)}
                className="mt-1 w-4 h-4 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
            </label>

            <label className="flex items-start justify-between gap-3 p-2.5 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] cursor-pointer">
              <div>
                <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] block">
                  Enforce Network Level Authentication (UserAuthentication = 1)
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Forces CredSSP authentication prior to full RDP session resource allocation.
                </span>
              </div>
              <input
                type="checkbox"
                checked={nlaRequired}
                onChange={(e) => setNlaRequired(e.target.checked)}
                className="mt-1 w-4 h-4 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                  Listening TCP Port (Default 3389 · Custom Recommended)
                </span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={rdpPort}
                  onChange={(e) => setRdpPort(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#07090B] tabular-nums"
                />
              </label>

              <label className="flex items-center gap-2.5 px-3 py-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] cursor-pointer mt-4 sm:mt-0">
                <input
                  type="checkbox"
                  checked={syncFirewall}
                  onChange={(e) => setSyncFirewall(e.target.checked)}
                  className="w-4 h-4 accent-[#0284C7] dark:accent-[#FF8A00]"
                />
                <span className="text-[11px] text-[#0F172A] dark:text-[#E6EDF3]">
                  Auto-sync Windows Firewall TCP/UDP rules
                </span>
              </label>
            </div>
          </div>

          {/* Active Sessions List */}
          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#263038] space-y-2">
            <p className="text-[11px] font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
              Active Interactive &amp; RDP Sessions (qwinsta)
            </p>
            {posture && posture.rdpActiveSessions.length > 0 ? (
              <div className="divide-y divide-[#E2E8F0] dark:divide-[#263038] border border-[#E2E8F0] dark:border-[#263038]">
                {posture.rdpActiveSessions.map((sess) => (
                  <div
                    key={`${sess.id}-${sess.sessionName}`}
                    className="flex items-center justify-between px-3 py-2 text-[11px] tabular-nums"
                  >
                    <div>
                      <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                        {sess.sessionName}
                      </span>{' '}
                      · {sess.username} · ID {sess.id} · {sess.state}
                    </div>
                    {sess.id > 0 && (
                      <button
                        type="button"
                        onClick={() => handleLogoffSession(sess.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold border border-[#FCA5A5] dark:border-[#F85149]/60 text-[#DC2626] dark:text-[#F85149] hover:bg-[#FEF2F2] dark:hover:bg-[#F85149]/15"
                      >
                        <UserX className="w-3 h-3" />
                        <span>Logoff</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                No external RDP sessions detected ({posture?.platform === 'win32' ? 'none active' : 'run on Windows host to enumerate live qwinsta sessions'}).
              </p>
            )}
          </div>
        </section>

        {/* Right Column: Network Protocols & Defender ASR */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#263038] pb-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#16A34A] dark:text-[#3FB950]" aria-hidden="true" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                Protocol Hardening &amp; Defender Attack Surface Reduction (ASR)
              </h3>
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-start justify-between gap-3 p-2.5 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] cursor-pointer">
              <div>
                <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] block">
                  Disable Legacy SMBv1 Protocol
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Removes SMBv1 feature &amp; server support (blocks EternalBlue / WannaCry vectors).
                </span>
              </div>
              <input
                type="checkbox"
                checked={disableSmbv1}
                onChange={(e) => setDisableSmbv1(e.target.checked)}
                className="mt-1 w-4 h-4 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
            </label>

            <label className="flex items-start justify-between gap-3 p-2.5 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] cursor-pointer">
              <div>
                <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] block">
                  Disable LLMNR Multicast Resolution (EnableMulticast = 0)
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Stops Responder / NTLM credential relay spoofing on shared LAN/Wi-Fi subnets.
                </span>
              </div>
              <input
                type="checkbox"
                checked={disableLlmnr}
                onChange={(e) => setDisableLlmnr(e.target.checked)}
                className="mt-1 w-4 h-4 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
            </label>

            <label className="flex items-start justify-between gap-3 p-2.5 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] cursor-pointer">
              <div>
                <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] block">
                  Enforce Windows Defender Real-Time &amp; High Cloud Block
                </span>
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Locks RealtimeMonitoring, BehaviorMonitoring, and CloudBlockLevel=2.
                </span>
              </div>
              <input
                type="checkbox"
                checked={enableDefenderRealtime}
                onChange={(e) => setEnableDefenderRealtime(e.target.checked)}
                className="mt-1 w-4 h-4 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#263038] space-y-2">
            <p className="text-[11px] font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
              Microsoft Defender ASR Rules (Block Mode)
            </p>
            <div className="space-y-1.5">
              {(posture?.asrRules ?? []).map((rule) => {
                const checked = selectedAsrIds.includes(rule.id);
                return (
                  <label
                    key={rule.id}
                    className="flex items-start gap-2.5 p-2 border border-[#E2E8F0] dark:border-[#263038] text-[11px] cursor-pointer hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAsrRule(rule.id)}
                      className="mt-0.5 w-3.5 h-3.5 accent-[#0284C7] dark:accent-[#FF8A00]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                          {rule.name}
                        </span>
                        <span className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                          {rule.action === 'block' ? 'Active Block' : 'Ready'}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                        {rule.description} · GUID {rule.id.slice(0, 8)}...
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#263038] flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-[11px] text-[#475569] dark:text-[#8B98A5] cursor-pointer">
              <input
                type="checkbox"
                checked={createRestorePoint}
                onChange={(e) => setCreateRestorePoint(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
              <span>Create Windows Restore Point + Auto .reg Backup</span>
            </label>

            <button
              type="submit"
              disabled={applying}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{applying ? 'Applying & Backing Up...' : 'Apply PC & RDP Hardening'}</span>
            </button>
          </div>
        </section>
      </form>

      {lastOutcome && (
        <section className="bg-white dark:bg-[#101418] border border-[#38BDF8] dark:border-[#FF8A00] tui-pane p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {lastOutcome.executedOnHost ? (
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] dark:text-[#3FB950]" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-[#D97706] dark:text-[#FF8A00]" />
              )}
              <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                {lastOutcome.message}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopyScript}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
            >
              <Copy className="w-3 h-3" />
              <span>Copy PowerShell Script</span>
            </button>
          </div>
          <div className="text-[11px] text-[#475569] dark:text-[#8B98A5] flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 shrink-0" />
            <span>
              Pre-Change Snapshot: {lastOutcome.snapshot.id} · Hives:{' '}
              {lastOutcome.snapshot.hives.join(', ')}
            </span>
          </div>
          <pre className="p-2.5 bg-[#F8FAFC] dark:bg-[#07090B] border border-[#CBD5E1] dark:border-[#263038] text-[11px] overflow-x-auto console-scroll">
            {lastOutcome.script}
          </pre>
        </section>
      )}
    </div>
  );
}
