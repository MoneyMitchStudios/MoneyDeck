import React, { useMemo, useState } from 'react';
import { Plus, RotateCcw, Search, ShieldAlert, Trash2, Unlock, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { AppAccessLevel, AppPermission, ExecutionMode } from '../types/moneydeck';

interface AppAccessViewProps {
  token: string;
  executionMode: ExecutionMode;
  apps: AppPermission[];
  onPoliciesUpdated: (mode: ExecutionMode, apps: AppPermission[]) => void;
}

const ACCESS_OPTIONS: Array<{ value: AppAccessLevel; label: string }> = [
  { value: 'blocked', label: 'Blocked' },
  { value: 'read-only', label: 'Read-Only' },
  { value: 'scoped', label: 'Scoped' },
  { value: 'full-access', label: 'Full Access' },
];

const CATEGORIES: Array<'All' | AppPermission['category']> = [
  'All',
  'Development',
  'Runtime',
  'System',
  'Containers',
  'Utilities',
];

export function AppAccessView({
  token,
  executionMode,
  apps,
  onPoliciesUpdated,
}: AppAccessViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'All' | AppPermission['category']>('All');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  const [newName, setNewName] = useState('');
  const [newExec, setNewExec] = useState('');
  const [newCategory, setNewCategory] = useState<AppPermission['category']>('Development');
  const [newAccess, setNewAccess] = useState<AppAccessLevel>('scoped');
  const [newPaths, setNewPaths] = useState('X:\\MD-Workspace');
  const [newDesc, setNewDesc] = useState('');
  const [submittingApp, setSubmittingApp] = useState(false);

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps.filter((app) => {
      if (categoryFilter !== 'All' && app.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.executable.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q)
      );
    });
  }, [apps, search, categoryFilter]);

  const fullAccessCount = useMemo(
    () => apps.filter((a) => a.accessLevel === 'full-access').length,
    [apps]
  );

  async function handleModeChange(mode: ExecutionMode) {
    setError(null);
    setBusyId('mode');
    try {
      const res = await api.setExecutionMode(token, mode);
      onPoliciesUpdated(res.executionMode, apps);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update execution mode.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAppAccessChange(appId: string, level: AppAccessLevel) {
    setError(null);
    setBusyId(appId);
    try {
      const res = await api.updateAppPermission(token, appId, level);
      const updated = apps.map((a) => (a.id === appId ? res.app : a));
      onPoliciesUpdated(executionMode, updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update application access.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleBulkAction(payload: { accessLevel?: AppAccessLevel; resetDefaults?: boolean }) {
    setError(null);
    setBusyId('bulk');
    try {
      const res = await api.bulkUpdateApps(token, payload);
      onPoliciesUpdated(res.executionMode, res.apps);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Bulk permission update failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddApp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!newName.trim() || !newExec.trim()) {
      setError('Application name and executable command are required.');
      return;
    }
    setSubmittingApp(true);
    try {
      const res = await api.addCustomApp(token, {
        name: newName.trim(),
        executable: newExec.trim(),
        category: newCategory,
        accessLevel: newAccess,
        allowedPaths: newPaths.trim() || 'X:\\MD-Workspace',
        description: newDesc.trim() || 'Custom registered local application.',
      });
      onPoliciesUpdated(executionMode, [...apps, res.app]);
      setNewName('');
      setNewExec('');
      setNewDesc('');
      setShowAddForm(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to register application.');
    } finally {
      setSubmittingApp(false);
    }
  }

  async function handleDeleteApp(appId: string) {
    setError(null);
    setBusyId(appId);
    try {
      await api.deleteCustomApp(token, appId);
      onPoliciesUpdated(
        executionMode,
        apps.filter((a) => a.id !== appId)
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove application.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Global Execution Policy Pane */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
            Global Execution Mode
          </h2>
          <span className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
            {fullAccessCount} / {apps.length} apps with Full Access
          </span>
        </div>

        <div className="p-4 space-y-4">
          <p className="text-xs text-[#475569] dark:text-[#8B98A5]">
            Choose whether PowerShell enforces strict read-only inspection, pauses for review, or grants full local access to permitted apps.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'safe-allowlist',
                  title: 'Safe Allowlist',
                  desc: 'Only verified read-only inspection commands run. State-changing and chained commands are blocked.',
                },
                {
                  id: 'approval-required',
                  title: 'Approval Gate',
                  desc: 'Read-only checks run immediately. Standard and elevated commands pause for manual review.',
                },
                {
                  id: 'full-access',
                  title: 'Full Local Access',
                  desc: 'Permits full PowerShell access to non-blocked apps. Destructive disk/system commands still ask.',
                },
              ] as Array<{ id: ExecutionMode; title: string; desc: string }>
            ).map((item) => {
              const active = executionMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={busyId === 'mode'}
                  onClick={() => handleModeChange(item.id)}
                  className={`text-left p-3.5 tui-pane border transition-colors ${
                    active
                      ? item.id === 'full-access'
                        ? 'border-[#B45309] dark:border-[#D29922] bg-[#FFFBEB] dark:bg-[#221A0B]'
                        : 'border-[#1E6F3C] dark:border-[#3FB950] bg-[#ECFDF5] dark:bg-[#112418]'
                      : 'border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] hover:border-[#64748B]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                      {item.title}
                    </span>
                    {active && (
                      <span
                        className={`text-[11px] font-semibold ${
                          item.id === 'full-access'
                            ? 'text-[#B45309] dark:text-[#D29922]'
                            : 'text-[#1E6F3C] dark:text-[#3FB950]'
                        }`}
                      >
                        [ACTIVE]
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] leading-relaxed">
                    {item.desc}
                  </p>
                </button>
              );
            })}
          </div>

          {executionMode === 'full-access' && (
            <div className="flex items-start gap-2.5 p-3 tui-pane bg-[#FFFBEB] dark:bg-[#221A0B] border border-[#F59E0B] dark:border-[#D29922] text-xs text-[#92400E] dark:text-[#E6C067]">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309] dark:text-[#D29922]" aria-hidden="true" />
              <span>
                Full Local Access is active. Any application set to Scoped or Full Access below can run without an intermediate prompt, except destructive patterns and shell chaining.
              </span>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="text-xs text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#FECACA] dark:border-[#F85149]/60 tui-pane px-4 py-2.5"
        >
          {error}
        </div>
      )}

      {/* Application Permissions Matrix Pane */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Local Application Permissions
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyId === 'bulk'}
              onClick={() => handleBulkAction({ accessLevel: 'full-access' })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium tui-pane border border-[#B45309] dark:border-[#D29922] text-[#B45309] dark:text-[#D29922] hover:bg-[#FFFBEB] dark:hover:bg-[#221A0B] transition-colors whitespace-nowrap"
            >
              <Unlock className="w-3 h-3" aria-hidden="true" />
              <span>Grant Full Access to All</span>
            </button>
            <button
              type="button"
              disabled={busyId === 'bulk'}
              onClick={() => handleBulkAction({ resetDefaults: true })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Reset Safe Defaults</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              <span>Add Application</span>
            </button>
          </div>
        </div>

        {/* Add Custom Application Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddApp}
            className="p-4 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Register Local Application or CLI Tool
              </h3>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                aria-label="Close add application form"
                className="p-1 text-[#64748B] hover:text-[#111820] dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label
                  htmlFor="custom-app-name"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Application Name
                </label>
                <input
                  id="custom-app-name"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Cursor IDE"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="custom-app-exec"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Executable / Command
                </label>
                <input
                  id="custom-app-exec"
                  type="text"
                  value={newExec}
                  onChange={(e) => setNewExec(e.target.value)}
                  placeholder="e.g. cursor"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="custom-app-category"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Category
                </label>
                <select
                  id="custom-app-category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as AppPermission['category'])}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  {CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="custom-app-access"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Initial Access
                </label>
                <select
                  id="custom-app-access"
                  value={newAccess}
                  onChange={(e) => setNewAccess(e.target.value as AppAccessLevel)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  {ACCESS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="custom-app-paths"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Allowed Path Scope
                </label>
                <input
                  id="custom-app-paths"
                  type="text"
                  value={newPaths}
                  onChange={(e) => setNewPaths(e.target.value)}
                  placeholder="X:\MD-Workspace"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="custom-app-desc"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Description
                </label>
                <input
                  id="custom-app-desc"
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Short description of what this app manages"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingApp}
                className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
              >
                {submittingApp ? 'Saving...' : 'Save Application'}
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar */}
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC] dark:bg-[#0D1115]">
          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <label htmlFor="app-search-input" className="sr-only">
              Filter applications
            </label>
            <input
              id="app-search-input"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search apps or executables..."
              className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] pl-8 pr-2.5 py-1 text-xs"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2 py-1 text-[11px] font-medium tui-pane border transition-colors whitespace-nowrap shrink-0 ${
                  categoryFilter === cat
                    ? 'border-[#111820] bg-[#111820] text-white dark:border-[#58A6FF] dark:bg-[#161D24] dark:text-[#58A6FF]'
                    : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Permissions Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#CBD2D9] dark:border-[#263038] text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5] bg-[#F8FAFC] dark:bg-[#0B0F13]">
                <th className="py-2.5 px-4">Application</th>
                <th className="py-2.5 px-3">Executable</th>
                <th className="py-2.5 px-3">Scope</th>
                <th className="py-2.5 px-4 text-right">Access Level</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038] text-xs">
              {filteredApps.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                    No applications match your current filter.
                  </td>
                </tr>
              ) : (
                filteredApps.map((app) => (
                  <tr
                    key={app.id}
                    className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60 transition-colors"
                  >
                    <td className="py-3 px-4 align-middle">
                      <div className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                        {app.name}
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#8B98A5] mt-0.5">
                        {app.category} · {app.description}
                      </div>
                    </td>
                    <td className="py-3 px-3 align-middle text-[#1E6F3C] dark:text-[#3FB950] whitespace-nowrap">
                      {app.executable}
                    </td>
                    <td className="py-3 px-3 align-middle text-[11px] text-[#475569] dark:text-[#8B98A5] whitespace-nowrap">
                      {app.allowedPaths}
                    </td>
                    <td className="py-3 px-4 align-middle">
                      <div className="flex items-center justify-end gap-2">
                        <div
                          className="inline-flex items-center border border-[#CBD2D9] dark:border-[#263038] bg-[#F4F5F2] dark:bg-[#0A0D0F] tui-pane"
                          role="group"
                          aria-label={`Access level for ${app.name}`}
                        >
                          {ACCESS_OPTIONS.map((opt) => {
                            const selected = app.accessLevel === opt.value;
                            const activeStyle =
                              opt.value === 'full-access'
                                ? 'bg-[#B45309] dark:bg-[#D29922] text-white dark:text-[#0A0D0F] font-semibold'
                                : opt.value === 'blocked'
                                  ? 'bg-[#B91C1C] dark:bg-[#F85149] text-white dark:text-[#0A0D0F] font-semibold'
                                  : 'bg-[#111820] text-white dark:bg-[#238636] dark:text-white font-semibold';
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                disabled={busyId === app.id}
                                onClick={() => handleAppAccessChange(app.id, opt.value)}
                                className={`px-2 py-1 text-[11px] transition-colors whitespace-nowrap shrink-0 border-r last:border-r-0 border-[#CBD2D9] dark:border-[#263038] ${
                                  selected
                                    ? activeStyle
                                    : 'text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        {app.isCustom && (
                          <button
                            type="button"
                            onClick={() => handleDeleteApp(app.id)}
                            aria-label={`Remove ${app.name}`}
                            className="p-1 text-[#64748B] hover:text-[#B91C1C] dark:hover:text-[#F85149]"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
