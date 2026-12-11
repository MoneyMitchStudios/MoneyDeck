import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import type { RegistryBackupSnapshot, WinTweakCategory, WinTweakItem } from '../types/moneydeck';

interface WindowsTweakerTabProps {
  token: string;
  onRefreshAudit: () => void;
}

const CATEGORY_LABELS: Array<{ id: 'all' | WinTweakCategory; label: string }> = [
  { id: 'all', label: 'All Tweaks' },
  { id: 'privacy', label: 'Privacy & Telemetry' },
  { id: 'bloatware', label: 'Bloatware & AI Control' },
  { id: 'ui-explorer', label: 'UI & Explorer' },
  { id: 'network-services', label: 'Network & Services' },
  { id: 'power-storage', label: 'Power & Storage' },
];

const TWEAK_PRESETS: Array<{
  id: string;
  label: string;
  summary: string;
  tweakIds: string[];
}> = [
  {
    id: 'privacy-clean',
    label: 'Privacy Clean',
    summary: 'Disable Telemetry, Advertising ID, Recall, Widgets, Start Ads & Error Reporting',
    tweakIds: [
      'priv-diagtrack-telemetry',
      'priv-advertising-id',
      'priv-activity-history',
      'priv-windows-error-reporting',
      'bloat-disable-copilot-recall',
      'bloat-disable-widgets-bing',
      'bloat-start-ads',
      'priv-disable-edge-background',
    ],
  },
  {
    id: 'dev-workstation',
    label: 'Dev Workstation',
    summary: 'File Extensions, Classic Context Menu, Long Paths (>260), End Task on Taskbar & Storage Sense',
    tweakIds: [
      'ui-show-extensions-hidden',
      'ui-classic-context-menu',
      'ui-end-task-taskbar',
      'power-ntfs-long-paths',
      'ui-disable-sticky-keys',
      'power-disable-fast-startup',
    ],
  },
  {
    id: 'low-latency-gaming',
    label: 'Low-Latency Gaming',
    summary: 'Disable Game DVR, Network Throttling, Core Parking, Hibernation & Prefer IPv4',
    tweakIds: [
      'power-disable-game-dvr',
      'net-disable-throttling',
      'net-prefer-ipv4-teredo',
      'power-disable-core-parking',
      'power-disable-mouse-accel',
      'net-disable-delivery-opt',
    ],
  },
];

export function WindowsTweakerTab({ token, onRefreshAudit }: WindowsTweakerTabProps) {
  const toast = useToast();
  const [tweaks, setTweaks] = useState<WinTweakItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<'all' | WinTweakCategory>('all');
  const [search, setSearch] = useState('');
  const [createRestorePoint, setCreateRestorePoint] = useState(false);
  const [busyTweakId, setBusyTweakId] = useState<string | null>(null);
  const [runningPresetId, setRunningPresetId] = useState<string | null>(null);
  const [presetProgress, setPresetProgress] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [lastBackup, setLastBackup] = useState<{
    message: string;
    snapshot: RegistryBackupSnapshot;
  } | null>(null);

  const loadTweaks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getWinSuiteTweaks(token);
      setTweaks(res.tweaks);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to load Windows tweaks catalog.');
    } finally {
      setLoading(false);
    }
  }, [token, toast]);

  useEffect(() => {
    loadTweaks();
  }, [loadTweaks]);

  async function handleAction(tweak: WinTweakItem, action: 'apply' | 'undo') {
    if (busyTweakId) return;
    setBusyTweakId(tweak.id);
    try {
      const res = await api.applyWinSuiteTweak(token, {
        tweakId: tweak.id,
        action,
        createRestorePoint,
      });
      setLastBackup({ message: res.message, snapshot: res.snapshot });
      toast.success(
        res.executedOnHost
          ? `${action === 'apply' ? 'Applied' : 'Reverted'} "${tweak.title}" (Backup ${res.snapshot.id})`
          : `Saved backup ${res.snapshot.id} & staged script for "${tweak.title}"`
      );
      onRefreshAudit();
      await loadTweaks();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to execute Windows tweak.');
    } finally {
      setBusyTweakId(null);
    }
  }

  async function handleApplyPreset(preset: (typeof TWEAK_PRESETS)[number]) {
    if (busyTweakId || runningPresetId) return;
    const validIds = preset.tweakIds.filter((id) => tweaks.some((t) => t.id === id));
    if (validIds.length === 0) return;

    setRunningPresetId(preset.id);
    let succeeded = 0;
    let lastSnap: RegistryBackupSnapshot | null = null;
    try {
      for (let i = 0; i < validIds.length; i++) {
        const id = validIds[i];
        setPresetProgress(`${preset.label}: ${i + 1}/${validIds.length}...`);
        try {
          const res = await api.applyWinSuiteTweak(token, {
            tweakId: id,
            action: 'apply',
            createRestorePoint: i === 0 ? createRestorePoint : false,
          });
          lastSnap = res.snapshot;
          succeeded++;
        } catch {
          // continue remaining tweaks in bundle
        }
      }
      if (lastSnap) {
        setLastBackup({
          message: `Preset "${preset.label}" completed (${succeeded}/${validIds.length} tweaks applied/staged).`,
          snapshot: lastSnap,
        });
      }
      toast.success(`Applied preset "${preset.label}" (${succeeded}/${validIds.length} tweaks).`);
      onRefreshAudit();
      await loadTweaks();
    } finally {
      setRunningPresetId(null);
      setPresetProgress(null);
    }
  }

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function copyScript(script: string, title: string) {
    navigator.clipboard?.writeText(script).then(
      () => toast.success(`Copied PowerShell script for "${title}".`),
      () => toast.error('Clipboard unavailable.')
    );
  }

  const filteredTweaks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tweaks.filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.sourceInspiration.toLowerCase().includes(q) ||
        t.registryTarget.toLowerCase().includes(q)
      );
    });
  }, [tweaks, category, search]);

  return (
    <div className="space-y-4 font-mono">
      {/* Header & Filter Bar */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Windows 10 / 11 Tweaker ({tweaks.length} Reversible Tweaks)
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#8B98A5] mt-0.5">
              Vetted registry &amp; policy tweaks with automatic .reg backup before every change.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 text-[11px] text-[#475569] dark:text-[#8B98A5] cursor-pointer">
              <input
                type="checkbox"
                checked={createRestorePoint}
                onChange={(e) => setCreateRestorePoint(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
              <span>System Restore Point</span>
            </label>

            <button
              type="button"
              onClick={loadTweaks}
              disabled={loading}
              aria-label="Reload Windows tweaks"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Probe State</span>
            </button>
          </div>
        </div>

        {/* One-Click Preset Bundles */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#E2E8F0] dark:border-[#263038]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] dark:text-[#8B98A5]">
            1-Click Presets:
          </span>
          {TWEAK_PRESETS.map((preset) => {
            const isRunning = runningPresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={Boolean(busyTweakId || runningPresetId)}
                onClick={() => handleApplyPreset(preset)}
                title={preset.summary}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#FF8A00] disabled:opacity-50"
              >
                <Zap className="w-3 h-3 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
                <span>{isRunning ? presetProgress || 'Applying...' : `${preset.label} (${preset.tweakIds.length})`}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Windows tweak categories"
            className="flex flex-wrap items-center border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] tui-pane"
          >
            {CATEGORY_LABELS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={category === cat.id}
                onClick={() => setCategory(cat.id)}
                className={`px-2.5 py-1 text-[11px] border-r last:border-r-0 border-[#CBD5E1] dark:border-[#263038] whitespace-nowrap ${
                  category === cat.id
                    ? 'bg-[#0284C7] dark:bg-[#FF8A00] text-white dark:text-[#0A0D0F] font-semibold'
                    : 'text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="relative w-64 max-w-full">
            <Search
              className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <label htmlFor="tweaks-search-input" className="sr-only">
              Filter tweaks
            </label>
            <input
              id="tweaks-search-input"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter registry keys, sources..."
              className="w-full pl-8 pr-3 py-1 text-xs tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
            />
          </div>
        </div>

        {lastBackup && (
          <div
            role="status"
            className="px-3 py-2 text-xs border border-[#38BDF8] dark:border-[#FF8A00] bg-[#F0F9FF] dark:bg-[#140E09] text-[#0F172A] dark:text-[#E6EDF3]"
          >
            {lastBackup.message} · Backup Snapshot <strong>{lastBackup.snapshot.id}</strong> (
            {lastBackup.snapshot.hives.join(', ')})
          </div>
        )}
      </section>

      {/* Tweaks List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {filteredTweaks.map((tweak) => {
          const isExpanded = Boolean(expandedIds[tweak.id]);
          const isBusy = busyTweakId === tweak.id;
          return (
            <article
              key={tweak.id}
              className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Sliders className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00] shrink-0" />
                    <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                      {tweak.title}
                    </h3>
                  </div>
                  <span
                    className={`text-[10px] font-semibold shrink-0 ${
                      tweak.applied === true
                        ? 'text-[#16A34A] dark:text-[#3FB950]'
                        : tweak.applied === false
                          ? 'text-[#64748B] dark:text-[#8B98A5]'
                          : 'text-[#D97706] dark:text-[#FF8A00]'
                    }`}
                  >
                    {tweak.applied === true
                      ? 'Applied'
                      : tweak.applied === false
                        ? 'Default'
                        : 'Pending Probe'}
                  </span>
                </div>

                <p className="text-xs text-[#475569] dark:text-[#8B98A5]">{tweak.description}</p>

                <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Source: {tweak.sourceInspiration} · Safety: {tweak.safetyTier}
                  {tweak.requiresRestart ? ' · Restart / Sign-out recommended' : ' · Live'}
                </p>

                <p className="text-[11px] text-[#0F172A] dark:text-[#CBD5E1] break-all">
                  Target: {tweak.registryTarget} ({tweak.originalValue} → {tweak.desiredValue})
                </p>
              </div>

              <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#263038] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => toggleExpand(tweak.id)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]"
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>Inspect PowerShell</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAction(tweak, 'undo')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#CBD5E1] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#0284C7] hover:text-[#0F172A] dark:hover:border-[#FF8A00] dark:hover:text-[#E6EDF3] disabled:opacity-50"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Undo</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAction(tweak, 'apply')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90 disabled:opacity-50"
                    >
                      <Zap className="w-3 h-3" />
                      <span>{isBusy ? 'Working...' : 'Apply (Auto Backup)'}</span>
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="p-2.5 bg-[#F8FAFC] dark:bg-[#07090B] border border-[#CBD5E1] dark:border-[#263038] space-y-2 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                        Apply Script
                      </span>
                      <button
                        type="button"
                        onClick={() => copyScript(tweak.applyScript, tweak.title)}
                        className="inline-flex items-center gap-1 text-[#0284C7] dark:text-[#FF8A00] hover:underline"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </button>
                    </div>
                    <pre className="overflow-x-auto console-scroll text-[#334155] dark:text-[#CBD5E1]">
                      {tweak.applyScript}
                    </pre>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
