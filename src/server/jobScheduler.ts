import type {
  AgentConfig,
  ApiConnectionConfig,
  AppPermission,
  AutoLockMinutes,
  DeckSettings,
  ExecutionMode,
  ReasoningPreset,
  SavedScript,
  ScheduledJob,
  WorkspaceBookmark,
} from '../types/moneydeck.ts';
import { DEFAULT_SETTINGS } from './defaults.ts';

const VALID_AUTOLOCK = new Set<AutoLockMinutes>([0, 5, 15, 60]);
const VALID_PRESETS = new Set<ReasoningPreset>(['fast', 'balanced', 'deep', 'max']);
const VALID_FONT_SIZES = new Set<11 | 12 | 13 | 14>([11, 12, 13, 14]);

function sanitizeRuleList(raw: unknown): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\r\n,]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 120);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length >= 40) break;
  }
  return out;
}

function sanitizeBookmarks(raw: unknown, fallback: WorkspaceBookmark[]): WorkspaceBookmark[] {
  if (!Array.isArray(raw)) return fallback;
  const out: WorkspaceBookmark[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<WorkspaceBookmark>;
    const name = typeof e.name === 'string' ? e.name.trim().slice(0, 50) : '';
    const rel =
      typeof e.relativePath === 'string'
        ? e.relativePath.trim().replace(/\\/g, '/').replace(/^\/+/, '').slice(0, 200)
        : '';
    if (!name || rel.includes('..') || seen.has(rel)) continue;
    seen.add(rel);
    out.push({
      id: typeof e.id === 'string' && e.id.trim() ? e.id.trim().slice(0, 40) : `bm-${out.length + 1}`,
      name,
      relativePath: rel,
    });
    if (out.length >= 20) break;
  }
  return out.length > 0 ? out : fallback;
}

export function sanitizeDeckSettings(
  raw: unknown,
  current: DeckSettings = DEFAULT_SETTINGS
): DeckSettings {
  if (!raw || typeof raw !== 'object') return { ...current };
  const input = raw as Partial<DeckSettings>;

  const autoLockMinutes = VALID_AUTOLOCK.has(input.autoLockMinutes as AutoLockMinutes)
    ? (input.autoLockMinutes as AutoLockMinutes)
    : current.autoLockMinutes;

  const rawTimeout = Number(input.commandTimeoutSec);
  const commandTimeoutSec = Number.isFinite(rawTimeout)
    ? Math.max(10, Math.min(120, Math.round(rawTimeout)))
    : current.commandTimeoutSec;

  const customDenylist =
    input.customDenylist !== undefined ? sanitizeRuleList(input.customDenylist) : current.customDenylist;
  const customAllowlist =
    input.customAllowlist !== undefined ? sanitizeRuleList(input.customAllowlist) : current.customAllowlist;

  const clampPct = (val: unknown, fb: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(40, Math.min(99, Math.round(n))) : fb;
  };
  const clampTemp = (val: unknown, fb: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(50, Math.min(105, Math.round(n))) : fb;
  };

  const alerts = {
    cpuPct: clampPct(input.alerts?.cpuPct, current.alerts.cpuPct),
    ramPct: clampPct(input.alerts?.ramPct, current.alerts.ramPct),
    gpuTempC: clampTemp(input.alerts?.gpuTempC, current.alerts.gpuTempC),
    diskPct: clampPct(input.alerts?.diskPct, current.alerts.diskPct),
  };

  const reasoningPreset = VALID_PRESETS.has(input.ai?.reasoningPreset as ReasoningPreset)
    ? (input.ai!.reasoningPreset as ReasoningPreset)
    : current.ai.reasoningPreset;

  const failoverConnectionIds = Array.isArray(input.ai?.failoverConnectionIds)
    ? input.ai!.failoverConnectionIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim())
        .slice(0, 6)
    : current.ai.failoverConnectionIds;

  const globalSystemInstructions =
    typeof input.ai?.globalSystemInstructions === 'string'
      ? input.ai.globalSystemInstructions.trim().slice(0, 1200)
      : current.ai.globalSystemInstructions;

  const fontSizePx = VALID_FONT_SIZES.has(input.terminal?.fontSizePx as 11 | 12 | 13 | 14)
    ? (input.terminal!.fontSizePx as 11 | 12 | 13 | 14)
    : current.terminal.fontSizePx;

  const lineWrap =
    typeof input.terminal?.lineWrap === 'boolean'
      ? input.terminal.lineWrap
      : current.terminal.lineWrap;

  const bookmarks =
    input.bookmarks !== undefined
      ? sanitizeBookmarks(input.bookmarks, current.bookmarks)
      : current.bookmarks;

  return {
    autoLockMinutes,
    commandTimeoutSec,
    customDenylist,
    customAllowlist,
    alerts,
    ai: {
      reasoningPreset,
      failoverConnectionIds,
      globalSystemInstructions,
    },
    terminal: {
      fontSizePx,
      lineWrap,
    },
    bookmarks,
  };
}

export function computeNextRunIso(intervalMinutes: number, fromMs = Date.now()): string {
  const safeMinutes = Math.max(1, Math.min(1440, Math.round(intervalMinutes)));
  return new Date(fromMs + safeMinutes * 60_000).toISOString();
}

function matchCronField(field: string, value: number, min: number, max: number): boolean {
  const parts = field.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return false;
    if (part === '*') return true;
    const stepMatch = /^(\*|\d+-\d+)\/(\d+)$/.exec(part);
    if (stepMatch) {
      const step = Number(stepMatch[2]);
      if (!Number.isInteger(step) || step <= 0) return false;
      if (stepMatch[1] === '*') {
        if ((value - min) % step === 0) return true;
      } else {
        const [a, b] = stepMatch[1].split('-').map(Number);
        if (value >= a && value <= b && (value - a) % step === 0) return true;
      }
      continue;
    }
    const rangeMatch = /^(\d+)-(\d+)$/.exec(part);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a >= min && b <= max && a <= b && value >= a && value <= b) return true;
      continue;
    }
    if (/^\d+$/.test(part)) {
      const num = Number(part);
      if (num >= min && num <= max && value === num) return true;
    }
  }
  return false;
}

export function validateCronExpression(expr: string): { valid: boolean; error?: string } {
  const trimmed = expr.trim();
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    return { valid: false, error: 'Cron must have 5 space-separated fields: min hour dom mon dow.' };
  }
  const bounds: Array<[number, number, string]> = [
    [0, 59, 'minute'],
    [0, 23, 'hour'],
    [1, 31, 'day-of-month'],
    [1, 12, 'month'],
    [0, 6, 'day-of-week'],
  ];
  for (let i = 0; i < 5; i++) {
    const f = fields[i];
    if (!/^[\d*,/-]+$/.test(f)) {
      return { valid: false, error: `Invalid characters in ${bounds[i][2]} field "${f}".` };
    }
    let matchedAny = false;
    for (let v = bounds[i][0]; v <= bounds[i][1]; v++) {
      if (matchCronField(f, v, bounds[i][0], bounds[i][1])) {
        matchedAny = true;
        break;
      }
    }
    if (!matchedAny) {
      return { valid: false, error: `Field "${f}" does not match any valid ${bounds[i][2]} (${bounds[i][0]}-${bounds[i][1]}).` };
    }
  }
  return { valid: true };
}

export function matchesCronExpression(expr: string, date: Date): boolean {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return (
    matchCronField(fields[0], date.getMinutes(), 0, 59) &&
    matchCronField(fields[1], date.getHours(), 0, 23) &&
    matchCronField(fields[2], date.getDate(), 1, 31) &&
    matchCronField(fields[3], date.getMonth() + 1, 1, 12) &&
    matchCronField(fields[4], date.getDay(), 0, 6)
  );
}

export function isJobDue(job: ScheduledJob, nowMs = Date.now()): boolean {
  if (!job.enabled) return false;
  if (job.cronExpression && job.cronExpression.trim()) {
    const nowDate = new Date(nowMs);
    if (!matchesCronExpression(job.cronExpression, nowDate)) return false;
    // Prevent running twice within the same minute
    if (job.lastRunAt) {
      const lastMs = Date.parse(job.lastRunAt);
      if (!Number.isNaN(lastMs) && nowMs - lastMs < 55_000) return false;
    }
    return true;
  }
  if (!job.nextRunAt) return true;
  const dueMs = Date.parse(job.nextRunAt);
  if (Number.isNaN(dueMs)) return true;
  return nowMs >= dueMs;
}

export function appendJobRunHistory(
  job: ScheduledJob,
  record: NonNullable<ScheduledJob['runHistory']>[number]
): NonNullable<ScheduledJob['runHistory']> {
  const existing = Array.isArray(job.runHistory) ? job.runHistory : [];
  return [record, ...existing].slice(0, 15);
}

export interface SafeBackupBundle {
  schemaVersion: 1;
  exportedAt: string;
  app: 'MoneyDeck';
  executionMode: ExecutionMode;
  settings: DeckSettings;
  apps: AppPermission[];
  agents: AgentConfig[];
  scripts: SavedScript[];
  jobs: ScheduledJob[];
  connections: Omit<ApiConnectionConfig, 'secretConfigured'>[];
}

export function buildSafeSettingsBackup(state: {
  executionMode: ExecutionMode;
  settings: DeckSettings;
  apps: AppPermission[];
  agents: AgentConfig[];
  scripts: SavedScript[];
  jobs: ScheduledJob[];
  connections: ApiConnectionConfig[];
}): SafeBackupBundle {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    app: 'MoneyDeck',
    executionMode: state.executionMode,
    settings: state.settings,
    apps: state.apps,
    agents: state.agents,
    scripts: state.scripts,
    jobs: state.jobs,
    connections: state.connections.map(({ secretConfigured: _ignored, ...rest }) => rest),
  };
}

export function validateBackupRestorePayload(
  raw: unknown,
  currentSettings: DeckSettings
): {
  ok: true;
  data: {
    executionMode?: ExecutionMode;
    settings?: DeckSettings;
    scripts?: SavedScript[];
    jobs?: ScheduledJob[];
    agents?: AgentConfig[];
    apps?: AppPermission[];
    connections?: ApiConnectionConfig[];
  };
} | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Backup payload must be a valid JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  if ((obj.app !== 'MoneyDeck' && obj.app !== 'CommandDeck') || obj.schemaVersion !== 1) {
    return { ok: false, error: 'Unsupported backup format. Export a backup from MoneyDeck first.' };
  }

  const validModes = new Set<ExecutionMode>(['safe-allowlist', 'approval-required', 'full-access']);
  const executionMode = validModes.has(obj.executionMode as ExecutionMode)
    ? (obj.executionMode as ExecutionMode)
    : undefined;

  const settings = obj.settings ? sanitizeDeckSettings(obj.settings, currentSettings) : undefined;
  const scripts = Array.isArray(obj.scripts) ? (obj.scripts as SavedScript[]).slice(0, 100) : undefined;
  const jobs = Array.isArray(obj.jobs) ? (obj.jobs as ScheduledJob[]).slice(0, 50) : undefined;
  const agents = Array.isArray(obj.agents) ? (obj.agents as AgentConfig[]).slice(0, 50) : undefined;
  const apps = Array.isArray(obj.apps) ? (obj.apps as AppPermission[]).slice(0, 80) : undefined;
  const connections = Array.isArray(obj.connections)
    ? (obj.connections as ApiConnectionConfig[])
        .filter(
          (c) =>
            c &&
            typeof c === 'object' &&
            typeof c.id === 'string' &&
            typeof c.name === 'string' &&
            typeof c.provider === 'string'
        )
        .slice(0, 30)
    : undefined;

  return {
    ok: true,
    data: { executionMode, settings, scripts, jobs, agents, apps, connections },
  };
}
