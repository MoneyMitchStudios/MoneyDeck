import React, { useState } from 'react';
import { Clock, Play, Plus, Power, Trash2, Bell, History } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import type { AgentConfig, SavedScript, ScheduledJob } from '../types/moneydeck';

interface ScheduledJobsPanelProps {
  token: string;
  jobs: ScheduledJob[];
  scripts: SavedScript[];
  agents: AgentConfig[];
  onJobsUpdated: (jobs: ScheduledJob[]) => void;
  onRefreshAudit: () => void;
}

const INTERVAL_OPTIONS = [
  { value: 5, label: 'Every 5 min' },
  { value: 15, label: 'Every 15 min' },
  { value: 30, label: 'Every 30 min' },
  { value: 60, label: 'Every 1 hour' },
  { value: 360, label: 'Every 6 hours' },
  { value: 1440, label: 'Daily (24h)' },
];

const CRON_PRESETS = [
  { label: 'Every 5m', expr: '*/5 * * * *' },
  { label: 'Hourly', expr: '0 * * * *' },
  { label: 'Weekdays 9 AM', expr: '0 9 * * 1-5' },
];

export function ScheduledJobsPanel({
  token,
  jobs,
  scripts,
  agents,
  onJobsUpdated,
  onRefreshAudit,
}: ScheduledJobsPanelProps) {
  const { mText, mUrl } = usePrivacy();
  const { pushToast } = useToast();

  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [macroId, setMacroId] = useState('');
  const [scheduleType, setScheduleType] = useState<'interval' | 'cron'>('interval');
  const [intervalMinutes, setIntervalMinutes] = useState(15);
  const [cronExpression, setCronExpression] = useState('*/5 * * * *');
  const [alertWebhookUrl, setAlertWebhookUrl] = useState('');
  const [aiWatchdogAgentId, setAiWatchdogAgentId] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleSelectMacro(id: string) {
    setMacroId(id);
    const found = scripts.find((s) => s.id === id);
    if (found) {
      if (!name.trim()) setName(found.name);
      setCommand(found.command);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !command.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.createJob(token, {
        name: name.trim(),
        macroId: macroId || null,
        command: command.trim(),
        intervalMinutes,
        cronExpression: scheduleType === 'cron' ? cronExpression.trim() : null,
        alertWebhookUrl: alertWebhookUrl.trim() || null,
        enabled,
        aiWatchdogAgentId: aiWatchdogAgentId || null,
      });
      onJobsUpdated([res.job, ...jobs]);
      setName('');
      setCommand('');
      setMacroId('');
      setAiWatchdogAgentId('');
      setAlertWebhookUrl('');
      setIntervalMinutes(15);
      setScheduleType('interval');
      setFormOpen(false);
      pushToast(`Scheduled job "${res.job.name}" created.`, 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create scheduled job.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(job: ScheduledJob) {
    try {
      const res = await api.updateJob(token, job.id, { enabled: !job.enabled });
      onJobsUpdated(jobs.map((j) => (j.id === job.id ? res.job : j)));
    } catch {
      // Ignore
    }
  }

  async function handleRunNow(job: ScheduledJob) {
    if (runningId) return;
    setRunningId(job.id);
    setError(null);
    try {
      const res = await api.runJobNow(token, job.id);
      onJobsUpdated(jobs.map((j) => (j.id === job.id ? res.job : j)));
      onRefreshAudit();
      pushToast(`Executed "${job.name}" (exit ${res.job.lastExitCode ?? 0})`, 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to execute job.');
    } finally {
      setRunningId(null);
    }
  }

  async function handleDelete(job: ScheduledJob) {
    try {
      await api.deleteJob(token, job.id);
      onJobsUpdated(jobs.filter((j) => j.id !== job.id));
      pushToast(`Deleted schedule "${job.name}"`, 'info');
    } catch {
      // Ignore
    }
  }

  return (
    <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden font-mono">
      <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
            Scheduled Automation Jobs &amp; Watchdogs
          </h2>
          <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
            {jobs.filter((j) => j.enabled).length} active / {jobs.length} total · interval or 5-field cron · optional webhook alerts
          </p>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{formOpen ? 'Close Form' : 'New Schedule'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="mx-4 mt-3 px-3 py-2 text-xs tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]">
          {error}
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={handleCreate}
          className="p-4 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="job-macro" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                Load from Saved Macro (Optional)
              </label>
              <select
                id="job-macro"
                value={macroId}
                onChange={(e) => handleSelectMacro(e.target.value)}
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              >
                <option value="">Custom PowerShell Command</option>
                {scripts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="job-name" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                Job Name
              </label>
              <input
                id="job-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Hourly Workspace Check"
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                  Schedule Trigger
                </label>
                <div className="flex gap-1 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setScheduleType('interval')}
                    className={`px-1.5 py-0.5 border ${
                      scheduleType === 'interval'
                        ? 'border-[#0284C7] text-[#0369A1] dark:border-[#FF8A00] dark:text-[#FF8A00] font-semibold'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B]'
                    }`}
                  >
                    Interval
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleType('cron')}
                    className={`px-1.5 py-0.5 border ${
                      scheduleType === 'cron'
                        ? 'border-[#0284C7] text-[#0369A1] dark:border-[#FF8A00] dark:text-[#FF8A00] font-semibold'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B]'
                    }`}
                  >
                    Cron
                  </button>
                </div>
              </div>
              {scheduleType === 'interval' ? (
                <select
                  id="job-interval"
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  {INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="space-y-1">
                  <input
                    id="job-cron"
                    type="text"
                    value={cronExpression}
                    onChange={(e) => setCronExpression(e.target.value)}
                    placeholder="*/5 * * * *"
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  />
                  <div className="flex flex-wrap gap-1">
                    {CRON_PRESETS.map((p) => (
                      <button
                        key={p.expr}
                        type="button"
                        onClick={() => setCronExpression(p.expr)}
                        className="px-1.5 py-0.5 text-[10px] border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#0284C7] dark:hover:border-[#FF8A00]"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="job-cmd" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                PowerShell Command
              </label>
              <input
                id="job-cmd"
                type="text"
                required
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="e.g. Get-Volume"
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs text-[#1E6F3C] dark:text-[#3FB950]"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="job-watchdog" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                AI Watchdog Agent (Optional)
              </label>
              <select
                id="job-watchdog"
                value={aiWatchdogAgentId}
                onChange={(e) => setAiWatchdogAgentId(e.target.value)}
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              >
                <option value="">None (Command Only)</option>
                {agents.filter((a) => a.active).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="job-webhook" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                Alert Webhook URL (Optional, on non-zero exit)
              </label>
              <input
                id="job-webhook"
                type="url"
                value={alertWebhookUrl}
                onChange={(e) => setAlertWebhookUrl(e.target.value)}
                placeholder="https://hooks.example.com/..."
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#111820] dark:text-[#C9D1D9] cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="accent-[#1E6F3C] dark:accent-[#3FB950]"
              />
              <span>Enable immediately</span>
            </label>
            <button
              type="submit"
              disabled={saving || !name.trim() || !command.trim()}
              className="px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
            >
              {saving ? 'Saving...' : 'Create Job'}
            </button>
          </div>
        </form>
      )}

      <div className="p-4 space-y-3">
        {jobs.length === 0 ? (
          <p className="py-8 text-center text-xs text-[#64748B] dark:text-[#8B98A5]">
            No scheduled jobs configured yet. Click New Schedule to automate a recurring PowerShell check.
          </p>
        ) : (
          jobs.map((job) => {
            const historyCount = job.runHistory?.length ?? 0;
            const isExpanded = expandedHistoryId === job.id;
            return (
              <article
                key={job.id}
                className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Clock className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF]" aria-hidden="true" />
                      <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                        {job.name}
                      </h3>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 tui-pane border ${
                          job.enabled
                            ? 'border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                            : 'border-[#64748B]/40 text-[#64748B] dark:text-[#8B98A5]'
                        }`}
                      >
                        {job.enabled
                          ? job.cronExpression
                            ? `Cron: ${job.cronExpression}`
                            : `Active · every ${job.intervalMinutes}m`
                          : 'Paused'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] mt-1 tabular-nums">
                      Runs: {job.runCount}
                      {job.lastRunAt
                        ? ` · Last: ${new Date(job.lastRunAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })} (exit ${job.lastExitCode ?? '?'})`
                        : ' · Never run'}
                      {job.nextRunAt && job.enabled && !job.cronExpression
                        ? ` · Next: ${new Date(job.nextRunAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {historyCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setExpandedHistoryId(isExpanded ? null : job.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#C9D1D9]"
                      >
                        <History className="w-3 h-3" aria-hidden="true" />
                        <span>History ({historyCount})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRunNow(job)}
                      disabled={runningId === job.id}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                    >
                      <Play className="w-3 h-3" aria-hidden="true" />
                      <span>{runningId === job.id ? 'Running...' : 'Run Now'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggle(job)}
                      aria-label={job.enabled ? `Pause ${job.name}` : `Enable ${job.name}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3]"
                    >
                      <Power className="w-3 h-3" aria-hidden="true" />
                      <span>{job.enabled ? 'Pause' : 'Enable'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(job)}
                      aria-label={`Delete ${job.name}`}
                      className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] hover:border-[#F85149] hover:text-[#F85149]"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="tui-pane border border-[#263038] bg-[#07090B] px-3 py-1.5 text-[11px] text-[#3FB950] break-all">
                  {mText(job.command)}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  {job.aiWatchdogAgentId && (
                    <span className="text-[#1D4ED8] dark:text-[#58A6FF]">
                      AI Watchdog: {agents.find((a) => a.id === job.aiWatchdogAgentId)?.name ?? job.aiWatchdogAgentId}
                    </span>
                  )}
                  {job.alertWebhookUrl && (
                    <span className="inline-flex items-center gap-1 text-[#B45309] dark:text-[#FF8A00]">
                      <Bell className="w-3 h-3" aria-hidden="true" />
                      Webhook: {mUrl(job.alertWebhookUrl)}
                    </span>
                  )}
                </div>

                {job.lastSummary && (
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate">
                    Last Output: {mText(job.lastSummary)}
                  </p>
                )}

                {job.lastAiSummary && (
                  <div className="px-2.5 py-1.5 tui-pane border border-[#FF8A00]/50 bg-[#FFFBEB] dark:bg-[#140F0A] text-[11px] text-[#B45309] dark:text-[#FF8A00]">
                    AI Watchdog Note: {job.lastAiSummary}
                  </div>
                )}

                {isExpanded && job.runHistory && job.runHistory.length > 0 && (
                  <div className="border-t border-[#CBD2D9] dark:border-[#263038] pt-2 space-y-1">
                    <p className="text-[10px] font-bold uppercase text-[#64748B] dark:text-[#8B98A5]">
                      Recent Run History (Latest {job.runHistory.length})
                    </p>
                    <div className="divide-y divide-[#CBD2D9]/60 dark:divide-[#263038]/60 text-[11px]">
                      {job.runHistory.map((run, idx) => (
                        <div key={`${run.timestamp}-${idx}`} className="py-1 flex items-center justify-between gap-2">
                          <span className="text-[#64748B] dark:text-[#8B98A5] tabular-nums shrink-0">
                            {new Date(run.timestamp).toLocaleString()}
                          </span>
                          <span className="truncate flex-1 text-[#111820] dark:text-[#C9D1D9]">
                            {mText(run.summary)}
                          </span>
                          <span
                            className={`tabular-nums font-semibold shrink-0 ${
                              run.exitCode === 0
                                ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                                : 'text-[#B91C1C] dark:text-[#F85149]'
                            }`}
                          >
                            exit {run.exitCode} · {run.durationMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
