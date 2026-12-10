import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { TransferTaskCategory, TransferTaskItem } from '../types/moneydeck';

interface StartTransferOptions {
  id?: string;
  title: string;
  category: TransferTaskCategory;
  stageText?: string;
  subtitle?: string;
  transferredBytes?: number;
  completedBytes?: number;
  totalBytes?: number;
  progressPct?: number;
  pct?: number;
  onCancel?: () => void;
}

interface UpdateTransferPatch {
  title?: string;
  stageText?: string;
  subtitle?: string;
  progressPct?: number;
  pct?: number;
  transferredBytes?: number;
  completedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  speedBps?: number;
  etaSeconds?: number | null;
  etaSec?: number | null;
}

interface TransferProgressContextValue {
  tasks: TransferTaskItem[];
  activeTasks: TransferTaskItem[];
  overallPct: number;
  totalSpeedBytesPerSec: number;
  dockOpen: boolean;
  setDockOpen: React.Dispatch<React.SetStateAction<boolean>>;
  startTask: (opts: StartTransferOptions) => string;
  updateTask: (id: string, patch: UpdateTransferPatch) => void;
  completeTask: (id: string, finalStageText?: string) => void;
  failTask: (id: string, errorStageText: string) => void;
  cancelTask: (id: string) => void;
  dismissTask: (id: string) => void;
  clearCompletedTasks: () => void;
}

const TransferProgressContext = createContext<TransferProgressContextValue | null>(null);

export function formatBytesCompact(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatTransferSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEtaCountdown(etaSeconds?: number | null): string {
  if (etaSeconds === undefined || etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds < 0) {
    return '';
  }
  const rounded = Math.max(0, Math.round(etaSeconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `ETA ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TransferProgressProvider({ children }: { children: React.ReactNode }) {
  const [tasks, setTasks] = useState<TransferTaskItem[]>([]);
  const [dockOpen, setDockOpen] = useState(false);
  const cancelCallbacksRef = useRef<Map<string, () => void>>(new Map());

  const startTask = useCallback((opts: StartTransferOptions): string => {
    const id = opts.id || `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    if (opts.onCancel) {
      cancelCallbacksRef.current.set(id, opts.onCancel);
    } else {
      cancelCallbacksRef.current.delete(id);
    }

    const now = Date.now();
    const initialPct = opts.progressPct ?? opts.pct ?? 2;
    const initialBytes = opts.transferredBytes ?? opts.completedBytes ?? 0;
    const newTask: TransferTaskItem = {
      id,
      title: opts.title,
      category: opts.category,
      status: 'running',
      progressPct: Math.max(0, Math.min(100, initialPct)),
      transferredBytes: initialBytes,
      totalBytes: opts.totalBytes,
      speedBytesPerSec: 0,
      etaSeconds: null,
      stageText: opts.stageText || opts.subtitle || 'Initializing transfer...',
      startedAt: now,
      updatedAt: now,
      canCancel: Boolean(opts.onCancel),
    };

    setTasks((prev) => {
      const filtered = prev.filter((t) => t.id !== id);
      return [newTask, ...filtered].slice(0, 16);
    });
    return id;
  }, []);

  const updateTask = useCallback((id: string, patch: UpdateTransferPatch) => {
    setTasks((prev) =>
      prev.map((task) => {
        if (task.id !== id || task.status !== 'running') return task;
        const now = Date.now();
        const elapsedSec = Math.max(0.25, (now - task.startedAt) / 1000);
        const rawBytes = patch.transferredBytes ?? patch.completedBytes;
        const transferredBytes = rawBytes ?? task.transferredBytes;
        const totalBytes = patch.totalBytes ?? task.totalBytes;

        const rawSpeed = patch.speedBytesPerSec ?? patch.speedBps;
        let computedSpeed = rawSpeed ?? task.speedBytesPerSec ?? 0;
        if (
          rawSpeed === undefined &&
          transferredBytes !== undefined &&
          transferredBytes > 0
        ) {
          computedSpeed = transferredBytes / elapsedSec;
        }

        const rawPct = patch.progressPct ?? patch.pct;
        let computedPct = rawPct ?? task.progressPct;
        if (
          rawPct === undefined &&
          transferredBytes !== undefined &&
          totalBytes !== undefined &&
          totalBytes > 0
        ) {
          computedPct = Math.min(99, Math.round((transferredBytes / totalBytes) * 100));
        }

        const rawEta = patch.etaSeconds !== undefined ? patch.etaSeconds : patch.etaSec;
        let computedEta = rawEta !== undefined ? rawEta : task.etaSeconds;
        if (
          rawEta === undefined &&
          transferredBytes !== undefined &&
          totalBytes !== undefined &&
          totalBytes > transferredBytes &&
          computedSpeed > 0
        ) {
          computedEta = (totalBytes - transferredBytes) / computedSpeed;
        }

        return {
          ...task,
          title: patch.title ?? task.title,
          stageText: patch.stageText ?? patch.subtitle ?? task.stageText,
          progressPct: Math.max(0, Math.min(100, Math.round(computedPct))),
          transferredBytes,
          totalBytes,
          speedBytesPerSec: computedSpeed,
          etaSeconds: computedEta,
          updatedAt: now,
        };
      })
    );
  }, []);

  const completeTask = useCallback((id: string, finalStageText?: string) => {
    cancelCallbacksRef.current.delete(id);
    setTasks((prev) =>
      prev.map((task) =>
        task.id === id
          ? {
              ...task,
              status: 'completed',
              progressPct: 100,
              transferredBytes: task.totalBytes ?? task.transferredBytes,
              etaSeconds: 0,
              stageText: finalStageText ?? 'Completed (100%)',
              updatedAt: Date.now(),
              canCancel: false,
            }
          : task
      )
    );
  }, []);

  const failTask = useCallback((id: string, errorStageText: string) => {
    cancelCallbacksRef.current.delete(id);
    setTasks((prev) =>
      prev.map((task) =>
        task.id === id
          ? {
              ...task,
              status: 'error',
              etaSeconds: null,
              stageText: errorStageText,
              updatedAt: Date.now(),
              canCancel: false,
            }
          : task
      )
    );
  }, []);

  const cancelTask = useCallback((id: string) => {
    const fn = cancelCallbacksRef.current.get(id);
    cancelCallbacksRef.current.delete(id);
    if (fn) {
      try {
        fn();
      } catch {
        // Ignore abort callback error
      }
    }
    setTasks((prev) =>
      prev.map((task) =>
        task.id === id
          ? {
              ...task,
              status: 'cancelled',
              etaSeconds: null,
              stageText: 'Cancelled by operator',
              updatedAt: Date.now(),
              canCancel: false,
            }
          : task
      )
    );
  }, []);

  const dismissTask = useCallback((id: string) => {
    cancelCallbacksRef.current.delete(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearCompletedTasks = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status === 'running'));
  }, []);

  const activeTasks = useMemo(
    () => tasks.filter((t) => t.status === 'running'),
    [tasks]
  );

  const overallPct = useMemo(() => {
    if (activeTasks.length === 0) return 0;
    const sum = activeTasks.reduce((acc, t) => acc + t.progressPct, 0);
    return Math.round(sum / activeTasks.length);
  }, [activeTasks]);

  const totalSpeedBytesPerSec = useMemo(
    () => activeTasks.reduce((acc, t) => acc + (t.speedBytesPerSec || 0), 0),
    [activeTasks]
  );

  const value = useMemo<TransferProgressContextValue>(
    () => ({
      tasks,
      activeTasks,
      overallPct,
      totalSpeedBytesPerSec,
      dockOpen,
      setDockOpen,
      startTask,
      updateTask,
      completeTask,
      failTask,
      cancelTask,
      dismissTask,
      clearCompletedTasks,
    }),
    [
      tasks,
      activeTasks,
      overallPct,
      totalSpeedBytesPerSec,
      dockOpen,
      startTask,
      updateTask,
      completeTask,
      failTask,
      cancelTask,
      dismissTask,
      clearCompletedTasks,
    ]
  );

  return (
    <TransferProgressContext.Provider value={value}>
      {children}
    </TransferProgressContext.Provider>
  );
}

export function useTransferProgress(): TransferProgressContextValue {
  const ctx = useContext(TransferProgressContext);
  if (!ctx) {
    throw new Error('useTransferProgress must be used within a TransferProgressProvider');
  }
  return ctx;
}

/**
 * Reusable Inline Determinate Progress Bar with live MB/s speed, byte counter, percentage, and ETA.
 */
export function InlineProgressBar({
  title,
  stageText,
  subtitle,
  progressPct,
  pct,
  transferredBytes,
  completedBytes,
  totalBytes,
  speedBytesPerSec,
  speedBps,
  etaSeconds,
  etaSec,
  status = 'running',
  onCancel,
  compact = false,
}: {
  title: string;
  stageText?: string;
  subtitle?: string;
  progressPct?: number;
  pct?: number;
  transferredBytes?: number;
  completedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  speedBps?: number;
  etaSeconds?: number | null;
  etaSec?: number | null;
  status?: 'running' | 'completed' | 'error' | 'cancelled';
  onCancel?: () => void;
  compact?: boolean;
}) {
  const effectivePct = progressPct ?? pct ?? 0;
  const effectiveStage = stageText ?? subtitle ?? 'Working...';
  const effectiveTransferred = transferredBytes ?? completedBytes;
  const effectiveSpeed = speedBytesPerSec ?? speedBps;
  const effectiveEta = etaSeconds !== undefined ? etaSeconds : etaSec;

  const clampedPct = Math.max(0, Math.min(100, Math.round(effectivePct)));
  const speedText = formatTransferSpeed(effectiveSpeed);
  const etaText = formatEtaCountdown(effectiveEta);
  const hasByteCounts =
    effectiveTransferred !== undefined &&
    totalBytes !== undefined &&
    totalBytes > 0;

  const barColor =
    status === 'error'
      ? 'bg-[#DC2626] dark:bg-[#F85149]'
      : status === 'completed'
        ? 'bg-[#16A34A] dark:bg-[#3FB950]'
        : 'bg-gradient-to-r from-[#0284C7] to-[#38BDF8] dark:from-[#FF4D00] dark:to-[#FF9E00]';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`tui-pane border border-[#38BDF8]/60 dark:border-[#FF8A00]/60 bg-[#F0F9FF] dark:bg-[#140E09] ${
        compact ? 'p-2.5 space-y-1.5' : 'p-3 space-y-2'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {status === 'running' ? (
            <Loader2 className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00] animate-spin shrink-0" />
          ) : status === 'completed' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#3FB950] shrink-0" />
          ) : (
            <XCircle className="w-3.5 h-3.5 text-[#DC2626] dark:text-[#F85149] shrink-0" />
          )}
          <span className="font-semibold text-[#0F172A] dark:text-[#F5E7D6] truncate">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums text-[11px]">
          {hasByteCounts && (
            <span className="text-[#475569] dark:text-[#9E8264]">
              {formatBytesCompact(effectiveTransferred)} / {formatBytesCompact(totalBytes)}
            </span>
          )}
          {speedText && status === 'running' && (
            <span className="text-[#0284C7] dark:text-[#FF8A00] font-semibold">
              {speedText}
            </span>
          )}
          {etaText && status === 'running' && (
            <span className="text-[#64748B] dark:text-[#9E8264]">{etaText}</span>
          )}
          <span className="font-bold text-[#0F172A] dark:text-[#F5E7D6]">
            {clampedPct}%
          </span>
          {onCancel && status === 'running' && (
            <button
              type="button"
              onClick={onCancel}
              className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] text-[#B91C1C] dark:text-[#F85149] hover:bg-[#FEE2E2] dark:hover:bg-[#F85149]/15"
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      <div className="h-2 bg-[#E2E8F0] dark:bg-[#1E140C] overflow-hidden border border-[#CBD5E1] dark:border-[#2C1F12]">
        <div
          className={`h-full transition-all duration-200 ${barColor}`}
          style={{ width: `${clampedPct}%` }}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] text-[#475569] dark:text-[#9E8264] font-mono tabular-nums">
        <span className="truncate">{effectiveStage}</span>
        <span className="uppercase tracking-wider text-[10px]">
          {status === 'running'
            ? 'LIVE STREAM'
            : status === 'completed'
              ? 'READY'
              : status.toUpperCase()}
        </span>
      </div>
    </div>
  );
}

/**
 * Global Top Transfer Dock mounted in the main header ribbon.
 * Displays active downloads, model pulls, installers, RAG indexing, and scans with expandable queue.
 */
export function GlobalTransferDock() {
  const {
    tasks,
    activeTasks,
    overallPct,
    totalSpeedBytesPerSec,
    dockOpen,
    setDockOpen,
    cancelTask,
    dismissTask,
    clearCompletedTasks,
  } = useTransferProgress();

  if (tasks.length === 0) {
    return null;
  }

  const speedLabel = formatTransferSpeed(totalSpeedBytesPerSec);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setDockOpen((o) => !o)}
        aria-label="Toggle Global Transfer Dock"
        className={`inline-flex flex-col justify-center px-2.5 py-1 text-xs tui-pane border transition-colors whitespace-nowrap shrink-0 ${
          activeTasks.length > 0
            ? 'border-[#0284C7] dark:border-[#FF8A00] bg-[#E0F2FE] dark:bg-[#FF8A00]/15 text-[#0369A1] dark:text-[#FF8A00]'
            : 'border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] text-[#475569] dark:text-[#9E8264]'
        }`}
      >
        <div className="flex items-center gap-1.5 font-mono tabular-nums">
          {activeTasks.length > 0 ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Download className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#3FB950] shrink-0" />
          )}
          <span className="font-bold">
            {activeTasks.length > 0
              ? `${activeTasks.length} ACTIVE · ${overallPct}%`
              : `${tasks.length} DONE`}
          </span>
          {speedLabel && activeTasks.length > 0 && (
            <span className="hidden xl:inline text-[10px] opacity-90">
              · {speedLabel}
            </span>
          )}
          {dockOpen ? (
            <ChevronUp className="w-3 h-3 shrink-0" />
          ) : (
            <ChevronDown className="w-3 h-3 shrink-0" />
          )}
        </div>
        {activeTasks.length > 0 && (
          <div className="w-full h-1 bg-[#BAE6FD] dark:bg-[#26160A] mt-1 overflow-hidden">
            <div
              className="h-full bg-[#0284C7] dark:bg-[#FF8A00] transition-all duration-200"
              style={{ width: `${overallPct}%` }}
            />
          </div>
        )}
      </button>

      {dockOpen && (
        <div
          role="region"
          aria-label="Active and recent transfers"
          className="absolute right-0 mt-2 w-[380px] sm:w-[440px] max-w-[92vw] z-50 tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] bg-white dark:bg-[#0E0B08] shadow-xl p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between border-b border-[#E2E8F0] dark:border-[#2C1F12] pb-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#0F172A] dark:text-[#F5E7D6]">
                Transfer & Task Manager ({activeTasks.length} Active / {tasks.length} Total)
              </p>
              <p className="text-[10px] text-[#64748B] dark:text-[#9E8264]">
                Live downloads, model pulls, installers, RAG indexing & scans
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {tasks.some((t) => t.status !== 'running') && (
                <button
                  type="button"
                  onClick={clearCompletedTasks}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold tui-pane border border-[#CBD5E1] dark:border-[#2C1F12] text-[#475569] dark:text-[#9E8264] hover:text-[#0F172A] dark:hover:text-white"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear Done</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDockOpen(false)}
                aria-label="Close Transfer Dock"
                className="p-1 text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto console-scroll space-y-2 pr-1">
            {tasks.map((task) => (
              <div key={task.id} className="relative">
                <InlineProgressBar
                  compact
                  title={task.title}
                  stageText={task.stageText}
                  progressPct={task.progressPct}
                  transferredBytes={task.transferredBytes}
                  totalBytes={task.totalBytes}
                  speedBytesPerSec={task.speedBytesPerSec}
                  etaSeconds={task.etaSeconds}
                  status={task.status}
                  onCancel={
                    task.canCancel && task.status === 'running'
                      ? () => cancelTask(task.id)
                      : undefined
                  }
                />
                {task.status !== 'running' && (
                  <button
                    type="button"
                    onClick={() => dismissTask(task.id)}
                    aria-label={`Dismiss ${task.title}`}
                    className="absolute top-2 right-2 p-0.5 text-[#64748B] hover:text-[#0F172A] dark:hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
