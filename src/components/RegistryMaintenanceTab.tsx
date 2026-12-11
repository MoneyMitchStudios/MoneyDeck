import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  DatabaseBackup,
  Download,
  Eraser,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  formatBytesCompact,
  InlineProgressBar,
  useTransferProgress,
} from '../lib/TransferProgressContext';
import { useToast } from '../lib/ToastContext';
import type { RegistryAuditFinding, RegistryBackupSnapshot } from '../types/moneydeck';

interface RegistryMaintenanceTabProps {
  token: string;
  onRefreshAudit: () => void;
}

export function RegistryMaintenanceTab({ token, onRefreshAudit }: RegistryMaintenanceTabProps) {
  const toast = useToast();
  const { startTask, updateTask, completeTask, failTask } = useTransferProgress();

  const [snapshots, setSnapshots] = useState<RegistryBackupSnapshot[]>([]);
  const [findings, setFindings] = useState<RegistryAuditFinding[]>([]);
  const [totalReclaimBytes, setTotalReclaimBytes] = useState(0);
  const [auditNote, setAuditNote] = useState<string | undefined>(undefined);

  const [label, setLabel] = useState('Pre-Maintenance Manual Snapshot');
  const [hiveHkcu, setHiveHkcu] = useState(true);
  const [hiveHklm, setHiveHklm] = useState(true);
  const [createRestorePoint, setCreateRestorePoint] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [scanningAudit, setScanningAudit] = useState(false);
  const [cleaningId, setCleaningId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [progressBanner, setProgressBanner] = useState<{
    title: string;
    stage: string;
    pct: number;
    status: 'running' | 'completed' | 'error';
  } | null>(null);

  const loadBackups = useCallback(async () => {
    try {
      const res = await api.getRegistryBackups(token);
      setSnapshots(res.snapshots);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to load registry backups.');
    }
  }, [token, toast]);

  const runRegistryAudit = useCallback(async () => {
    if (scanningAudit) return;
    setScanningAudit(true);
    const taskId = startTask({
      title: 'Conservative Registry & Cache Audit',
      category: 'reg-clean',
      stageText: 'Checking Uninstall, Run, MUI & Temp paths...',
      progressPct: 24,
    });
    setProgressBanner({
      title: 'Registry & Cache Hygiene Audit',
      stage: 'Verifying referenced paths safely without touching active COM/CLSID trees...',
      pct: 35,
      status: 'running',
    });
    try {
      updateTask(taskId, {
        progressPct: 70,
        stageText: 'Inspecting orphaned uninstall entries & system temp folders...',
      });
      const res = await api.scanRegistryAudit(token);
      setFindings(res.findings);
      setTotalReclaimBytes(res.totalReclaimBytes);
      setAuditNote(res.note);
      completeTask(taskId, `Audit finished · ${res.findings.length} conservative findings`);
      setProgressBanner({
        title: 'Registry & Cache Hygiene Audit',
        stage: `Found ${res.findings.length} safe candidate(s) · ${formatBytesCompact(
          res.totalReclaimBytes
        )} reclaimable`,
        pct: 100,
        status: 'completed',
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Registry audit scan failed.';
      failTask(taskId, msg);
      setProgressBanner({
        title: 'Registry & Cache Hygiene Audit',
        stage: msg,
        pct: 100,
        status: 'error',
      });
      toast.error(msg);
    } finally {
      setScanningAudit(false);
    }
  }, [scanningAudit, token, startTask, updateTask, completeTask, failTask, toast]);

  useEffect(() => {
    loadBackups();
    runRegistryAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateBackup(e: React.FormEvent) {
    e.preventDefault();
    if (creatingBackup) return;
    const hives: string[] = [];
    if (hiveHkcu) hives.push('HKCU');
    if (hiveHklm) hives.push('HKLM');
    if (hives.length === 0) {
      toast.error('Select at least one hive (HKCU or HKLM).');
      return;
    }

    setCreatingBackup(true);
    const taskId = startTask({
      title: `Registry Backup: ${label.trim() || 'Snapshot'}`,
      category: 'reg-backup',
      stageText: `Exporting ${hives.join(' + ')} via reg export...`,
      progressPct: 28,
    });
    setProgressBanner({
      title: 'Registry Backup Vault Snapshot',
      stage: `Exporting ${hives.join(' + ')} to .reg archive...`,
      pct: 40,
      status: 'running',
    });

    try {
      const res = await api.createRegistryBackup(token, {
        label: label.trim() || 'Manual Snapshot',
        hives,
        createRestorePoint,
      });
      setSnapshots((prev) => [res.snapshot, ...prev]);
      completeTask(taskId, `Saved ${res.snapshot.fileName}`);
      setProgressBanner({
        title: 'Registry Backup Vault Snapshot',
        stage: `Snapshot ${res.snapshot.id} ready (${res.snapshot.fileName})`,
        pct: 100,
        status: 'completed',
      });
      toast.success(`Registry backup snapshot ${res.snapshot.id} created.`);
      onRefreshAudit();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Registry backup failed.';
      failTask(taskId, msg);
      setProgressBanner({
        title: 'Registry Backup Vault Snapshot',
        stage: msg,
        pct: 100,
        status: 'error',
      });
      toast.error(msg);
    } finally {
      setCreatingBackup(false);
    }
  }

  async function handleRestoreSnapshot(snap: RegistryBackupSnapshot) {
    if (restoringId) return;
    setRestoringId(snap.id);
    try {
      const res = await api.restoreRegistryBackup(token, snap.id);
      toast.info(res.message);
      onRefreshAudit();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to restore snapshot.');
    } finally {
      setRestoringId(null);
    }
  }

  async function handleDownloadSnapshot(snap: RegistryBackupSnapshot) {
    if (downloadingId) return;
    setDownloadingId(snap.id);
    try {
      const blob = await api.downloadRegistryBackupScript(token, snap.id);
      const fileName = `moneydeck-rollback-${snap.id}.ps1`;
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

  async function handleCleanFinding(item: RegistryAuditFinding) {
    if (cleaningId || !item.safeToClean) return;
    setCleaningId(item.id);
    const taskId = startTask({
      title: `Safe Clean: ${item.title}`,
      category: 'reg-clean',
      stageText: 'Creating pre-clean .reg backup & removing verified orphan...',
      progressPct: 35,
    });
    try {
      const res = await api.cleanRegistryAudit(token, {
        title: item.title,
        cleanScript: item.cleanScript,
        createRestorePoint,
      });
      setFindings((prev) =>
        prev.map((f) => (f.id === item.id ? { ...f, cleaned: true } : f))
      );
      setSnapshots((prev) => [res.snapshot, ...prev]);
      completeTask(taskId, res.message);
      toast.success(`${res.message} (Backup ${res.snapshot.id})`);
      onRefreshAudit();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to clean audit finding.';
      failTask(taskId, msg);
      toast.error(msg);
    } finally {
      setCleaningId(null);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Backup Creation Form */}
      <form
        onSubmit={handleCreateBackup}
        className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
              Registry Backup Vault &amp; Safe Maintenance
            </h2>
            <p className="text-xs text-[#475569] dark:text-[#8B98A5] mt-0.5">
              Every Windows tweak, gaming preset, hardening step, and cleanup auto-exports a
              rollback .reg snapshot. Active COM/CLSID/Fonts hives are protected from reckless
              deletion.
            </p>
          </div>
          <button
            type="submit"
            disabled={creatingBackup}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
          >
            <DatabaseBackup className="w-3.5 h-3.5" />
            <span>{creatingBackup ? 'Exporting .reg...' : 'Create Backup Snapshot'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end">
          <label className="md:col-span-5 block space-y-1">
            <span className="text-[11px] font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
              Snapshot Label
            </span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Pre-GPU Driver Update Snapshot"
              className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B]"
            />
          </label>

          <div className="md:col-span-7 flex flex-wrap items-center gap-4 pb-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hiveHkcu}
                onChange={(e) => setHiveHkcu(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
              <span>HKCU (User Keys)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hiveHklm}
                onChange={(e) => setHiveHklm(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
              <span>HKLM\SOFTWARE</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createRestorePoint}
                onChange={(e) => setCreateRestorePoint(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#0284C7] dark:accent-[#FF8A00]"
              />
              <span>Windows Restore Point (Checkpoint-Computer)</span>
            </label>
          </div>
        </div>

        {progressBanner && (
          <InlineProgressBar
            compact
            title={progressBanner.title}
            stageText={progressBanner.stage}
            progressPct={progressBanner.pct}
            status={progressBanner.status}
          />
        )}
      </form>

      {/* Two-Column: Rollback History & Safe Audit Findings */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Archive className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                Rollback Snapshots ({snapshots.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={loadBackups}
              aria-label="Refresh backups"
              className="p-1 text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-[380px] overflow-y-auto console-scroll">
            {snapshots.length === 0 ? (
              <p className="p-4 text-xs text-[#64748B] dark:text-[#8B98A5]">
                No registry snapshots captured yet. Create one manually above or apply any tweak.
              </p>
            ) : (
              snapshots.map((snap) => (
                <div key={snap.id} className="p-3 text-xs flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                      {snap.label}
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                      {new Date(snap.createdAt).toLocaleString()} · {snap.hives.join(', ')} ·{' '}
                      {snap.trigger} · {formatBytesCompact(snap.sizeBytes)}
                    </p>
                    <p className="text-[10px] text-[#64748B] dark:text-[#8B98A5] truncate">
                      {snap.fileName}
                      {snap.restorePointCreated ? ' · System Restore Point Linked' : ''}
                    </p>
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={restoringId === snap.id}
                      onClick={() => handleRestoreSnapshot(snap)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{restoringId === snap.id ? 'Restoring...' : '1-Click Restore'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={downloadingId === snap.id}
                      onClick={() => handleDownloadSnapshot(snap)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7] dark:hover:border-[#3FB950]"
                    >
                      <Download className="w-3 h-3" />
                      <span>{downloadingId === snap.id ? '...' : 'Download .ps1'}</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#16A34A] dark:text-[#3FB950]" />
              <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                Conservative Orphan &amp; Cache Hygiene ({findings.length})
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] tabular-nums text-[#475569] dark:text-[#8B98A5]">
                Reclaimable: {formatBytesCompact(totalReclaimBytes)}
              </span>
              <button
                type="button"
                disabled={scanningAudit}
                onClick={runRegistryAudit}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#0D1115] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
              >
                <RefreshCw className={`w-3 h-3 ${scanningAudit ? 'animate-spin' : ''}`} />
                <span>Run Safe Audit</span>
              </button>
            </div>
          </div>

          {auditNote && (
            <p className="px-4 py-2 text-[11px] border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[#64748B] dark:text-[#8B98A5]">
              {auditNote}
            </p>
          )}

          <div className="divide-y divide-[#CBD5E1] dark:divide-[#263038] max-h-[380px] overflow-y-auto console-scroll">
            {findings.map((item) => (
              <div key={item.id} className="p-3 text-xs flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                    {item.title}
                  </p>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] break-all">
                    {item.targetPath} · {item.category}
                    {item.reclaimBytes > 0 ? ` · ${formatBytesCompact(item.reclaimBytes)}` : ''}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] mt-0.5">
                    {item.detail}
                  </p>
                </div>

                <div className="shrink-0">
                  {item.cleaned ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16A34A] dark:text-[#3FB950]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Cleaned</span>
                    </span>
                  ) : item.safeToClean ? (
                    <button
                      type="button"
                      disabled={cleaningId === item.id}
                      onClick={() => handleCleanFinding(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#0284C7] dark:border-[#FF8A00] text-[#0284C7] dark:text-[#FF8A00] hover:bg-[#E0F2FE] dark:hover:bg-[#FF8A00]/15 disabled:opacity-50"
                    >
                      <Eraser className="w-3 h-3" />
                      <span>{cleaningId === item.id ? 'Cleaning...' : 'Clean Safely'}</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">Verified</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
