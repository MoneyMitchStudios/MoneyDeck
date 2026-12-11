import React, { useState } from 'react';
import { Globe, Plus, RefreshCw, Trash2, Wifi, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  DEEP_THINK_TIER_ROW,
  GEMINI_MODEL_CATALOG,
  GEMINI_MODEL_META_BY_ID,
} from '../lib/geminiModels';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import type {
  ApiConnectionConfig,
  ApiConnectionTestResult,
  ApiProviderType,
} from '../types/moneydeck';

interface ApiConnectionsPanelProps {
  token: string;
  connections: ApiConnectionConfig[];
  onConnectionsUpdated: (connections: ApiConnectionConfig[]) => void;
}

const PROVIDER_LABELS: Record<ApiProviderType, string> = {
  gemini: 'Google Gemini SDK',
  ollama: 'Ollama Local',
  'openai-compatible': 'OpenAI-Compatible',
  anthropic: 'Anthropic API',
};

const PROVIDER_URL_PLACEHOLDERS: Record<ApiProviderType, string> = {
  gemini: 'https://generativelanguage.googleapis.com',
  ollama: 'http://127.0.0.1:11434/v1',
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
};

export function ApiConnectionsPanel({
  token,
  connections,
  onConnectionsUpdated,
}: ApiConnectionsPanelProps) {
  const { mText } = usePrivacy();
  const toast = useToast();
  const [showAdd, setShowAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ApiConnectionTestResult>>({});
  const [newModelInputs, setNewModelInputs] = useState<Record<string, string>>({});
  const [showGeminiTierMatrix, setShowGeminiTierMatrix] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<ApiProviderType>('openai-compatible');
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:11434/v1');
  const [envVarName, setEnvVarName] = useState('');
  const [modelsText, setModelsText] = useState('qwen2.5-coder:14b, llama3.2:latest');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  async function handleCreateConnection(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const models = modelsText
      .split(/[\n,]+/)
      .map((m) => m.trim())
      .filter(Boolean);

    if (!name.trim() || models.length === 0) {
      setError('Connection name and at least one model ID are required.');
      return;
    }

    setCreating(true);
    try {
      const res = await api.createConnection(token, {
        name: name.trim(),
        provider,
        baseUrl: baseUrl.trim(),
        envVarName: envVarName.trim(),
        models,
        description: description.trim() || undefined,
      });
      onConnectionsUpdated([...connections, res.connection]);
      setName('');
      setBaseUrl(PROVIDER_URL_PLACEHOLDERS[provider]);
      setEnvVarName('');
      setModelsText('');
      setDescription('');
      setShowAdd(false);
      toast.success(`Added API connection "${res.connection.name}".`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add API connection.');
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleEnabled(conn: ApiConnectionConfig) {
    setError(null);
    setBusyId(conn.id);
    try {
      const res = await api.updateConnection(token, conn.id, { enabled: !conn.enabled });
      onConnectionsUpdated(connections.map((c) => (c.id === conn.id ? res.connection : c)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update connection.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddModel(conn: ApiConnectionConfig) {
    const candidate = (newModelInputs[conn.id] ?? '').trim();
    if (!candidate) return;
    if (conn.models.includes(candidate)) {
      setNewModelInputs((prev) => ({ ...prev, [conn.id]: '' }));
      return;
    }
    setError(null);
    setBusyId(conn.id);
    try {
      const res = await api.updateConnection(token, conn.id, {
        models: [...conn.models, candidate],
      });
      onConnectionsUpdated(connections.map((c) => (c.id === conn.id ? res.connection : c)));
      setNewModelInputs((prev) => ({ ...prev, [conn.id]: '' }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to add model.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemoveModel(conn: ApiConnectionConfig, modelId: string) {
    if (conn.models.length <= 1) return;
    setError(null);
    setBusyId(conn.id);
    try {
      const nextModels = conn.models.filter((m) => m !== modelId);
      const res = await api.updateConnection(token, conn.id, { models: nextModels });
      onConnectionsUpdated(connections.map((c) => (c.id === conn.id ? res.connection : c)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to remove model.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleTestConnection(conn: ApiConnectionConfig) {
    setError(null);
    setTestingId(conn.id);
    try {
      const result = await api.testConnection(token, conn.id, conn.defaultModel);
      setTestResults((prev) => ({ ...prev, [conn.id]: result }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [conn.id]: {
          ok: false,
          connectionId: conn.id,
          connectionName: conn.name,
          provider: conn.provider,
          model: conn.defaultModel,
          latencyMs: 0,
          statusCode: 500,
          message: err instanceof ApiError ? err.message : 'Connection probe failed.',
          checkedAt: new Date().toISOString(),
        },
      }));
    } finally {
      setTestingId(null);
    }
  }

  async function handleDiscoverModels(conn: ApiConnectionConfig) {
    setError(null);
    setDiscoveringId(conn.id);
    try {
      const res = await api.discoverConnectionModels(token, conn.id);
      onConnectionsUpdated(connections.map((c) => (c.id === conn.id ? res.connection : c)));
      setTestResults((prev) => ({
        ...prev,
        [conn.id]: {
          ok: true,
          connectionId: conn.id,
          connectionName: conn.name,
          provider: conn.provider,
          model: res.connection.defaultModel,
          latencyMs: 0,
          statusCode: 200,
          message: `Synced ${res.discoveredCount} models from ${conn.name}.`,
          checkedAt: new Date().toISOString(),
        },
      }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sync models from endpoint.');
    } finally {
      setDiscoveringId(null);
    }
  }

  async function handleDeleteConnection(id: string) {
    setError(null);
    setBusyId(id);
    try {
      await api.deleteConnection(token, id);
      onConnectionsUpdated(connections.filter((c) => c.id !== id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete connection.');
    } finally {
      setBusyId(null);
    }
  }

  const enabledCount = connections.filter((c) => c.enabled).length;
  const totalModelsCount = connections
    .filter((c) => c.enabled)
    .reduce((acc, c) => acc + c.models.length, 0);

  return (
    <section
      aria-labelledby="api-connections-heading"
      className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
    >
      <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
            <h2
              id="api-connections-heading"
              className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]"
            >
              AI Providers, API Connections &amp; Models
            </h2>
          </div>
          <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums mt-0.5">
            {enabledCount} of {connections.length} connections enabled · {totalModelsCount} active models in Workbench · secrets stay strictly server-side in .env
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 whitespace-nowrap"
        >
          <Plus className="w-3 h-3" aria-hidden="true" />
          <span>Add API Connection</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mt-3 text-xs text-[#B91C1C] dark:text-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] border border-[#FECACA] dark:border-[#F85149]/50 tui-pane px-3 py-2"
        >
          {error}
        </div>
      )}

      {/* Add Custom API Connection Form */}
      {showAdd && (
        <form
          onSubmit={handleCreateConnection}
          className="m-4 p-4 border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] tui-pane space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
              Register Custom API Connection
            </h3>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              aria-label="Close add API connection form"
              className="p-1 text-[#64748B] hover:text-[#111820] dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <label
                htmlFor="conn-name-input"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Connection Name
              </label>
              <input
                id="conn-name-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Local vLLM or DeepSeek API"
                required
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="conn-provider-select"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                API Protocol
              </label>
              <select
                id="conn-provider-select"
                value={provider}
                onChange={(e) => {
                  const next = e.target.value as ApiProviderType;
                  setProvider(next);
                  setBaseUrl(PROVIDER_URL_PLACEHOLDERS[next]);
                }}
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              >
                <option value="openai-compatible">OpenAI-Compatible (/v1/chat/completions)</option>
                <option value="ollama">Ollama Local (/api/tags &amp; /v1)</option>
                <option value="anthropic">Anthropic Messages API (/v1/messages)</option>
                <option value="gemini">Google Gemini SDK</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="conn-url-input"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Endpoint Base URL
              </label>
              <input
                id="conn-url-input"
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={PROVIDER_URL_PLACEHOLDERS[provider]}
                required={provider !== 'gemini'}
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="conn-env-input"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Server .env Variable Name (optional — leave blank for local)
              </label>
              <input
                id="conn-env-input"
                type="text"
                value={envVarName}
                onChange={(e) => setEnvVarName(e.target.value.toUpperCase())}
                placeholder="e.g. CUSTOM_LLM_API_KEY"
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="conn-models-input"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Model IDs (comma-separated)
              </label>
              <input
                id="conn-models-input"
                type="text"
                value={modelsText}
                onChange={(e) => setModelsText(e.target.value)}
                placeholder="e.g. deepseek-chat, deepseek-reasoner"
                required
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="conn-desc-input"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Notes (optional)
              </label>
              <input
                id="conn-desc-input"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Local GPU coding model endpoint"
                className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-50"
            >
              {creating ? 'Saving...' : 'Save Connection'}
            </button>
          </div>
        </form>
      )}

      {/* Connections List */}
      <div className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
        {connections.map((conn) => {
          const probe = testResults[conn.id];
          const envStatusText = !conn.envVarName
            ? 'Local · No key needed'
            : conn.secretConfigured
              ? `${conn.envVarName} ready`
              : `Set ${conn.envVarName} in .env`;

          return (
            <article
              key={conn.id}
              className="p-4 space-y-3 hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/40 transition-colors"
            >
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                      {conn.name}
                    </h3>
                    <span className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                      · {PROVIDER_LABELS[conn.provider]} ·{' '}
                      <span
                        className={
                          conn.enabled
                            ? 'text-[#1E6F3C] dark:text-[#3FB950] font-semibold'
                            : 'text-[#64748B]'
                        }
                      >
                        {conn.enabled ? 'enabled' : 'disabled'}
                      </span>
                    </span>
                  </div>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    {conn.description}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    <span className="text-[#64748B] dark:text-[#8B98A5] break-all">
                      URL: <code className="text-[#111820] dark:text-[#C9D1D9]">{mText(conn.baseUrl)}</code>
                    </span>
                    <span
                      className={
                        !conn.envVarName || conn.secretConfigured
                          ? 'text-[#1E6F3C] dark:text-[#3FB950] font-medium'
                          : 'text-[#B45309] dark:text-[#D29922] font-medium'
                      }
                    >
                      {envStatusText}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === conn.id}
                    onClick={() => handleToggleEnabled(conn)}
                    className={`px-2.5 py-1 text-[11px] font-semibold tui-pane border transition-colors whitespace-nowrap ${
                      conn.enabled
                        ? 'border-[#1E6F3C] dark:border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] bg-white dark:bg-[#0D1115]'
                    }`}
                  >
                    {conn.enabled ? 'Enabled' : 'Enable'}
                  </button>

                  <button
                    type="button"
                    disabled={testingId === conn.id}
                    onClick={() => handleTestConnection(conn)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0D1115] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1E6F3C] dark:hover:border-[#3FB950] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Wifi className="w-3 h-3" aria-hidden="true" />
                    <span>{testingId === conn.id ? 'Testing...' : 'Test'}</span>
                  </button>

                  {conn.provider !== 'gemini' && (
                    <button
                      type="button"
                      disabled={discoveringId === conn.id}
                      onClick={() => handleDiscoverModels(conn)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0D1115] text-[#111820] dark:text-[#E6EDF3] hover:border-[#1D4ED8] dark:hover:border-[#58A6FF] disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${discoveringId === conn.id ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>Sync Models</span>
                    </button>
                  )}

                  {!conn.isBuiltIn && (
                    <button
                      type="button"
                      disabled={busyId === conn.id}
                      onClick={() => handleDeleteConnection(conn.id)}
                      aria-label={`Delete connection ${conn.name}`}
                      className="p-1.5 text-[#64748B] hover:text-[#B91C1C] dark:hover:text-[#F85149]"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {/* Models Strip & Quick Add Model (hidden for Gemini when API key is not configured in setup) */}
              {conn.provider === 'gemini' && conn.envVarName && !conn.secretConfigured ? (
                <div className="px-3 py-2 text-[11px] tui-pane border border-dashed border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-[#475569] dark:text-[#8B98A5]">
                  Gemini models are hidden until <code className="font-semibold text-[#111820] dark:text-[#E6EDF3]">{conn.envVarName}</code> is configured in host setup (<code>.env</code>).
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {conn.models.map((modelId) => {
                      const meta = conn.provider === 'gemini' ? GEMINI_MODEL_META_BY_ID[modelId] : undefined;
                      return (
                        <span
                          key={modelId}
                          title={
                            meta
                              ? `${meta.name} — ${meta.role} | Free: ${meta.freeTier} · Pro: ${meta.proTier} · Ultra: ${meta.ultraTier}`
                              : modelId
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-[#111820] dark:text-[#C9D1D9]"
                        >
                          <span>{meta ? `${meta.name} (${modelId})` : modelId}</span>
                          {conn.models.length > 1 && (
                            <button
                              type="button"
                              disabled={busyId === conn.id}
                              onClick={() => handleRemoveModel(conn, modelId)}
                              aria-label={`Remove model ${modelId} from ${conn.name}`}
                              className="text-[#64748B] hover:text-[#B91C1C] dark:hover:text-[#F85149] ml-0.5"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      );
                    })}

                    <div className="inline-flex items-center gap-1 ml-1">
                      <label htmlFor={`add-model-${conn.id}`} className="sr-only">
                        Add model ID to {conn.name}
                      </label>
                      <input
                        id={`add-model-${conn.id}`}
                        type="text"
                        value={newModelInputs[conn.id] ?? ''}
                        onChange={(e) =>
                          setNewModelInputs((prev) => ({ ...prev, [conn.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddModel(conn);
                          }
                        }}
                        placeholder="+ model id"
                        className="w-36 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2 py-0.5 text-[11px] text-[#111820] dark:text-[#E6EDF3]"
                      />
                      <button
                        type="button"
                        disabled={busyId === conn.id || !(newModelInputs[conn.id] ?? '').trim()}
                        onClick={() => handleAddModel(conn)}
                        className="px-2 py-0.5 text-[11px] font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#161D24] text-[#111820] dark:text-[#E6EDF3] disabled:opacity-40 whitespace-nowrap"
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  {conn.provider === 'gemini' && (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => setShowGeminiTierMatrix((prev) => !prev)}
                        className="text-[11px] font-medium text-[#0284C7] dark:text-[#58A6FF] hover:underline"
                      >
                        {showGeminiTierMatrix
                          ? 'Hide Active Gemini Model Availability by Tier'
                          : 'View Active Gemini Model Availability by Tier (Free / Pro / Ultra)'}
                      </button>
                      {showGeminiTierMatrix && (
                        <div className="overflow-x-auto border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#080B0E]">
                          <table className="w-full text-left text-[10px] border-collapse">
                            <thead>
                              <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#12171D] text-[#475569] dark:text-[#8B98A5] uppercase">
                                <th className="px-2.5 py-1.5">Model / Engine</th>
                                <th className="px-2.5 py-1.5">Role</th>
                                <th className="px-2.5 py-1.5">Free ($0)</th>
                                <th className="px-2.5 py-1.5">AI Pro ($19.99)</th>
                                <th className="px-2.5 py-1.5">AI Ultra ($99.99–$199.99)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E262E]">
                              {GEMINI_MODEL_CATALOG.map((m) => (
                                <tr key={m.id}>
                                  <td className="px-2.5 py-1.5 font-semibold text-[#111820] dark:text-[#E6EDF3] whitespace-nowrap">
                                    {m.name}
                                    <div className="text-[9px] font-normal text-[#64748B] dark:text-[#8B98A5]">{m.id}</div>
                                  </td>
                                  <td className="px-2.5 py-1.5 text-[#334155] dark:text-[#C9D1D9]">{m.role}</td>
                                  <td className="px-2.5 py-1.5 text-[#475569] dark:text-[#8B98A5]">{m.freeTier}</td>
                                  <td className="px-2.5 py-1.5 text-[#475569] dark:text-[#8B98A5]">{m.proTier}</td>
                                  <td className="px-2.5 py-1.5 text-[#1E6F3C] dark:text-[#3FB950]">{m.ultraTier}</td>
                                </tr>
                              ))}
                              <tr>
                                <td className="px-2.5 py-1.5 font-semibold text-[#111820] dark:text-[#E6EDF3] whitespace-nowrap">
                                  {DEEP_THINK_TIER_ROW.name}
                                </td>
                                <td className="px-2.5 py-1.5 text-[#334155] dark:text-[#C9D1D9]">{DEEP_THINK_TIER_ROW.role}</td>
                                <td className="px-2.5 py-1.5 text-[#475569] dark:text-[#8B98A5]">{DEEP_THINK_TIER_ROW.freeTier}</td>
                                <td className="px-2.5 py-1.5 text-[#475569] dark:text-[#8B98A5]">{DEEP_THINK_TIER_ROW.proTier}</td>
                                <td className="px-2.5 py-1.5 text-[#1E6F3C] dark:text-[#3FB950]">{DEEP_THINK_TIER_ROW.ultraTier}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {probe && (
                <div
                  role="status"
                  className={`tui-pane border px-3 py-1.5 text-[11px] ${
                    probe.ok
                      ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#A7F3D0] dark:border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
                      : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#FECACA] dark:border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
                  }`}
                >
                  [{probe.ok ? 'OK' : `HTTP ${probe.statusCode}`}] {probe.message}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
