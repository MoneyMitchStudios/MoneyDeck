import React, { useMemo, useState } from 'react';
import {
  Play,
  Pin,
  PinOff,
  Plus,
  Trash2,
  Copy,
  Search,
  Check,
  Terminal,
  Clock,
  Tag,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { ScheduledJobsPanel } from './ScheduledJobsPanel';
import type { AgentConfig, SavedScript, ScheduledJob } from '../types/moneydeck';

interface ScriptsViewProps {
  token: string;
  scripts: SavedScript[];
  jobs: ScheduledJob[];
  agents: AgentConfig[];
  onScriptsUpdated: (scripts: SavedScript[]) => void;
  onJobsUpdated: (jobs: ScheduledJob[]) => void;
  onRunScriptInWorkbench: (script: SavedScript) => void;
  onRefreshAudit: () => void;
}

const CATEGORIES: Array<'All' | SavedScript['category']> = [
  'All',
  'Diagnostics',
  'Storage',
  'IIS & Services',
  'Git & Dev',
  'Custom',
];

function extractTemplateVars(command: string): string[] {
  const found = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;
  let match: RegExpExecArray | null = re.exec(command);
  while (match) {
    found.add(match[1]);
    match = re.exec(command);
  }
  return Array.from(found);
}

export function ScriptsView({
  token,
  scripts,
  jobs,
  agents,
  onScriptsUpdated,
  onJobsUpdated,
  onRunScriptInWorkbench,
  onRefreshAudit,
}: ScriptsViewProps) {
  const { mText } = usePrivacy();
  const { pushToast } = useToast();

  const [sectionTab, setSectionTab] = useState<'macros' | 'jobs'>('macros');
  const [categoryFilter, setCategoryFilter] = useState<'All' | SavedScript['category']>('All');
  const [tagFilter, setTagFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<SavedScript['category']>('Custom');
  const [command, setCommand] = useState('');
  const [chainedText, setChainedText] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [description, setDescription] = useState('');
  const [pinned, setPinned] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Parameterized macro modal state
  const [paramModalScript, setParamModalScript] = useState<SavedScript | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, string>>({});

  const allTags = useMemo(() => {
    const set = new Set<string>();
    scripts.forEach((s) => (s.tags ?? []).forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [scripts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scripts.filter((s) => {
      if (categoryFilter !== 'All' && s.category !== categoryFilter) return false;
      if (tagFilter !== 'All' && !(s.tags ?? []).includes(tagFilter)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [scripts, categoryFilter, tagFilter, search]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !command.trim() || saving) return;
    setSaving(true);
    setError(null);
    const parsedTags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 8);
    const chainedCommands = chainedText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 8);
    const detectedVars = extractTemplateVars([command, ...chainedCommands].join('\n'));
    try {
      const res = await api.createScript(token, {
        name: name.trim(),
        category,
        command: command.trim(),
        description: description.trim() || 'Custom saved PowerShell macro.',
        pinned,
        tags: parsedTags.length > 0 ? parsedTags : undefined,
        chainedCommands: chainedCommands.length > 0 ? chainedCommands : undefined,
        parameters: detectedVars.length > 0 ? detectedVars : undefined,
      });
      onScriptsUpdated([res.script, ...scripts]);
      setName('');
      setCommand('');
      setChainedText('');
      setTagsText('');
      setDescription('');
      setPinned(true);
      setFormOpen(false);
      pushToast(`Saved macro "${res.script.name}"`, 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save macro.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePin(script: SavedScript) {
    try {
      const res = await api.updateScript(token, script.id, { pinned: !script.pinned });
      onScriptsUpdated(scripts.map((s) => (s.id === script.id ? res.script : s)));
    } catch {
      // Ignore transient error
    }
  }

  async function handleDelete(script: SavedScript) {
    try {
      await api.deleteScript(token, script.id);
      onScriptsUpdated(scripts.filter((s) => s.id !== script.id));
      pushToast(`Removed macro "${script.name}"`, 'info');
    } catch {
      // Ignore transient error
    }
  }

  function handleCopy(id: string, cmd: string) {
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  }

  function buildCombinedCommand(script: SavedScript): string {
    if (script.chainedCommands && script.chainedCommands.length > 0) {
      return [script.command, ...script.chainedCommands].join('; ');
    }
    return script.command;
  }

  function handleRunClick(script: SavedScript) {
    const combined = buildCombinedCommand(script);
    const vars = extractTemplateVars(combined);
    if (vars.length > 0) {
      const initial: Record<string, string> = {};
      vars.forEach((v) => {
        initial[v] = '';
      });
      setParamValues(initial);
      setParamModalScript(script);
      return;
    }
    onRunScriptInWorkbench({ ...script, command: combined });
  }

  function handleConfirmParamRun(e: React.FormEvent) {
    e.preventDefault();
    if (!paramModalScript) return;
    let resolved = buildCombinedCommand(paramModalScript);
    for (const [key, val] of Object.entries(paramValues)) {
      const safeVal = val.trim();
      resolved = resolved.replace(new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`, 'g'), safeVal);
    }
    const toRun: SavedScript = { ...paramModalScript, command: resolved };
    setParamModalScript(null);
    onRunScriptInWorkbench(toRun);
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Dual Sub-Tabs: Saved Macros | Scheduled Jobs */}
      <div
        role="tablist"
        aria-label="Macros and Scheduled Jobs"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'macros'}
          onClick={() => setSectionTab('macros')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
            sectionTab === 'macros'
              ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
              : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
          }`}
        >
          <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Saved Macros ({scripts.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'jobs'}
          onClick={() => setSectionTab('jobs')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
            sectionTab === 'jobs'
              ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
              : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
          }`}
        >
          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Scheduled Jobs ({jobs.filter((j) => j.enabled).length} active)</span>
        </button>
      </div>

      {sectionTab === 'jobs' ? (
        <ScheduledJobsPanel
          token={token}
          jobs={jobs}
          scripts={scripts}
          agents={agents}
          onJobsUpdated={onJobsUpdated}
          onRefreshAudit={onRefreshAudit}
        />
      ) : (
        <>
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Saved PowerShell Macros &amp; Chained Runbooks
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                  {scripts.length} saved · {scripts.filter((s) => s.pinned).length} pinned · supports {'{{param}}'} placeholders &amp; multi-step chains
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFormOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{formOpen ? 'Close Form' : 'New Macro'}</span>
              </button>
            </div>

            {formOpen && (
              <form
                onSubmit={handleCreate}
                className="p-4 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] space-y-3"
              >
                {error && (
                  <div
                    role="alert"
                    className="text-xs text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#FECACA] dark:border-[#F85149]/50 tui-pane px-3 py-2"
                  >
                    {error}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2 space-y-1">
                    <label htmlFor="macro-name" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Macro Name
                    </label>
                    <input
                      id="macro-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Inspect Service {{serviceName}}"
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="macro-category" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Category
                    </label>
                    <select
                      id="macro-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as SavedScript['category'])}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                    >
                      {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="macro-command" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                    Primary PowerShell Command (use {'{{varName}}'} for runtime prompts)
                  </label>
                  <input
                    id="macro-command"
                    type="text"
                    required
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="e.g. Get-Service -Name {{serviceName}}"
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs text-[#111820] dark:text-[#3FB950]"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="macro-chained" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Chained Follow-up Steps (Optional, 1 command per line)
                    </label>
                    <textarea
                      id="macro-chained"
                      rows={2}
                      value={chainedText}
                      onChange={(e) => setChainedText(e.target.value)}
                      placeholder="Get-EventLog -LogName Application -Newest 5"
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="space-y-1">
                      <label htmlFor="macro-tags" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                        Tags (comma-separated)
                      </label>
                      <input
                        id="macro-tags"
                        type="text"
                        value={tagsText}
                        onChange={(e) => setTagsText(e.target.value)}
                        placeholder="iis, triage, daily"
                        className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="macro-description" className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                        Description
                      </label>
                      <input
                        id="macro-description"
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Briefly describe what this command inspects or automates"
                        className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-3 py-1.5 text-xs text-[#111820] dark:text-[#E6EDF3]"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-[#111820] dark:text-[#C9D1D9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pinned}
                      onChange={(e) => setPinned(e.target.checked)}
                      className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                    />
                    <span>Pin to Workbench Quick Bar</span>
                  </label>

                  <button
                    type="submit"
                    disabled={saving || !name.trim() || !command.trim()}
                    className="px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45 whitespace-nowrap"
                  >
                    {saving ? 'Saving...' : 'Save Macro'}
                  </button>
                </div>
              </form>
            )}

            {/* Category & Tag Filter Bar */}
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-2.5 py-1 text-[11px] tui-pane border transition-colors whitespace-nowrap ${
                        categoryFilter === cat
                          ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                          : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="relative w-56">
                  <Search
                    className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <label htmlFor="macro-search-input" className="sr-only">
                    Search saved macros
                  </label>
                  <input
                    id="macro-search-input"
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search macros & tags..."
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] pl-8 pr-2.5 py-1 text-[11px]"
                  />
                </div>
              </div>

              {allTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="inline-flex items-center gap-1 text-[#64748B] dark:text-[#8B98A5]">
                    <Tag className="w-3 h-3" aria-hidden="true" />
                    Tags:
                  </span>
                  <button
                    type="button"
                    onClick={() => setTagFilter('All')}
                    className={`px-2 py-0.5 border tui-pane ${
                      tagFilter === 'All'
                        ? 'border-[#0284C7] text-[#0369A1] bg-[#E0F2FE] dark:border-[#FF8A00] dark:text-[#FF8A00] dark:bg-[#FF8A00]/15 font-semibold'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                    }`}
                  >
                    All
                  </button>
                  {allTags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTagFilter(t)}
                      className={`px-2 py-0.5 border tui-pane ${
                        tagFilter === t
                          ? 'border-[#0284C7] text-[#0369A1] bg-[#E0F2FE] dark:border-[#FF8A00] dark:text-[#FF8A00] dark:bg-[#FF8A00]/15 font-semibold'
                          : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                      }`}
                    >
                      #{t}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Macro Cards Grid */}
            <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filtered.length === 0 ? (
                <div className="lg:col-span-2 py-10 text-center text-xs text-[#64748B] dark:text-[#8B98A5]">
                  No macros match your filter. Click New Macro to store a reusable PowerShell command.
                </div>
              ) : (
                filtered.map((script) => {
                  const combined = buildCombinedCommand(script);
                  const templateVars = extractTemplateVars(combined);
                  return (
                    <article
                      key={script.id}
                      className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3] truncate">
                              {script.name}
                            </h3>
                            <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                              {script.category}
                              {script.pinned ? ' · pinned' : ''}
                              {templateVars.length > 0 ? ` · ${templateVars.length} param(s)` : ''}
                              {script.chainedCommands?.length
                                ? ` · ${script.chainedCommands.length + 1} steps`
                                : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTogglePin(script)}
                              aria-label={script.pinned ? `Unpin ${script.name}` : `Pin ${script.name}`}
                              title={script.pinned ? 'Unpin from Workbench' : 'Pin to Workbench'}
                              className={`p-1.5 tui-pane border transition-colors ${
                                script.pinned
                                  ? 'border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]'
                                  : 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B] dark:text-[#8B98A5]'
                              }`}
                            >
                              {script.pinned ? (
                                <Pin className="w-3 h-3" aria-hidden="true" />
                              ) : (
                                <PinOff className="w-3 h-3" aria-hidden="true" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(script)}
                              aria-label={`Delete ${script.name}`}
                              className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] dark:text-[#8B98A5] hover:border-[#F85149] hover:text-[#B91C1C] dark:hover:text-[#F85149]"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] leading-relaxed">
                          {script.description}
                        </p>

                        {script.tags && script.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {script.tags.map((t) => (
                              <span
                                key={t}
                                className="px-1.5 py-0.5 text-[10px] border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="tui-pane border border-[#263038] bg-[#07090B] px-3 py-2 flex items-center justify-between gap-2">
                          <code className="text-[11px] text-[#3FB950] break-all">{mText(combined)}</code>
                          <button
                            type="button"
                            onClick={() => handleCopy(script.id, combined)}
                            aria-label={`Copy command for ${script.name}`}
                            className="text-[#8B98A5] hover:text-white shrink-0"
                          >
                            {copiedId === script.id ? (
                              <Check className="w-3.5 h-3.5 text-[#3FB950]" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleRunClick(script)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" aria-hidden="true" />
                          <span>{templateVars.length > 0 ? 'Configure & Run' : 'Run in Workbench'}</span>
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>

          <div className="text-[11px] text-[#64748B] dark:text-[#8B98A5] flex items-center gap-2 px-1">
            <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              Every saved macro still passes through your active Policy Engine mode and App Access rules before executing.
            </span>
          </div>
        </>
      )}

      {/* Parameterized Macro Runtime Modal */}
      {paramModalScript && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Macro runtime parameters"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/75 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleConfirmParamRun}
            className="bg-white dark:bg-[#101418] border border-[#0284C7] dark:border-[#FF8A00] tui-pane max-w-md w-full p-4 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[#CBD2D9] dark:border-[#263038] pb-2">
              <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Macro Parameters · {paramModalScript.name}
              </h3>
              <button
                type="button"
                onClick={() => setParamModalScript(null)}
                className="text-[#64748B] hover:text-[#111820] dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              {Object.keys(paramValues).map((key) => (
                <div key={key} className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#111820] dark:text-[#E6EDF3]">
                    {`{{${key}}}`}
                  </label>
                  <input
                    type="text"
                    required
                    value={paramValues[key]}
                    onChange={(e) =>
                      setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    placeholder={`Enter value for ${key}...`}
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setParamModalScript(null)}
                className="px-3 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
              >
                Run in Workbench
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
