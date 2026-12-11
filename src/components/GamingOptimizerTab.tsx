import React, { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  Download,
  Flame,
  Gamepad2,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useToast } from '../lib/ToastContext';
import type {
  GamingOptimizerOverview,
  GamingProfileMode,
  GamingSettingItem,
  RegistryBackupSnapshot,
} from '../types/moneydeck';

interface GamingOptimizerTabProps {
  token: string;
  onRefreshAudit: () => void;
}

export function GamingOptimizerTab({ token, onRefreshAudit }: GamingOptimizerTabProps) {
  const toast = useToast();
  const [overview, setOverview] = useState<GamingOptimizerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [createRestorePoint, setCreateRestorePoint] = useState(false);
  const [previewNipMode, setPreviewNipMode] = useState<'fps' | 'visuals' | null>(null);
  const [gamingBackups, setGamingBackups] = useState<RegistryBackupSnapshot[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<{
    message: string;
    snapshot: RegistryBackupSnapshot;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [res, backupsRes] = await Promise.all([
        api.getGamingOptimizerOverview(token),
        api.getRegistryBackups(token).catch(() => ({ snapshots: [] as RegistryBackupSnapshot[] })),
      ]);
      setOverview(res);
      const filtered = backupsRes.snapshots.filter(
        (s) => s.trigger === 'auto-gaming' || s.label.toLowerCase().includes('gaming')
      );
      setGamingBackups(filtered);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to probe Gaming Optimizer.');
    } finally {
      setLoading(false);
    }
  }, [token, toast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function handleApplyPreset(mode: GamingProfileMode) {
    if (applyingKey) return;
    setApplyingKey(`preset-${mode}`);
    try {
      const res = await api.applyGamingOptimizer(token, {
        mode,
        createRestorePoint,
      });
      setLastBackup({ message: res.message, snapshot: res.snapshot });
      toast.success(
        res.executedOnHost
          ? `Applied Gaming ${mode.toUpperCase()} profile (Backup ${res.snapshot.id})`
          : `Saved backup ${res.snapshot.id} & staged ${mode.toUpperCase()} gaming script`
      );
      onRefreshAudit();
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to apply gaming preset.');
    } finally {
      setApplyingKey(null);
    }
  }

  async function handleApplySetting(settingId: string, targetMode: GamingProfileMode) {
    if (applyingKey) return;
    setApplyingKey(`${settingId}-${targetMode}`);
    try {
      const res = await api.applyGamingOptimizer(token, {
        settingId,
        targetMode,
        createRestorePoint,
      });
      setLastBackup({ message: res.message, snapshot: res.snapshot });
      toast.info(res.message);
      onRefreshAudit();
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to update gaming setting.');
    } finally {
      setApplyingKey(null);
    }
  }

  async function handleDownloadNip(mode: GamingProfileMode) {
    try {
      const blob = await api.downloadNvidiaNipProfile(token, mode);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moneydeck-nvidia-${mode}.nip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded moneydeck-nvidia-${mode}.nip`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to export NVIDIA .nip profile.');
    }
  }

  async function handleRestoreSnapshot(snapshotId: string) {
    if (restoringId) return;
    setRestoringId(snapshotId);
    try {
      const res = await api.restoreRegistryBackup(token, snapshotId);
      toast.success(res.message);
      onRefreshAudit();
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to restore gaming backup.');
    } finally {
      setRestoringId(null);
    }
  }

  async function handleDownloadSnapshot(snapshotId: string) {
    if (downloadingId) return;
    setDownloadingId(snapshotId);
    try {
      const blob = await api.downloadRegistryBackupScript(token, snapshotId);
      const fileName = `moneydeck-rollback-${snapshotId}.ps1`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${fileName}`);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : 'Failed to download rollback script (.ps1).'
      );
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Top Preset Switcher */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Windows 10 / 11 Gaming Optimizer · Competitive FPS vs. Enhanced Visuals
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#8B98A5] mt-0.5 tabular-nums">
              Active Power Plan: {overview?.activePowerPlan ?? 'Detecting...'} · Auto .reg backup
              exported before every Windows, NVIDIA, or AMD optimization.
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
              <span>Create Restore Point</span>
            </label>
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              aria-label="Refresh Gaming Optimizer telemetry"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Re-Probe</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <button
            type="button"
            disabled={Boolean(applyingKey)}
            onClick={() => handleApplyPreset('fps')}
            className="text-left p-3 tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#F0F9FF] dark:bg-[#140E09] hover:opacity-95 disabled:opacity-50 space-y-1"
          >
            <div className="flex items-center justify-between text-xs font-bold text-[#0284C7] dark:text-[#FF8A00]">
              <span className="inline-flex items-center gap-1.5">
                <Flame className="w-4 h-4" />
                Competitive Max FPS &amp; Low Latency
              </span>
              <span>{applyingKey === 'preset-fps' ? 'Applying...' : 'Activate'}</span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
              HAGS On (2), MPO Disabled (5), MMCSS GPU Priority=8, Ultimate/High Performance Plan,
              GameDVR Off, Low Latency Ultra.
            </p>
          </button>

          <button
            type="button"
            disabled={Boolean(applyingKey)}
            onClick={() => handleApplyPreset('visuals')}
            className="text-left p-3 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#0284C7] dark:hover:border-[#3FB950] disabled:opacity-50 space-y-1"
          >
            <div className="flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-[#3FB950]">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                Enhanced Visuals &amp; Texture Fidelity
              </span>
              <span>{applyingKey === 'preset-visuals' ? 'Applying...' : 'Activate'}</span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
              HAGS On (2), MPO Preserved for Auto-HDR/VRR, High Quality 16x Anisotropic Filtering,
              Clamp LOD Bias, Balanced Power Scheduling.
            </p>
          </button>

          <button
            type="button"
            disabled={Boolean(applyingKey)}
            onClick={() => handleApplyPreset('default')}
            className="text-left p-3 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#0284C7] dark:hover:border-[#FF8A00] disabled:opacity-50 space-y-1"
          >
            <div className="flex items-center justify-between text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              <span className="inline-flex items-center gap-1.5">
                <RotateCcw className="w-4 h-4" />
                Restore Windows OS Defaults
              </span>
              <span>{applyingKey === 'preset-default' ? 'Restoring...' : 'Revert'}</span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
              Reverts DWM OverlayTestMode, MMCSS Games priority, GameDVR, and balanced power plan
              back to Microsoft baseline.
            </p>
          </button>
        </div>

        {lastBackup && (
          <div
            role="status"
            className="px-3 py-2 text-xs border border-[#38BDF8] dark:border-[#FF8A00] bg-[#F0F9FF] dark:bg-[#140E09] text-[#0F172A] dark:text-[#E6EDF3] flex flex-wrap items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <span>{lastBackup.message} · Backup Snapshot </span>
              <strong>{lastBackup.snapshot.id}</strong>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={restoringId === lastBackup.snapshot.id}
                onClick={() => handleRestoreSnapshot(lastBackup.snapshot.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#0284C7] dark:border-[#FF8A00] bg-white dark:bg-[#0B0F13] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15 disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" />
                <span>
                  {restoringId === lastBackup.snapshot.id ? 'Restoring...' : '1-Click Restore'}
                </span>
              </button>
              <button
                type="button"
                disabled={downloadingId === lastBackup.snapshot.id}
                onClick={() => handleDownloadSnapshot(lastBackup.snapshot.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#0B0F13] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#3FB950] disabled:opacity-50"
              >
                <Download className="w-3 h-3" />
                <span>
                  {downloadingId === lastBackup.snapshot.id ? 'Downloading...' : 'Download .ps1'}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Pre-Mode Backup & Rollback Vault */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Pre-Mode Backup &amp; Rollback Vault ({gamingBackups.length})
            </h3>
            <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
              Snapshots captured automatically before switching FPS, Visuals, or OS Default profiles.
            </p>
          </div>
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#0D1115] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Vault</span>
          </button>
        </div>
        {gamingBackups.length === 0 ? (
          <p className="px-4 py-3 text-xs text-[#64748B] dark:text-[#8B98A5]">
            No pre-mode gaming backups yet. Switching to FPS or Visuals above automatically snapshots your current configuration first.
          </p>
        ) : (
          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-56 overflow-y-auto console-scroll">
            {gamingBackups.slice(0, 8).map((snap) => (
              <div
                key={snap.id}
                className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3 hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                    {snap.label}
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                    {snap.id} · {new Date(snap.createdAt).toLocaleString()} · {snap.hives.join(', ')} ·{' '}
                    {snap.fileName}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={restoringId === snap.id}
                    onClick={() => handleRestoreSnapshot(snap.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{restoringId === snap.id ? 'Restoring...' : '1-Click Restore'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={downloadingId === snap.id}
                    onClick={() => handleDownloadSnapshot(snap.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#3FB950] disabled:opacity-50"
                  >
                    <Download className="w-3 h-3" />
                    <span>{downloadingId === snap.id ? 'Downloading...' : 'Download .ps1'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* NVIDIA & AMD Vendor Integrations */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* NVIDIA Card */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#263038] pb-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#16A34A] dark:text-[#3FB950]" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                NVIDIA GeForce / RTX Integration (nvidia-smi &amp; DRS .nip)
              </h3>
            </div>
            <span className="text-[11px] tabular-nums text-[#64748B] dark:text-[#8B98A5]">
              {overview?.nvidia.available
                ? `${overview.nvidia.name} · ${overview.nvidia.driverVersion}`
                : 'Host Standby / Ready for Export'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs tabular-nums">
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">TEMP</span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {overview?.nvidia.tempC !== null && overview?.nvidia.tempC !== undefined
                  ? `${overview.nvidia.tempC}°C`
                  : 'N/A'}
              </span>
            </div>
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">GPU LOAD</span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {overview?.nvidia.utilizationPct !== null &&
                overview?.nvidia.utilizationPct !== undefined
                  ? `${overview.nvidia.utilizationPct}%`
                  : 'N/A'}
              </span>
            </div>
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">VRAM</span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {overview?.nvidia.vramTotalMb
                  ? `${overview.nvidia.vramUsedMb ?? 0}/${overview.nvidia.vramTotalMb} MB`
                  : 'N/A'}
              </span>
            </div>
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                NVTELEMETRY
              </span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {overview?.nvidia.telemetryServiceDisabled ? 'Disabled' : 'Standard'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => handleDownloadNip('fps')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export FPS .nip</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadNip('visuals')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold border border-[#CBD5E1] dark:border-[#263038] text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#3FB950]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Visuals .nip</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setPreviewNipMode((prev) =>
                  prev === 'fps' ? 'visuals' : prev === 'visuals' ? null : 'fps'
                )
              }
              className="px-2.5 py-1.5 text-[#475569] dark:text-[#8B98A5] hover:underline"
            >
              {previewNipMode ? `Hide ${previewNipMode.toUpperCase()} .nip XML` : 'Preview .nip XML'}
            </button>
          </div>

          {previewNipMode && overview && (
            <pre className="p-2.5 bg-[#F8FAFC] dark:bg-[#07090B] border border-[#CBD5E1] dark:border-[#263038] text-[10px] max-h-44 overflow-auto console-scroll">
              {previewNipMode === 'fps'
                ? overview.nipXmlFpsPreview
                : overview.nipXmlVisualsPreview}
            </pre>
          )}
        </section>

        {/* AMD Radeon Card */}
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#263038] pb-2">
            <div className="flex items-center gap-2">
              <Gamepad2 className="w-4 h-4 text-[#DC2626] dark:text-[#F85149]" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                AMD Radeon Adrenalin Integration (Display Class Registry)
              </h3>
            </div>
            <span className="text-[11px] tabular-nums text-[#64748B] dark:text-[#8B98A5]">
              {overview?.amd.available ? overview.amd.adapterName : 'AMD Adapter Probe'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs tabular-nums">
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                ULPS STATUS
              </span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {overview?.amd.ulpsDisabled ? 'Disabled (0 · Low Latency)' : 'Standard'}
              </span>
            </div>
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                SHADER CACHE
              </span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {overview?.amd.shaderCacheMode ?? 'AMD Optimized'}
              </span>
            </div>
            <div className="p-2 border border-[#E2E8F0] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
              <span className="block text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                CLASS GUID
              </span>
              <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                {'{4d36e968...}'}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
            FPS Mode disables EnableUlps (0) across Display adapters to prevent clock down-ramping
            stutter, and pairs with Radeon Anti-Lag. Visuals Mode preserves Radeon Image Sharpening
            (RIS) &amp; 10-bit surface color accuracy.
          </p>
        </section>
      </div>

      {/* Granular Subsystem Matrix Table */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24]">
          <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
            Subsystem Tuning Matrix ({overview?.settings.length ?? 0} Controls)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#CBD5E1] dark:border-[#263038] text-[11px] text-[#475569] dark:text-[#8B98A5] bg-[#F8FAFC] dark:bg-[#0B0F13]">
                <th className="py-2 px-4">Control</th>
                <th className="py-2 px-3">Current</th>
                <th className="py-2 px-3">FPS Target</th>
                <th className="py-2 px-3">Visuals Target</th>
                <th className="py-2 px-4 text-right">Per-Setting Apply</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD5E1] dark:divide-[#263038]">
              {(overview?.settings ?? []).map((item: GamingSettingItem) => (
                <tr key={item.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                  <td className="py-2.5 px-4">
                    <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                      {item.description}
                    </p>
                    <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                      {item.registryOrTool} · {item.group}
                      {item.requiresRestart ? ' · Restart advised' : ''}
                    </p>
                  </td>
                  <td className="py-2.5 px-3 tabular-nums font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                    {item.currentValue}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-[#0284C7] dark:text-[#FF8A00]">
                    {item.fpsValue}
                  </td>
                  <td className="py-2.5 px-3 tabular-nums text-[#16A34A] dark:text-[#3FB950]">
                    {item.visualsValue}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      disabled={Boolean(applyingKey)}
                      onClick={() => handleApplySetting(item.id, 'fps')}
                      className="px-2 py-1 text-[11px] font-semibold border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15 disabled:opacity-50"
                    >
                      Set FPS
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(applyingKey)}
                      onClick={() => handleApplySetting(item.id, 'visuals')}
                      className="px-2 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] text-[#16A34A] dark:text-[#3FB950] hover:border-[#16A34A] dark:hover:border-[#3FB950] disabled:opacity-50"
                    >
                      Set Visuals
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(applyingKey)}
                      onClick={() => handleApplySetting(item.id, 'default')}
                      className="px-2 py-1 text-[11px] border border-[#CBD5E1] dark:border-[#263038] text-[#64748B] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3] disabled:opacity-50"
                    >
                      Default
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
