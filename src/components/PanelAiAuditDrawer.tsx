import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Copy,
  Cpu,
  History,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatGeminiModelLabel, isConnectionVisibleInPickers } from '../lib/geminiModels';
import { useToast } from '../lib/ToastContext';
import type {
  ApiConnectionConfig,
  PanelAiAuditLens,
  PanelAiAuditResult,
  ReasoningPreset,
} from '../types/moneydeck';

interface PanelAiAuditDrawerProps {
  open: boolean;
  onClose: () => void;
  token: string;
  sectionId: string;
  sectionLabel: string;
  connections: ApiConnectionConfig[];
  defaultReasoningPreset?: ReasoningPreset;
  onSendCommandToWorkbench?: (command: string, label?: string) => void;
  onAuditUpdated?: () => void;
}

const REASONING_OPTIONS: Array<{ id: ReasoningPreset; label: string; sub: string }> = [
  { id: 'fast', label: 'Fast', sub: 'LOW' },
  { id: 'balanced', label: 'Balanced', sub: 'MEDIUM' },
  { id: 'deep', label: 'Deep', sub: 'HIGH' },
  { id: 'max', label: 'Deep Think', sub: 'XHIGH' },
];

const LENS_OPTIONS: Array<{ id: PanelAiAuditLens; label: string }> = [
  { id: 'security', label: 'Security Posture' },
  { id: 'performance', label: 'Performance & Tuning' },
  { id: 'remediation', label: 'Remediation & Rollback' },
  { id: 'compliance', label: 'Policy & Compliance' },
];

function getSeverityBadgeClass(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#F85149] dark:bg-[#2A1215] dark:text-[#F85149]';
    case 'high':
      return 'border-[#EA580C] bg-[#FFF7ED] text-[#C2410C] dark:border-[#FF8A00] dark:bg-[#261409] dark:text-[#FF8A00]';
    case 'medium':
      return 'border-[#D97706] bg-[#FFFBEB] text-[#B45309] dark:border-[#D29922] dark:bg-[#241B0B] dark:text-[#D29922]';
    case 'low':
      return 'border-[#0284C7] bg-[#F0F9FF] text-[#0369A1] dark:border-[#58A6FF] dark:bg-[#0D1A2B] dark:text-[#58A6FF]';
    default:
      return 'border-[#16A34A] bg-[#ECFDF5] text-[#15803D] dark:border-[#3FB950] dark:bg-[#0F2417] dark:text-[#3FB950]';
  }
}

const AUDIT_HISTORY_KEY = 'moneydeck_ai_audit_history_v1';

interface StoredAuditEntry {
  id: string;
  sectionId: string;
  generatedAt: string;
  lens: PanelAiAuditLens;
  score: number;
  riskLevel: PanelAiAuditResult['riskLevel'];
  modelUsed: string;
  result: PanelAiAuditResult;
}

function normalizeAuditResult(
  raw: Partial<PanelAiAuditResult> | null | undefined,
  fallbackSectionId: string,
  fallbackSectionLabel: string,
  fallbackLens: PanelAiAuditLens = 'security',
  fallbackPreset: ReasoningPreset = 'balanced'
): PanelAiAuditResult | null {
  if (!raw || typeof raw !== 'object') return null;
  return {
    sectionId: typeof raw.sectionId === 'string' && raw.sectionId ? raw.sectionId : fallbackSectionId,
    sectionLabel:
      typeof raw.sectionLabel === 'string' && raw.sectionLabel
        ? raw.sectionLabel
        : fallbackSectionLabel,
    lens: (['security', 'performance', 'remediation', 'compliance'].includes(String(raw.lens))
      ? raw.lens
      : fallbackLens) as PanelAiAuditLens,
    reasoningPreset: (['fast', 'balanced', 'deep', 'max'].includes(String(raw.reasoningPreset))
      ? raw.reasoningPreset
      : fallbackPreset) as ReasoningPreset,
    score: typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : 0,
    riskLevel: (['low', 'medium', 'high', 'critical'].includes(String(raw.riskLevel))
      ? raw.riskLevel
      : 'medium') as PanelAiAuditResult['riskLevel'],
    executiveSummary: typeof raw.executiveSummary === 'string' ? raw.executiveSummary : '',
    findings: Array.isArray(raw.findings) ? raw.findings : [],
    recommendedCommands: Array.isArray(raw.recommendedCommands) ? raw.recommendedCommands : [],
    contextSources: Array.isArray(raw.contextSources) ? raw.contextSources : [],
    connectionName: typeof raw.connectionName === 'string' ? raw.connectionName : 'AI Router',
    modelUsed: typeof raw.modelUsed === 'string' ? raw.modelUsed : 'default',
    failoverTriggered: Boolean(raw.failoverTriggered),
    latencyMs: typeof raw.latencyMs === 'number' && Number.isFinite(raw.latencyMs) ? raw.latencyMs : 0,
    estTokens: typeof raw.estTokens === 'number' && Number.isFinite(raw.estTokens) ? raw.estTokens : 0,
    generatedAt:
      typeof raw.generatedAt === 'string' && raw.generatedAt
        ? raw.generatedAt
        : new Date().toISOString(),
    dlpRedactionCount:
      typeof raw.dlpRedactionCount === 'number' ? raw.dlpRedactionCount : 0,
  };
}

function loadSectionAuditHistory(sectionId: string, sectionLabel = sectionId): StoredAuditEntry[] {
  try {
    const raw = window.localStorage.getItem(AUDIT_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, StoredAuditEntry[]>;
    const list = Array.isArray(parsed?.[sectionId]) ? parsed[sectionId] : [];
    const valid: StoredAuditEntry[] = [];
    for (const item of list) {
      const normalized = normalizeAuditResult(
        item?.result,
        sectionId,
        sectionLabel,
        item?.lens || 'security',
        'balanced'
      );
      if (!normalized) continue;
      valid.push({
        id: item?.id || `${normalized.generatedAt}-${normalized.score}`,
        sectionId: normalized.sectionId,
        generatedAt: normalized.generatedAt,
        lens: normalized.lens,
        score: normalized.score,
        riskLevel: normalized.riskLevel,
        modelUsed: normalized.modelUsed,
        result: normalized,
      });
    }
    return valid;
  } catch {
    return [];
  }
}

function saveSectionAuditHistory(sectionId: string, entry: StoredAuditEntry): StoredAuditEntry[] {
  try {
    const raw = window.localStorage.getItem(AUDIT_HISTORY_KEY);
    const parsed: Record<string, StoredAuditEntry[]> = raw ? JSON.parse(raw) : {};
    const prev = Array.isArray(parsed[sectionId]) ? parsed[sectionId] : [];
    const next = [entry, ...prev].slice(0, 8);
    parsed[sectionId] = next;
    window.localStorage.setItem(AUDIT_HISTORY_KEY, JSON.stringify(parsed));
    return next;
  } catch {
    return [entry];
  }
}

export function PanelAiAuditDrawer({
  open,
  onClose,
  token,
  sectionId,
  sectionLabel,
  connections,
  defaultReasoningPreset = 'balanced',
  onSendCommandToWorkbench,
  onAuditUpdated,
}: PanelAiAuditDrawerProps) {
  const { pushToast } = useToast();

  const modelChoices = useMemo(() => {
    const out: Array<{ key: string; connectionId: string; model: string; label: string }> = [];
    for (const conn of connections) {
      if (!isConnectionVisibleInPickers(conn)) continue;
      for (const m of conn.models) {
        out.push({
          key: `${conn.id}::${m}`,
          connectionId: conn.id,
          model: m,
          label: `${conn.name} — ${conn.provider === 'gemini' ? formatGeminiModelLabel(m) : m}`,
        });
      }
    }
    return out;
  }, [connections]);

  const defaultModelKey = useMemo(() => {
    const visible = connections.filter(isConnectionVisibleInPickers);
    const primary = visible.find((c) => c.isBuiltIn) ?? visible[0];
    if (primary) {
      const m = primary.models.includes(primary.defaultModel)
        ? primary.defaultModel
        : primary.models[0] || '';
      if (m) return `${primary.id}::${m}`;
    }
    return modelChoices[0]?.key ?? '';
  }, [connections, modelChoices]);

  const [selectedModelKey, setSelectedModelKey] = useState(defaultModelKey);
  const [reasoningPreset, setReasoningPreset] = useState<ReasoningPreset>(defaultReasoningPreset);
  const [lens, setLens] = useState<PanelAiAuditLens>('security');
  const [focusPrompt, setFocusPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PanelAiAuditResult | null>(null);
  const [history, setHistory] = useState<StoredAuditEntry[]>(() =>
    loadSectionAuditHistory(sectionId, sectionLabel)
  );

  useEffect(() => {
    const loaded = loadSectionAuditHistory(sectionId, sectionLabel);
    setHistory(loaded);
    setResult((curr) => (curr && curr.sectionId === sectionId ? curr : loaded[0]?.result ?? null));
  }, [sectionId, sectionLabel, open]);

  useEffect(() => {
    if (defaultModelKey && (!selectedModelKey || !modelChoices.some((c) => c.key === selectedModelKey))) {
      setSelectedModelKey(defaultModelKey);
    }
  }, [defaultModelKey, modelChoices, selectedModelKey]);

  useEffect(() => {
    setReasoningPreset(defaultReasoningPreset);
  }, [defaultReasoningPreset]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const scoreDelta = useMemo(() => {
    if (!result || history.length < 2) return null;
    const currentIdx = history.findIndex((h) => h.generatedAt === result.generatedAt);
    const prevEntry = currentIdx >= 0 ? history[currentIdx + 1] : history[1];
    if (!prevEntry) return null;
    return result.score - prevEntry.score;
  }, [result, history]);

  if (!open) return null;

  async function handleRunAudit(e: React.FormEvent) {
    e.preventDefault();
    if (running) return;
    setRunning(true);
    setError(null);

    const chosen = modelChoices.find((c) => c.key === selectedModelKey);
    try {
      const rawRes = await api.runPanelAiAudit(token, {
        sectionId,
        sectionLabel,
        lens,
        reasoningPreset,
        connectionId: chosen?.connectionId,
        model: chosen?.model,
        focusPrompt: focusPrompt.trim() || undefined,
      });
      const res = normalizeAuditResult(rawRes, sectionId, sectionLabel, lens, reasoningPreset);
      if (!res) {
        throw new Error('Received an empty audit response from the server.');
      }
      setResult(res);
      const updatedHistory = saveSectionAuditHistory(sectionId, {
        id: `${res.generatedAt}-${res.score}`,
        sectionId,
        generatedAt: res.generatedAt,
        lens: res.lens,
        score: res.score,
        riskLevel: res.riskLevel,
        modelUsed: res.modelUsed,
        result: res,
      });
      setHistory(updatedHistory);
      onAuditUpdated?.();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Advanced AI Audit failed.');
    } finally {
      setRunning(false);
    }
  }

  async function handleCopyCommand(cmd: string) {
    try {
      await navigator.clipboard.writeText(cmd);
      pushToast('Copied command to clipboard.', 'success');
    } catch {
      pushToast('Clipboard unavailable in this browser context.', 'warning');
    }
  }

  function handleDispatchCommand(cmd: string, label?: string) {
    if (onSendCommandToWorkbench) {
      onSendCommandToWorkbench(cmd, label || `AI Audit (${sectionLabel})`);
      onClose();
    } else {
      void handleCopyCommand(cmd);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Advanced AI Audit for ${sectionLabel}`}
      className="fixed inset-0 z-50 bg-[#05070A]/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 font-mono"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col bg-white dark:bg-[#0E1217] border border-[#0284C7] dark:border-[#FF8A00] tui-pane shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-[#CBD5E1] dark:border-[#263038] bg-[#F1F5F9] dark:bg-[#141A21] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Bot className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-xs sm:text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3] truncate">
                ADVANCED AI AUDIT // {(sectionLabel || sectionId || 'PANEL').toUpperCase()}
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] truncate">
                Live host &amp; panel telemetry analysis with structured findings, severity scoring &amp; Workbench commands.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Advanced AI Audit"
            className="p-1.5 border border-[#CBD5E1] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto console-scroll p-4 space-y-4">
          <form onSubmit={handleRunAudit} className="space-y-3 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#090C10] p-3.5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {/* Provider & Model */}
              <label className="block space-y-1">
                <span className="text-[10px] font-bold uppercase text-[#475569] dark:text-[#8B98A5]">
                  AI Provider &amp; Model
                </span>
                <select
                  value={selectedModelKey}
                  onChange={(e) => setSelectedModelKey(e.target.value)}
                  className="w-full px-2.5 py-1.5 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418]"
                >
                  {modelChoices.length === 0 ? (
                    <option value="">Server Default / Auto Failover</option>
                  ) : (
                    modelChoices.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))
                  )}
                </select>
              </label>

              {/* Thinking / Reasoning Depth */}
              <div className="space-y-1">
                <span className="block text-[10px] font-bold uppercase text-[#475569] dark:text-[#8B98A5]">
                  Thinking Depth (Gemini 4 / Multi-Provider)
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {REASONING_OPTIONS.map((opt) => {
                    const active = reasoningPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setReasoningPreset(opt.id)}
                        className={`px-2 py-1 text-left border transition-colors ${
                          active
                            ? 'border-[#0284C7] dark:border-[#FF8A00] bg-[#E0F2FE] dark:bg-[#FF8A00]/15 text-[#0369A1] dark:text-[#FF8A00] font-bold'
                            : 'border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#8B98A5]'
                        }`}
                      >
                        <div className="text-[11px]">{opt.label}</div>
                        <div className="text-[9px] opacity-80">{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Audit Lens */}
            <div className="space-y-1 text-xs">
              <span className="block text-[10px] font-bold uppercase text-[#475569] dark:text-[#8B98A5]">
                Audit Lens
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {LENS_OPTIONS.map((opt) => {
                  const active = lens === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLens(opt.id)}
                      className={`px-2.5 py-1.5 text-[11px] border text-center transition-colors ${
                        active
                          ? 'border-[#16A34A] dark:border-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417] text-[#15803D] dark:text-[#3FB950] font-bold'
                          : 'border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#8B98A5]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Focus Prompt & Execute */}
            <div className="flex flex-col sm:flex-row gap-2 text-xs">
              <input
                type="text"
                value={focusPrompt}
                onChange={(e) => setFocusPrompt(e.target.value)}
                placeholder={`Optional focus prompt for ${sectionLabel} (e.g., check open ports, driver risks, rollback steps)...`}
                className="flex-1 px-2.5 py-1.5 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418]"
              />
              <button
                type="submit"
                disabled={running}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 font-bold tui-pane border border-[#0284C7] dark:border-[#FF8A00] bg-[#0284C7] dark:bg-[#C85A00] text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
                <span>{running ? 'Running Deep Audit...' : 'Run Advanced AI Audit'}</span>
              </button>
            </div>
          </form>

          {error && (
            <div
              role="alert"
              className="p-3 border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] text-xs text-[#B91C1C] dark:text-[#F85149] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">AI Audit Unavailable</p>
                <p className="mt-0.5">{error}</p>
              </div>
            </div>
          )}

          {!result && !error && !running && (
            <div className="p-6 text-center border border-dashed border-[#CBD5E1] dark:border-[#263038] text-xs text-[#64748B] dark:text-[#8B98A5] space-y-1.5">
              <Cpu className="w-5 h-5 mx-auto text-[#0284C7] dark:text-[#FF8A00]" />
              <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                Ready to audit {sectionLabel}
              </p>
              <p>
                Select your AI model, reasoning depth, and lens above, then click{' '}
                <strong>Run Advanced AI Audit</strong> to analyze live subsystem telemetry.
              </p>
            </div>
          )}

          {result && (
            <div className="space-y-4 text-xs">
              {/* Audit History Strip */}
              {history.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F]">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[#64748B] dark:text-[#8B98A5] mr-1">
                    <History className="w-3 h-3" aria-hidden="true" />
                    <span>History ({history.length}):</span>
                  </span>
                  {history.map((entry) => {
                    const isCurrent = result.generatedAt === entry.generatedAt;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => setResult(entry.result)}
                        className={`px-2 py-0.5 text-[10px] border tabular-nums transition-colors ${
                          isCurrent
                            ? 'border-[#0284C7] dark:border-[#FF8A00] bg-[#E0F2FE] dark:bg-[#FF8A00]/15 text-[#0369A1] dark:text-[#FF8A00] font-bold'
                            : 'border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#8B98A5]'
                        }`}
                      >
                        {entry.score}/100 · {entry.lens} ·{' '}
                        {new Date(entry.generatedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Score & Metadata Header */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3 p-3 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] flex flex-col justify-center items-center text-center">
                  <span className="text-[10px] uppercase text-[#64748B] dark:text-[#8B98A5]">
                    HEALTH SCORE
                  </span>
                  <div className="flex items-baseline gap-1.5 mt-0.5">
                    <span className="font-display text-2xl font-bold text-[#0F172A] dark:text-[#E6EDF3] tabular-nums">
                      {result.score}
                      <span className="text-xs font-normal text-[#64748B]">/100</span>
                    </span>
                    {scoreDelta !== null && (
                      <span
                        className={`text-[11px] font-bold tabular-nums ${
                          scoreDelta > 0
                            ? 'text-[#16A34A] dark:text-[#3FB950]'
                            : scoreDelta < 0
                              ? 'text-[#DC2626] dark:text-[#F85149]'
                              : 'text-[#64748B]'
                        }`}
                      >
                        {scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta}
                      </span>
                    )}
                  </div>
                  <span
                    className={`mt-1 px-2 py-0.5 text-[10px] font-bold uppercase border ${getSeverityBadgeClass(
                      result.riskLevel || 'medium'
                    )}`}
                  >
                    RISK: {result.riskLevel || 'medium'}
                  </span>
                </div>

                <div className="sm:col-span-9 p-3 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-[#8B98A5] tabular-nums">
                    <span>
                      Engine: <strong className="text-[#0F172A] dark:text-[#E6EDF3]">{result.connectionName || 'AI Router'}</strong> ({result.modelUsed || 'default'})
                    </span>
                    <span className="flex items-center gap-2">
                      {(result.dlpRedactionCount ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase border border-[#16A34A]/60 text-[#15803D] dark:text-[#3FB950]">
                          DLP SCRUBBED {result.dlpRedactionCount}
                        </span>
                      )}
                      <span>
                        {(result.reasoningPreset || reasoningPreset || 'balanced').toUpperCase()} · {result.latencyMs ?? 0} ms · ~{result.estTokens ?? 0} tok
                      </span>
                    </span>
                  </div>
                  <p className="text-[#0F172A] dark:text-[#E6EDF3] leading-relaxed">
                    {result.executiveSummary}
                  </p>
                  {(result.contextSources ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {(result.contextSources ?? []).map((src) => (
                        <span
                          key={src}
                          className="px-1.5 py-0.5 text-[10px] border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418] text-[#475569] dark:text-[#8B98A5]"
                        >
                          {src}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Structured Findings */}
              <div className="space-y-2">
                <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#FF8A00]" />
                  <span>Structured Findings ({(result.findings ?? []).length})</span>
                </h3>
                {(result.findings ?? []).map((f, idx) => (
                  <div
                    key={`${f.title}-${idx}`}
                    className="p-3 border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold uppercase border ${getSeverityBadgeClass(
                            f.severity
                          )}`}
                        >
                          {f.severity}
                        </span>
                        <span className="font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                          {f.title}
                        </span>
                      </div>
                      {f.command && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDispatchCommand(f.command!, f.title)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold border border-[#16A34A] dark:border-[#3FB950] text-[#15803D] dark:text-[#3FB950] hover:bg-[#ECFDF5] dark:hover:bg-[#0F2417]"
                          >
                            <Terminal className="w-3 h-3" />
                            <span>{onSendCommandToWorkbench ? 'Send to Terminal' : 'Copy Command'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyCommand(f.command!)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] border border-[#CBD5E1] dark:border-[#263038] hover:border-[#0284C7]"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">{f.detail}</p>
                    <p className="text-[11px] text-[#0F172A] dark:text-[#E6EDF3]">
                      <strong>Action:</strong> {f.recommendation}
                    </p>
                    {f.command && (
                      <code className="block p-1.5 text-[10px] bg-[#F8FAFC] dark:bg-[#07090B] border border-[#CBD5E1] dark:border-[#263038] text-[#0284C7] dark:text-[#58A6FF] break-all">
                        {f.command}
                      </code>
                    )}
                  </div>
                ))}
              </div>

              {/* Recommended Commands */}
              {(result.recommendedCommands ?? []).length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-display text-xs font-bold text-[#0F172A] dark:text-[#E6EDF3] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#3FB950]" />
                    <span>Recommended Remediation Commands ({(result.recommendedCommands ?? []).length})</span>
                  </h3>
                  <div className="space-y-2">
                    {(result.recommendedCommands ?? []).map((rc, idx) => (
                      <div
                        key={`${rc.label}-${idx}`}
                        className="p-2.5 border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">
                              {rc.label}
                            </span>
                            <span className="px-1.5 py-0.5 text-[9px] uppercase border border-[#CBD5E1] dark:border-[#263038] text-[#64748B] dark:text-[#8B98A5]">
                              {rc.riskHint}
                            </span>
                          </div>
                          <code className="block text-[10px] text-[#0284C7] dark:text-[#58A6FF] break-all">
                            {rc.command}
                          </code>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDispatchCommand(rc.command, rc.label)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold border border-[#16A34A] dark:border-[#3FB950] bg-[#16A34A] dark:bg-[#238636] text-white"
                          >
                            <Terminal className="w-3 h-3" />
                            <span>{onSendCommandToWorkbench ? 'Send to Terminal' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopyCommand(rc.command)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] border border-[#CBD5E1] dark:border-[#263038] bg-white dark:bg-[#101418]"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
