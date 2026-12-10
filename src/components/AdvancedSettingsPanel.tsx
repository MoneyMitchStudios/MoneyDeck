import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  Download,
  KeyRound,
  Save,
  Shield,
  Sliders,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { computeLineDiff, type DiffSummary } from '../lib/textDiff';
import { useToast } from '../lib/ToastContext';
import type {
  AiUsageTelemetry,
  ApiConnectionConfig,
  AutoLockMinutes,
  DeckSettings,
  ReasoningPreset,
} from '../types/moneydeck';

interface AdvancedSettingsPanelProps {
  token: string;
  settings: DeckSettings;
  aiUsage: AiUsageTelemetry | null;
  connections: ApiConnectionConfig[];
  onSettingsUpdated: (settings: DeckSettings) => void;
  onBackupRestored: () => void;
}

export function AdvancedSettingsPanel({
  token,
  settings,
  aiUsage,
  connections,
  onSettingsUpdated,
  onBackupRestored,
}: AdvancedSettingsPanelProps) {
  const toast = useToast();
  const [draft, setDraft] = useState<DeckSettings>(settings);
  const [denylistText, setDenylistText] = useState(settings.customDenylist.join('\n'));
  const [allowlistText, setAllowlistText] = useState(settings.customAllowlist.join('\n'));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Backup Restore Diff Preview state
  const [pendingRestore, setPendingRestore] = useState<{
    filename: string;
    payload: Record<string, unknown>;
    diff: DiffSummary;
    summaryLine: string;
  } | null>(null);
  const [applyingRestore, setApplyingRestore] = useState(false);

  useEffect(() => {
    setDraft(settings);
    setDenylistText(settings.customDenylist.join('\n'));
    setAllowlistText(settings.customAllowlist.join('\n'));
  }, [settings]);

  // Passphrase change state
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [changingPass, setChangingPass] = useState(false);
  const [passNotice, setPassNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const payload: DeckSettings = {
        ...draft,
        customDenylist: denylistText
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        customAllowlist: allowlistText
          .split(/[\r\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
      const res = await api.saveSettings(token, payload);
      setDraft(res.settings);
      setDenylistText(res.settings.customDenylist.join('\n'));
      setAllowlistText(res.settings.customAllowlist.join('\n'));
      onSettingsUpdated(res.settings);
      setNotice({ tone: 'ok', text: 'Advanced settings saved and applied immediately.' });
    } catch (err) {
      setNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to save settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassphrase(e: React.FormEvent) {
    e.preventDefault();
    setPassNotice(null);
    if (newPass.trim().length < 8) {
      setPassNotice({ tone: 'err', text: 'New passphrase must be at least 8 characters.' });
      return;
    }
    if (newPass !== confirmPass) {
      setPassNotice({ tone: 'err', text: 'New passphrase and confirmation do not match.' });
      return;
    }
    setChangingPass(true);
    try {
      await api.changePassphrase(token, currentPass, newPass);
      setCurrentPass('');
      setNewPass('');
      setConfirmPass('');
      setPassNotice({ tone: 'ok', text: 'Vault passphrase rotated successfully.' });
    } catch (err) {
      setPassNotice({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Passphrase update failed.',
      });
    } finally {
      setChangingPass(false);
    }
  }

  function toggleFailoverConnection(id: string) {
    setDraft((prev) => {
      const exists = prev.ai.failoverConnectionIds.includes(id);
      return {
        ...prev,
        ai: {
          ...prev.ai,
          failoverConnectionIds: exists
            ? prev.ai.failoverConnectionIds.filter((c) => c !== id)
            : [...prev.ai.failoverConnectionIds, id],
        },
      };
    });
  }

  async function handleExportBackup() {
    setNotice(null);
    try {
      const blob = await api.downloadSettingsBackup(token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moneydeck-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotice({ tone: 'ok', text: 'JSON configuration backup downloaded (credentials excluded).' });
    } catch {
      setNotice({ tone: 'err', text: 'Unable to export backup JSON.' });
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(null);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Backup JSON must be an object.');
      }
      const incomingSettings =
        parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
      const beforeStr = JSON.stringify(settings, null, 2);
      const afterStr = JSON.stringify(incomingSettings, null, 2);
      const diff = computeLineDiff(beforeStr, afterStr);

      const counts: string[] = [];
      if (Array.isArray(parsed.agents)) counts.push(`${parsed.agents.length} agents`);
      if (Array.isArray(parsed.scripts)) counts.push(`${parsed.scripts.length} macros`);
      if (Array.isArray(parsed.jobs)) counts.push(`${parsed.jobs.length} jobs`);
      if (Array.isArray(parsed.connections)) counts.push(`${parsed.connections.length} connections`);

      setPendingRestore({
        filename: file.name,
        payload: parsed,
        diff,
        summaryLine: counts.length > 0 ? counts.join(' · ') : 'Preferences & policy settings',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON backup file.';
      setNotice({ tone: 'err', text: msg });
      toast.error(msg);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleConfirmRestore() {
    if (!pendingRestore || applyingRestore) return;
    setApplyingRestore(true);
    setNotice(null);
    try {
      const res = await api.restoreSettingsBackup(token, pendingRestore.payload);
      setDraft(res.settings);
      setDenylistText(res.settings.customDenylist.join('\n'));
      setAllowlistText(res.settings.customAllowlist.join('\n'));
      onSettingsUpdated(res.settings);
      onBackupRestored();
      setPendingRestore(null);
      const msg = 'Configuration backup restored (macros, jobs, agents, and preferences updated).';
      setNotice({ tone: 'ok', text: msg });
      toast.success(msg);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Backup restore failed.';
      setNotice({ tone: 'err', text: msg });
      toast.error(msg);
    } finally {
      setApplyingRestore(false);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      <form onSubmit={handleSaveSettings} className="space-y-4">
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

        {/* 1. Security & Policy Rules */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Shield className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Security, Session &amp; Custom Command Policy
              </h2>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              <span>{saving ? 'Saving...' : 'Save All Settings'}</span>
            </button>
          </div>

          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label htmlFor="set-autolock" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Auto-Lock Idle Timeout
                </label>
                <select
                  id="set-autolock"
                  value={draft.autoLockMinutes}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      autoLockMinutes: Number(e.target.value) as AutoLockMinutes,
                    }))
                  }
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  <option value={5}>Lock after 5 minutes idle</option>
                  <option value={15}>Lock after 15 minutes idle</option>
                  <option value={60}>Lock after 1 hour idle</option>
                  <option value={0}>Never auto-lock</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="set-timeout" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Command Timeout (10–120 sec)
                </label>
                <input
                  id="set-timeout"
                  type="number"
                  min={10}
                  max={120}
                  value={draft.commandTimeoutSec}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, commandTimeoutSec: Number(e.target.value) || 30 }))
                  }
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="set-fontsize" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Terminal Font Size &amp; Wrap
                </label>
                <div className="flex items-center gap-2">
                  <select
                    id="set-fontsize"
                    value={draft.terminal.fontSizePx}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        terminal: {
                          ...p.terminal,
                          fontSizePx: Number(e.target.value) as 11 | 12 | 13 | 14,
                        },
                      }))
                    }
                    className="flex-1 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  >
                    <option value={11}>11px (Compact)</option>
                    <option value={12}>12px (Default)</option>
                    <option value={13}>13px (Comfortable)</option>
                    <option value={14}>14px (Large)</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={draft.terminal.lineWrap}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          terminal: { ...p.terminal, lineWrap: e.target.checked },
                        }))
                      }
                      className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                    />
                    <span>Wrap</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label htmlFor="set-denylist" className="block text-[11px] font-semibold text-[#B91C1C] dark:text-[#F85149]">
                  Custom Denylist Patterns (One per line — always blocked)
                </label>
                <textarea
                  id="set-denylist"
                  rows={3}
                  value={denylistText}
                  onChange={(e) => setDenylistText(e.target.value)}
                  placeholder="reg delete&#10;diskpart&#10;cipher /w"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-2 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="set-allowlist" className="block text-[11px] font-semibold text-[#1E6F3C] dark:text-[#3FB950]">
                  Custom Allowlist Command Heads (Safe-Allowlist bypass)
                </label>
                <textarea
                  id="set-allowlist"
                  rows={3}
                  value={allowlistText}
                  onChange={(e) => setAllowlistText(e.target.value)}
                  placeholder="my-status-cli&#10;get-netadapter"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-2 text-xs"
                />
              </div>
            </div>
          </div>
        </section>

        {/* 2. AI Routing, Failover Chain & Reasoning Depth */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF]" aria-hidden="true" />
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                AI Routing, Failover Chain &amp; Telemetry
              </h2>
            </div>
            {aiUsage && (
              <span className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                Session: {aiUsage.totalRequests} reqs · ~{aiUsage.totalEstTokens.toLocaleString()} tokens ·{' '}
                {aiUsage.totalRequests > 0
                  ? `${Math.round(aiUsage.totalLatencyMs / aiUsage.totalRequests)} ms avg`
                  : '0 ms avg'}
              </span>
            )}
          </div>

          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Reasoning Depth Preset
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'fast', label: 'Fast', sub: 'Low thinking' },
                      { id: 'balanced', label: 'Balanced', sub: 'Medium depth' },
                      { id: 'deep', label: 'Deep', sub: 'High reasoning' },
                    ] as Array<{ id: ReasoningPreset; label: string; sub: string }>
                  ).map((opt) => {
                    const active = draft.ai.reasoningPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({ ...p, ai: { ...p.ai, reasoningPreset: opt.id } }))
                        }
                        className={`p-2 text-left tui-pane border transition-colors ${
                          active
                            ? 'border-[#1E6F3C] dark:border-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                            : 'border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0A0D0F]'
                        }`}
                      >
                        <div className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                          {opt.label}
                        </div>
                        <div className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                          {opt.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Automatic Provider Failover Chain
                </span>
                <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                  If the primary provider returns 503/timeout, MoneyDeck automatically retries these enabled providers in order:
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {connections.map((conn) => {
                    const selected = draft.ai.failoverConnectionIds.includes(conn.id);
                    return (
                      <button
                        key={conn.id}
                        type="button"
                        onClick={() => toggleFailoverConnection(conn.id)}
                        className={`px-2.5 py-1 text-[11px] tui-pane border transition-colors ${
                          selected
                            ? 'border-[#FF8A00] bg-[#FFFBEB] dark:bg-[#140F0A] text-[#B45309] dark:text-[#FF8A00] font-semibold'
                            : 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B] dark:text-[#8B98A5]'
                        }`}
                      >
                        {selected ? '✓ ' : ''}
                        {conn.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="set-global-prompt" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                Global System Instructions (Appended to every AI Agent)
              </label>
              <textarea
                id="set-global-prompt"
                rows={2}
                value={draft.ai.globalSystemInstructions}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    ai: { ...p.ai, globalSystemInstructions: e.target.value },
                  }))
                }
                placeholder="e.g. Prefer PowerShell 7 syntax, always explain side effects before recommending mutations."
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-2 text-xs"
              />
            </div>
          </div>
        </section>

        {/* 3. Resource Alert Thresholds */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-[#B45309] dark:text-[#D29922]" aria-hidden="true" />
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Hardware Resource Alert Thresholds (Wired Live to Resources Panel)
            </h2>
          </div>

          <div className="p-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
            {(
              [
                { key: 'cpuPct', label: 'CPU Alert (%)', min: 40, max: 99 },
                { key: 'ramPct', label: 'RAM Alert (%)', min: 40, max: 99 },
                { key: 'gpuTempC', label: 'GPU Temp (°C)', min: 50, max: 105 },
                { key: 'diskPct', label: 'Disk Alert (%)', min: 40, max: 99 },
              ] as const
            ).map((field) => (
              <div key={field.key} className="space-y-1">
                <label
                  htmlFor={`alert-${field.key}`}
                  className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]"
                >
                  {field.label}
                </label>
                <input
                  id={`alert-${field.key}`}
                  type="number"
                  min={field.min}
                  max={field.max}
                  value={draft.alerts[field.key]}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      alerts: {
                        ...p.alerts,
                        [field.key]: Number(e.target.value) || p.alerts[field.key],
                      },
                    }))
                  }
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs tabular-nums"
                />
              </div>
            ))}
          </div>
        </section>
      </form>

      {/* 4. Vault Passphrase Rotation & JSON Backup/Restore */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Rotate Local Vault Passphrase
            </h2>
          </div>

          <form onSubmit={handleChangePassphrase} className="p-4 space-y-3">
            {passNotice && (
              <div
                role="status"
                className={`tui-pane border px-3 py-2 text-xs ${
                  passNotice.tone === 'ok'
                    ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                    : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
                }`}
              >
                {passNotice.text}
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="pass-current" className="block text-[11px] font-semibold">
                Current Passphrase
              </label>
              <input
                id="pass-current"
                type="password"
                required
                value={currentPass}
                onChange={(e) => setCurrentPass(e.target.value)}
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="pass-new" className="block text-[11px] font-semibold">
                  New Passphrase (8+ chars)
                </label>
                <input
                  id="pass-new"
                  type="password"
                  required
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pass-confirm" className="block text-[11px] font-semibold">
                  Confirm New Passphrase
                </label>
                <input
                  id="pass-confirm"
                  type="password"
                  required
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={changingPass || !currentPass || !newPass}
              className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
            >
              {changingPass ? 'Updating...' : 'Update Vault Passphrase'}
            </button>
          </form>
        </section>

        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center gap-2">
            <Sliders className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF]" aria-hidden="true" />
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Configuration Backup &amp; Restore (JSON)
            </h2>
          </div>

          <div className="p-4 space-y-3 text-xs">
            <p className="text-[#475569] dark:text-[#8B98A5] leading-relaxed">
              Export or restore your agents, API endpoints, saved macros, scheduled jobs, bookmarks, alert thresholds, and policy rules. Vault passphrases and server .env API keys are strictly excluded.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Export Backup JSON</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleRestoreFile}
                className="hidden"
                aria-label="Import MoneyDeck backup JSON"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0A0D0F] text-[#111820] dark:text-[#E6EDF3] hover:border-[#58A6FF]"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Restore from JSON (Diff Preview)</span>
              </button>
            </div>

            {pendingRestore && (
              <div className="mt-3 p-3 tui-pane border border-[#FF8A00] bg-[#FFFBEB] dark:bg-[#140F0A] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#B45309] dark:text-[#FF8A00]">
                      Restore Diff Preview: {pendingRestore.filename}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                      {pendingRestore.summaryLine} ·{' '}
                      <span className="text-[#1E6F3C] dark:text-[#3FB950] font-semibold">
                        +{pendingRestore.diff.addedCount}
                      </span>{' '}
                      /{' '}
                      <span className="text-[#B91C1C] dark:text-[#F85149] font-semibold">
                        -{pendingRestore.diff.removedCount}
                      </span>{' '}
                      settings lines changed
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPendingRestore(null)}
                      className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmRestore}
                      disabled={applyingRestore}
                      className="px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                    >
                      {applyingRestore ? 'Applying...' : 'Confirm & Apply Restore'}
                    </button>
                  </div>
                </div>

                <div className="max-h-48 overflow-auto tui-pane border border-[#263038] bg-[#07090B] text-[11px] p-2 space-y-0.5 console-scroll">
                  {pendingRestore.diff.lines.map((line, idx) => (
                    <div
                      key={idx}
                      className={`whitespace-pre-wrap break-all px-1 ${
                        line.type === 'add'
                          ? 'bg-[#0F2417] text-[#3FB950]'
                          : line.type === 'remove'
                            ? 'bg-[#2A1215] text-[#F85149]'
                            : 'text-[#8B98A5]'
                      }`}
                    >
                      {line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  '}
                      {line.text}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
