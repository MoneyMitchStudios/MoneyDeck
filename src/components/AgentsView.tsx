import React, { useState } from 'react';
import { ArrowUpRight, Plus, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatGeminiModelLabel } from '../lib/geminiModels';
import { usePrivacy } from '../lib/PrivacyContext';
import type { AgentConfig, ApiConnectionConfig, AppPermission } from '../types/moneydeck';

interface AgentsViewProps {
  token: string;
  agents: AgentConfig[];
  apps: AppPermission[];
  connections: ApiConnectionConfig[];
  onAgentsUpdated: (agents: AgentConfig[]) => void;
  onLaunchAgentInWorkbench: (agentId: string) => void;
}

const CONNECTOR_LABELS: Record<AgentConfig['connectorType'], string> = {
  'gemini-native': 'Gemini Native',
  'local-mcp': 'Local MCP',
  'cli-bridge': 'CLI Bridge',
};

const AUTONOMY_LABELS: Record<AgentConfig['autonomy'], string> = {
  'suggest-only': 'Suggest Only',
  'ask-before-run': 'Ask Before Run',
  'auto-run-safe': 'Auto-Run Safe',
};

export function AgentsView({
  token,
  agents,
  apps,
  connections,
  onAgentsUpdated,
  onLaunchAgentInWorkbench,
}: AgentsViewProps) {
  const { mUrl } = usePrivacy();
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [connectorType, setConnectorType] = useState<AgentConfig['connectorType']>('gemini-native');
  const [endpoint, setEndpoint] = useState('');
  const [preferredTarget, setPreferredTarget] = useState('');
  const [autonomy, setAutonomy] = useState<AgentConfig['autonomy']>('ask-before-run');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [selectedAppIds, setSelectedAppIds] = useState<string[]>(['git', 'node']);
  const [submitting, setSubmitting] = useState(false);

  function toggleNewAgentApp(appId: string) {
    setSelectedAppIds((prev) =>
      prev.includes(appId) ? prev.filter((id) => id !== appId) : [...prev, appId]
    );
  }

  async function handleCreateAgent(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim() || !role.trim()) {
      setError('Agent name and role are required.');
      return;
    }

    const [preferredConnectionId, preferredModel] = preferredTarget
      ? preferredTarget.split('::')
      : [undefined, undefined];

    setSubmitting(true);
    try {
      const res = await api.createAgent(token, {
        name: name.trim(),
        role: role.trim(),
        connectorType,
        endpoint: connectorType === 'gemini-native' ? undefined : endpoint.trim(),
        preferredConnectionId,
        preferredModel,
        systemPrompt: systemPrompt.trim(),
        autonomy,
        assignedAppIds: selectedAppIds,
      });
      onAgentsUpdated([...agents, res.agent]);
      setName('');
      setRole('');
      setEndpoint('');
      setPreferredTarget('');
      setSystemPrompt('');
      setSelectedAppIds(['git', 'node']);
      setShowCreate(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to connect agent.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateAgent(
    id: string,
    patch: Partial<
      Pick<
        AgentConfig,
        'active' | 'autonomy' | 'assignedAppIds' | 'preferredConnectionId' | 'preferredModel' | 'toolPolicy'
      >
    >
  ) {
    setError(null);
    setBusyId(id);
    try {
      const res = await api.updateAgent(token, id, patch);
      onAgentsUpdated(agents.map((a) => (a.id === id ? res.agent : a)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update agent.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteAgent(id: string) {
    setError(null);
    setBusyId(id);
    try {
      await api.deleteAgent(token, id);
      onAgentsUpdated(agents.filter((a) => a.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to remove agent.');
    } finally {
      setBusyId(null);
    }
  }

  const appNameById = new Map(apps.map((a) => [a.id, a.name]));

  return (
    <div className="space-y-4 font-mono">
      {error && (
        <div
          role="alert"
          className="text-xs text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#FECACA] dark:border-[#F85149]/60 tui-pane px-4 py-2.5"
        >
          {error}
        </div>
      )}

      {/* Connect Agent Form Pane */}
      {showCreate && (
        <form
          onSubmit={handleCreateAgent}
          className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
        >
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between">
            <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Connect New Agent
            </h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              aria-label="Close connect agent form"
              className="p-1 text-[#64748B] hover:text-[#111820] dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="agent-name-input"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Agent Name
                </label>
                <input
                  id="agent-name-input"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Build Watcher"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="agent-role-input"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Primary Role
                </label>
                <input
                  id="agent-role-input"
                  type="text"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="e.g. TypeScript test diagnostics and local build troubleshooting"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="agent-connector-select"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Connector Type
                </label>
                <select
                  id="agent-connector-select"
                  value={connectorType}
                  onChange={(e) =>
                    setConnectorType(e.target.value as AgentConfig['connectorType'])
                  }
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  <option value="gemini-native">Gemini Native Agent</option>
                  <option value="local-mcp">Local MCP Endpoint</option>
                  <option value="cli-bridge">Local CLI Agent Bridge</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="agent-autonomy-select"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Execution Autonomy
                </label>
                <select
                  id="agent-autonomy-select"
                  value={autonomy}
                  onChange={(e) => setAutonomy(e.target.value as AgentConfig['autonomy'])}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  <option value="suggest-only">Suggest Only</option>
                  <option value="ask-before-run">Ask Before Run</option>
                  <option value="auto-run-safe">Auto-Run Safe</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="agent-model-select"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Preferred Provider &amp; Model (optional)
                </label>
                <select
                  id="agent-model-select"
                  value={preferredTarget}
                  onChange={(e) => setPreferredTarget(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  <option value="">Use active Workbench model</option>
                  {connections
                    .filter((conn) => conn.models.length > 0)
                    .map((conn) => (
                      <optgroup key={conn.id} label={conn.name}>
                        {conn.models.map((m) => (
                          <option key={`${conn.id}::${m}`} value={`${conn.id}::${m}`}>
                            {conn.provider === 'gemini' ? formatGeminiModelLabel(m) : m}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                </select>
              </div>
            </div>

            {connectorType !== 'gemini-native' && (
              <div>
                <label
                  htmlFor="agent-endpoint-input"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
                >
                  Local Agent Endpoint URL (optional)
                </label>
                <input
                  id="agent-endpoint-input"
                  type="url"
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="http://localhost:8787/mcp"
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="agent-instructions-input"
                className="block text-[11px] font-medium text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                System Instructions
              </label>
              <textarea
                id="agent-instructions-input"
                rows={3}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="Describe coding conventions, preferred PowerShell commands, or guardrails..."
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-[11px] font-medium text-[#475569] dark:text-[#8B98A5]">
                Assigned Application Scopes
              </legend>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {apps.map((app) => (
                  <label
                    key={app.id}
                    className="flex items-center gap-2 text-xs text-[#111820] dark:text-[#C9D1D9] cursor-pointer py-0.5"
                  >
                    <input
                      type="checkbox"
                      checked={selectedAppIds.includes(app.id)}
                      onChange={() => toggleNewAgentApp(app.id)}
                      className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                    />
                    <span className="truncate">{app.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
              >
                {submitting ? 'Connecting...' : 'Save Agent'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Agent Registry Pane */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Connected Agents Registry ({agents.length} total · {agents.filter((a) => a.active).length} active)
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] hover:opacity-90 text-white text-[11px] font-semibold px-3 py-1.5 transition-opacity whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Connect Agent</span>
          </button>
        </div>

        <div className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
          {agents.map((agent) => {
            const scopeNames = agent.assignedAppIds
              .map((id) => appNameById.get(id))
              .filter(Boolean)
              .join(', ');

            return (
              <article
                key={agent.id}
                className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/50 transition-colors"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[#111820] dark:text-[#E6EDF3]">
                      {agent.name}
                    </h3>
                    <span className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                      · {CONNECTOR_LABELS[agent.connectorType]} ·{' '}
                      <span
                        className={
                          agent.active
                            ? 'text-[#1E6F3C] dark:text-[#3FB950] font-semibold'
                            : 'text-[#64748B]'
                        }
                      >
                        {agent.active ? 'active' : 'paused'}
                      </span>
                    </span>
                  </div>
                  <p className="text-xs text-[#475569] dark:text-[#C9D1D9]">{agent.role}</p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                    scopes: {scopeNames || 'read-only powershell'}
                    {agent.endpoint ? ` · endpoint: ${mUrl(agent.endpoint)}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label htmlFor={`model-pref-${agent.id}`} className="sr-only">
                    Preferred model for {agent.name}
                  </label>
                  <select
                    id={`model-pref-${agent.id}`}
                    value={
                      agent.preferredConnectionId && agent.preferredModel
                        ? `${agent.preferredConnectionId}::${agent.preferredModel}`
                        : ''
                    }
                    disabled={busyId === agent.id}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        handleUpdateAgent(agent.id, {
                          preferredConnectionId: '',
                          preferredModel: '',
                        });
                      } else {
                        const [connId, mod] = val.split('::');
                        handleUpdateAgent(agent.id, {
                          preferredConnectionId: connId,
                          preferredModel: mod,
                        });
                      }
                    }}
                    className="max-w-[180px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2 py-1.5 text-[11px] font-medium text-[#111820] dark:text-[#E6EDF3]"
                  >
                    <option value="">Default Model</option>
                    {connections
                      .filter((conn) => conn.models.length > 0)
                      .map((conn) => (
                        <optgroup key={conn.id} label={conn.name}>
                          {conn.models.map((m) => (
                            <option key={`${conn.id}::${m}`} value={`${conn.id}::${m}`}>
                              {conn.provider === 'gemini' ? formatGeminiModelLabel(m) : m}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                  </select>

                  <label htmlFor={`autonomy-${agent.id}`} className="sr-only">
                    Autonomy for {agent.name}
                  </label>
                  <select
                    id={`autonomy-${agent.id}`}
                    value={agent.autonomy}
                    disabled={busyId === agent.id}
                    onChange={(e) =>
                      handleUpdateAgent(agent.id, {
                        autonomy: e.target.value as AgentConfig['autonomy'],
                      })
                    }
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-[11px] font-medium text-[#111820] dark:text-[#E6EDF3]"
                  >
                    {(Object.keys(AUTONOMY_LABELS) as AgentConfig['autonomy'][]).map((key) => (
                      <option key={key} value={key}>
                        {AUTONOMY_LABELS[key]}
                      </option>
                    ))}
                  </select>

                  <label htmlFor={`tool-policy-${agent.id}`} className="sr-only">
                    Tool execution policy for {agent.name}
                  </label>
                  <select
                    id={`tool-policy-${agent.id}`}
                    value={agent.toolPolicy ?? 'propose-only'}
                    disabled={busyId === agent.id}
                    onChange={(e) =>
                      handleUpdateAgent(agent.id, {
                        toolPolicy: e.target.value as AgentConfig['toolPolicy'],
                      })
                    }
                    className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2 py-1.5 text-[11px] font-medium text-[#111820] dark:text-[#E6EDF3]"
                  >
                    <option value="propose-only">Tools: Propose Only</option>
                    <option value="auto-run-readonly">Tools: Auto-Run Read-Only</option>
                  </select>

                  <button
                    type="button"
                    disabled={busyId === agent.id}
                    onClick={() => handleUpdateAgent(agent.id, { active: !agent.active })}
                    className="px-2.5 py-1.5 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:bg-[#EAECE8] dark:hover:bg-[#161D24] whitespace-nowrap"
                  >
                    {agent.active ? 'Pause' : 'Enable'}
                  </button>

                  {agent.active && (
                    <button
                      type="button"
                      onClick={() => onLaunchAgentInWorkbench(agent.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] text-[#FFF7ED] whitespace-nowrap"
                    >
                      <span>Open in Console</span>
                      <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}

                  {!agent.isBuiltIn && (
                    <button
                      type="button"
                      disabled={busyId === agent.id}
                      onClick={() => handleDeleteAgent(agent.id)}
                      aria-label={`Delete agent ${agent.name}`}
                      className="p-1.5 text-[#64748B] hover:text-[#B91C1C] dark:hover:text-[#F85149]"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
