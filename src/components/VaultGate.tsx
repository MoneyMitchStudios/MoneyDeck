import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Cpu,
  DatabaseBackup,
  Eye,
  EyeOff,
  Gamepad2,
  HardDriveDownload,
  Lock,
  Moon,
  Radio,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Terminal,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { MoneyDeckLogo } from './MoneyDeckLogo';
import type { AuthStatus } from '../types/moneydeck';

interface VaultGateProps {
  authStatus: AuthStatus;
  darkMode?: boolean;
  onToggleTheme?: () => void;
  onAuthenticated: (token: string) => void;
}

const CAPABILITIES = [
  {
    index: '01',
    title: 'Movable 3D Command Deck & Telemetry',
    detail:
      'Interactive 3D galaxy mesh with draggable callout boxes & HUD cards, per-core CPU/RAM/GPU sensors, OS processes, and fleet orbits.',
    icon: Activity,
  },
  {
    index: '02',
    title: 'Hardware-Matched Multi-GPU Drivers & Apps',
    detail:
      'Detects integrated Intel + discrete NVIDIA/AMD GPUs and installed drivers across NVIDIA WHQL, Intel DSA, MS Catalog, WinGet, Choco & Scoop.',
    icon: HardDriveDownload,
  },
  {
    index: '03',
    title: 'Windows 10/11 Tweaker & Registry Vault',
    detail:
      'Curated privacy, debloat, and service tweaks protected by automatic .reg backups, System Restore Points, .ps1 export & 1-click undo.',
    icon: SlidersHorizontal,
  },
  {
    index: '04',
    title: 'Gaming Optimizer & Pre-Mode Rollback Vault',
    detail:
      'Competitive FPS vs. Visuals presets with automatic pre-change Registry backups, instant 1-Click Restore, .nip profiles & AMD ULPS tuning.',
    icon: Gamepad2,
  },
  {
    index: '05',
    title: 'Multi-Panel AI Audits (XHIGH) & PowerShell 7',
    detail:
      'Launch structured Security, Performance, Remediation & Compliance AI audits on every panel across Gemini, Ollama, OpenAI, and Anthropic.',
    icon: Terminal,
  },
  {
    index: '06',
    title: 'Network Server Fleet, Client Agent & Radar',
    detail:
      'Enroll LAN/remote servers with downloadable Windows/Linux Client Agent ZIPs, live heartbeats, remote commands, Wi-Fi radar & ADB bridge.',
    icon: Smartphone,
  },
  {
    index: '07',
    title: 'PC & RDP Hardening + Zero-Trust Defense',
    detail:
      'RDP port & NLA lock, Defender ASR rules, SMBv1/LLMNR shutdown, scrypt + 2FA auth, and SHA-256 hash-chained audit ledger.',
    icon: ShieldAlert,
  },
  {
    index: '08',
    title: 'Private Mode Shield & IIS HTTPS TLS',
    detail:
      'Strict loopback 127.0.0.1 binding behind Microsoft IIS HTTPS with instant redaction of IPs, MACs, SSIDs, serials & paths.',
    icon: DatabaseBackup,
  },
];

export function VaultGate({
  authStatus,
  darkMode = true,
  onToggleTheme,
  onAuthenticated,
}: VaultGateProps) {
  const { privateMode, togglePrivateMode, mIp } = usePrivacy();
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [promptTotp, setPromptTotp] = useState(Boolean(authStatus.totpRequired));
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSetup = authStatus.needsSetup;
  const requireTotp = !isSetup && (Boolean(authStatus.totpRequired) || promptTotp);

  const passphraseStrength =
    passphrase.length === 0
      ? null
      : passphrase.length < 8
        ? { label: 'Too short (min 8 chars)', pct: 25, tone: 'text-[#DC2626] dark:text-[#F85149]', bar: 'bg-[#DC2626] dark:bg-[#F85149]' }
        : passphrase.length < 14
          ? { label: 'Good local passphrase', pct: 65, tone: 'text-[#0284C7] dark:text-[#FF8A00]', bar: 'bg-[#0284C7] dark:bg-[#FF8A00]' }
          : { label: 'Strong vault passphrase', pct: 100, tone: 'text-[#0369A1] dark:text-[#3FB950]', bar: 'bg-[#0369A1] dark:bg-[#3FB950]' };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmed = passphrase.trim();
    if (isSetup) {
      if (trimmed.length < 8) {
        setError('Passphrase must be at least 8 characters long.');
        return;
      }
      if (trimmed !== confirmPassphrase.trim()) {
        setError('Passphrases do not match.');
        return;
      }
    } else if (!trimmed) {
      setError('Enter your local MoneyDeck vault passphrase.');
      return;
    }

    setSubmitting(true);
    try {
      const res = isSetup
        ? await api.setupPassphrase(trimmed)
        : await api.login(trimmed, requireTotp ? totpCode.trim() : undefined);
      onAuthenticated(res.token);
    } catch (err) {
      if (err instanceof ApiError) {
        if (
          err.data &&
          typeof err.data === 'object' &&
          (err.data as { totpRequired?: boolean }).totpRequired
        ) {
          setPromptTotp(true);
        }
        setError(err.message);
      } else {
        setError('Unable to reach the local MoneyDeck server.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#EEF2F6] dark:bg-[#0A0D0F] text-[#0F172A] dark:text-[#E6EDF3] font-mono flex flex-col justify-between p-5 sm:p-8 feldman-grid-bg">
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-4 border-b border-[#CBD5E1] dark:border-[#2C1F12] pb-3.5">
        <div className="flex items-center gap-3">
          <MoneyDeckLogo className="w-8 h-8 shrink-0" />
          <div>
            <span className="block font-display text-sm font-bold tracking-wider uppercase text-[#0F172A] dark:text-[#F5E7D6]">
              MONEYDECK
            </span>
            <span className="block text-[10px] tracking-widest uppercase text-[#0284C7] dark:text-[#FF8A00]">
              LOCAL WINDOWS COMMAND DECK
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden md:inline text-[11px] text-[#475569] dark:text-[#9E8264] tabular-nums pr-2 border-r border-[#CBD5E1] dark:border-[#2C1F12]">
            Loopback {mIp('127.0.0.1:3000')} · Microsoft IIS HTTPS
          </span>

          <button
            type="button"
            onClick={togglePrivateMode}
            aria-pressed={privateMode}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold tui-pane border transition-colors whitespace-nowrap ${
              privateMode
                ? 'border-[#0284C7] bg-[#0284C7] text-white dark:border-[#FF8A00] dark:bg-[#FF8A00]/20 dark:text-[#FF8A00]'
                : 'border-[#CBD5E1] dark:border-[#2C1F12] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#9E8264] hover:border-[#0284C7] dark:hover:border-[#FF8A00]'
            }`}
          >
            {privateMode ? (
              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{privateMode ? 'Private ON' : 'Private'}</span>
          </button>

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to Paper White Light Mode' : 'Switch to Money Dark HUD'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] bg-white dark:bg-[#101418] text-[#0F172A] dark:text-[#F5E7D6] hover:border-[#0284C7] dark:hover:border-[#FF8A00] transition-colors whitespace-nowrap"
            >
              {darkMode ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-[#FF8A00]" aria-hidden="true" />
                  <span>Paper White</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#0284C7]" aria-hidden="true" />
                  <span>Money Dark</span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="max-w-6xl w-full mx-auto my-auto py-6 lg:py-8 grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-9 items-center">
        {/* Left 7 Cols: Modern Feature Showcase */}
        <section className="lg:col-span-7 space-y-5">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#0284C7] dark:text-[#FF8A00]">
              Secured Local Workstation &amp; Windows System Suite
            </p>
            <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-[#0F172A] dark:text-[#F5E7D6] leading-snug text-balance">
              Command your Windows PC, multi-source updaters, gaming tuner, AI agents &amp; RDP security from one encrypted local vault.
            </h1>
            <p className="text-xs sm:text-[13px] text-[#475569] dark:text-[#9E8264] max-w-2xl leading-relaxed">
              MoneyDeck binds strictly to loopback <span className="font-semibold text-[#0F172A] dark:text-[#F5E7D6] tabular-nums">{mIp('127.0.0.1')}</span> behind Microsoft IIS TLS—combining real OS telemetry, WinGet/Choco/Scoop/MS Catalog updates, reversible Registry tweaks, and Zero-Trust PC hardening.
            </p>
          </div>

          {/* 8-Capability Architectural Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-[#CBD5E1] dark:border-[#2C1F12]">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.index}
                  className="bg-white/90 dark:bg-[#0E0D0B] border border-[#CBD5E1] dark:border-[#2C1F12] tui-pane p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#0F172A] dark:text-[#F5E7D6] flex items-center gap-1.5">
                      <span className="text-[11px] font-mono text-[#0284C7] dark:text-[#FF8A00] tabular-nums">
                        {cap.index}.
                      </span>
                      <span>{cap.title}</span>
                    </span>
                    <Icon
                      className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00] shrink-0"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#9E8264] leading-snug">
                    {cap.detail}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right 5 Cols: Vault Unlock / Setup Panel */}
        <section className="lg:col-span-5">
          <div className="hud-reticle bg-white dark:bg-[#0E0D0B] border border-[#CBD5E1] dark:border-[#2C1F12] tui-pane shadow-sm dark:shadow-none">
            <div className="px-5 py-3.5 border-b border-[#CBD5E1] dark:border-[#2C1F12] bg-[#F1F5F9] dark:bg-[#15110C] flex items-center justify-between">
              <div className="flex items-center gap-2">
                {isSetup ? (
                  <ShieldCheck className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
                ) : (
                  <Lock className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
                )}
                <h2 className="font-display text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F5E7D6]">
                  {isSetup ? 'Claim Local MoneyDeck Vault' : 'Unlock MoneyDeck Vault'}
                </h2>
              </div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0284C7] dark:text-[#FF8A00]">
                {requireTotp ? 'scrypt + 2FA' : 'scrypt'}
              </span>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <p className="text-xs text-[#475569] dark:text-[#9E8264] leading-relaxed">
                {isSetup
                  ? 'Initialize your local passphrase to encrypt PowerShell execution, AI provider routing, and host telemetry.'
                  : authStatus.envPasscodeActive
                    ? 'Verified directly against LOCAL_ACCESS_PASSCODE configured on your local server.'
                    : 'Enter your local MoneyDeck passphrase to launch an authenticated memory-only session.'}
              </p>

              <div>
                <label
                  htmlFor="vault-passphrase"
                  className="block text-xs font-semibold text-[#0F172A] dark:text-[#F5E7D6] mb-1.5"
                >
                  {isSetup ? 'Create Vault Passphrase' : 'Vault Passphrase'}
                </label>
                <div className="relative">
                  <input
                    id="vault-passphrase"
                    type={showPassphrase ? 'text' : 'password'}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={isSetup ? 'Minimum 8 characters' : 'Enter passphrase'}
                    autoComplete={isSetup ? 'new-password' : 'current-password'}
                    className="w-full tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] bg-[#F8FAFC] dark:bg-[#070605] px-3 py-2.5 pr-10 text-xs text-[#0F172A] dark:text-[#F5E7D6] placeholder:text-[#64748B] focus:outline-none focus:border-[#0284C7] dark:focus:border-[#FF8A00]"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassphrase((v) => !v)}
                    aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F5E7D6]"
                  >
                    {showPassphrase ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {isSetup && passphraseStrength && (
                  <div className="mt-2 space-y-1">
                    <div className="h-1 bg-[#E2E8F0] dark:bg-[#1C140D] overflow-hidden">
                      <div
                        className={`h-full transition-[width] duration-200 ${passphraseStrength.bar}`}
                        style={{ width: `${passphraseStrength.pct}%` }}
                      />
                    </div>
                    <p className={`text-[10px] font-semibold ${passphraseStrength.tone}`}>
                      {passphraseStrength.label}
                    </p>
                  </div>
                )}
              </div>

              {isSetup && (
                <div>
                  <label
                    htmlFor="vault-passphrase-confirm"
                    className="block text-xs font-semibold text-[#0F172A] dark:text-[#F5E7D6] mb-1.5"
                  >
                    Confirm Passphrase
                  </label>
                  <input
                    id="vault-passphrase-confirm"
                    type={showPassphrase ? 'text' : 'password'}
                    value={confirmPassphrase}
                    onChange={(e) => setConfirmPassphrase(e.target.value)}
                    placeholder="Re-enter passphrase"
                    autoComplete="new-password"
                    className="w-full tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] bg-[#F8FAFC] dark:bg-[#070605] px-3 py-2.5 text-xs text-[#0F172A] dark:text-[#F5E7D6] placeholder:text-[#64748B] focus:outline-none focus:border-[#0284C7] dark:focus:border-[#FF8A00]"
                    required
                  />
                </div>
              )}

              {requireTotp && (
                <div>
                  <label
                    htmlFor="vault-totp-code"
                    className="block text-xs font-semibold text-[#0F172A] dark:text-[#F5E7D6] mb-1.5"
                  >
                    6-Digit TOTP 2FA Code (Authenticator)
                  </label>
                  <input
                    id="vault-totp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    autoComplete="one-time-code"
                    className="w-full tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] bg-[#F8FAFC] dark:bg-[#070605] px-3 py-2.5 text-xs tracking-widest tabular-nums text-[#0F172A] dark:text-[#F5E7D6] placeholder:text-[#64748B] focus:outline-none focus:border-[#0284C7] dark:focus:border-[#FF8A00]"
                    required
                  />
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="text-xs text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#FECACA] dark:border-[#F85149]/50 tui-pane px-3 py-2"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#C85A00] dark:hover:bg-[#E06600] disabled:opacity-50 text-white font-semibold text-xs px-4 py-2.5 transition-colors whitespace-nowrap"
              >
                <span>
                  {submitting
                    ? 'Verifying Vault...'
                    : isSetup
                      ? 'Initialize Vault & Open MoneyDeck'
                      : 'Unlock MoneyDeck'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#2C1F12] grid grid-cols-3 gap-2 text-[10px] text-[#475569] dark:text-[#9E8264]">
                <div className="flex items-center gap-1.5">
                  <Cpu className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00] shrink-0" aria-hidden="true" />
                  <span className="truncate">RAM-Only Token</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Shield className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00] shrink-0" aria-hidden="true" />
                  <span className="truncate">Local scrypt</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Radio className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00] shrink-0" aria-hidden="true" />
                  <span className="truncate">Zero Cloud Sync</span>
                </div>
              </div>
            </form>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="max-w-6xl w-full mx-auto pt-3.5 border-t border-[#CBD5E1] dark:border-[#2C1F12] text-[11px] text-[#475569] dark:text-[#9E8264] flex flex-wrap items-center justify-between gap-2">
        <span>MoneyDeck · Local Windows Command Deck &amp; Live Telemetry</span>
        <span>Passphrase hashed locally via scrypt · Session stays in RAM</span>
      </footer>
    </div>
  );
}
