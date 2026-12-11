import React, { useCallback, useEffect, useState } from 'react';
import {
  Terminal,
  FolderOpen,
  Bookmark,
  Activity,
  Shield,
  Bot,
  Lock,
  Menu,
  X,
  Sun,
  Moon,
  Server,
  Search,
  Cpu,
  Monitor,
  ShieldAlert,
  Settings,
  Smartphone,
  Radio,
  HardDrive,
  Crosshair,
  PanelLeftClose,
  PanelLeftOpen,
  Eye,
  EyeOff,
  HardDriveDownload,
  Sliders,
  DatabaseBackup,
  Gamepad2,
} from 'lucide-react';
import { api } from './lib/api';
import { usePrivacy } from './lib/PrivacyContext';
import { TelemetryProvider } from './lib/TelemetryContext';
import { GlobalTransferDock, TransferProgressProvider } from './lib/TransferProgressContext';
import { useToast } from './lib/ToastContext';
import { VaultGate } from './components/VaultGate';
import { MoneyDeckLogo } from './components/MoneyDeckLogo';
import { TacticalMeshHudView } from './components/TacticalMeshHudView';
import { FeldmanSubdeckBanner } from './components/FeldmanSubdeckBanner';
import { WorkbenchView } from './components/WorkbenchView';
import { WorkspaceView } from './components/WorkspaceView';
import { ScriptsView } from './components/ScriptsView';
import { ResourcesView } from './components/ResourcesView';
import { SystemOpsView } from './components/SystemOpsView';
import { LocalAiStudioView } from './components/LocalAiStudioView';
import { AgentHubView } from './components/AgentHubView';
import { VirtualizationView } from './components/VirtualizationView';
import { AndroidAdbView } from './components/AndroidAdbView';
import { NetworkRadarView } from './components/NetworkRadarView';
import { SecurityCenterView } from './components/SecurityCenterView';
import { WindowsUpdatesTab } from './components/WindowsUpdatesTab';
import { WindowsTweakerTab } from './components/WindowsTweakerTab';
import { RegistryMaintenanceTab } from './components/RegistryMaintenanceTab';
import { GamingOptimizerTab } from './components/GamingOptimizerTab';
import { AuditSetupView } from './components/AuditSetupView';
import { CommandPalette } from './components/CommandPalette';
import type {
  AgentConfig,
  AiUsageTelemetry,
  ApiConnectionConfig,
  AppPermission,
  AttachedFileContext,
  AuditEntry,
  AuthStatus,
  DeckSettings,
  ExecutionMode,
  GeminiMessage,
  GeminiModelId,
  SavedScript,
  ScheduledJob,
  ShellExecutionResult,
  SystemInfo,
  SystemMetrics,
  WorkspaceBookmark,
  WorkspaceProfile,
} from './types/moneydeck';

type NavSection =
  | 'mesh-hud'
  | 'workbench'
  | 'workspace'
  | 'scripts'
  | 'ai-studio'
  | 'agents'
  | 'resources'
  | 'ops'
  | 'virt'
  | 'win-updates'
  | 'win-tweaker'
  | 'win-registry'
  | 'win-gaming'
  | 'adb'
  | 'network-radar'
  | 'security'
  | 'audit';

const INITIAL_SETTINGS: DeckSettings = {
  autoLockMinutes: 0,
  commandTimeoutSec: 30,
  customDenylist: ['format-volume', 'cipher /w'],
  customAllowlist: ['git status', 'Get-Volume'],
  alerts: {
    cpuPct: 90,
    ramPct: 85,
    gpuTempC: 82,
    diskPct: 85,
  },
  ai: {
    reasoningPreset: 'balanced',
    failoverConnectionIds: ['conn-gemini', 'conn-ollama'],
    globalSystemInstructions: '',
  },
  terminal: {
    fontSizePx: 12,
    lineWrap: true,
  },
  bookmarks: [{ id: 'bm-root', name: 'Workspace Root', relativePath: '' }],
};

interface NavItemDef {
  id: NavSection;
  index: string;
  label: string;
  breadcrumb: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
}

const NAV_GROUPS: Array<{ title: string; items: NavItemDef[] }> = [
  {
    title: 'COMMAND & WORKSPACE',
    items: [
      {
        id: 'mesh-hud',
        index: '0',
        label: 'Money 3D Command Deck',
        breadcrumb: '3D Singularity Mesh, Radar & Live Telemetry',
        icon: Crosshair,
      },
      {
        id: 'workbench',
        index: '1',
        label: 'Terminal & Copilot',
        breadcrumb: 'PowerShell 7, WSL2 & Multi-AI Copilot',
        icon: Terminal,
      },
      {
        id: 'workspace',
        index: '2',
        label: 'Workspace & Editor',
        breadcrumb: 'Multi-Workspace Explorer & Code Editor',
        icon: FolderOpen,
      },
      {
        id: 'scripts',
        index: '3',
        label: 'Macros & Automation',
        breadcrumb: 'Saved Macros & Scheduled Watchdogs',
        icon: Bookmark,
      },
    ],
  },
  {
    title: 'AI & AUTONOMOUS AGENTS',
    items: [
      {
        id: 'ai-studio',
        index: '4',
        label: 'AI Model Studio',
        breadcrumb: 'Local Ollama, HuggingFace GGUF, Providers & Arena',
        icon: Cpu,
      },
      {
        id: 'agents',
        index: '5',
        label: 'Autonomous Agent Hub',
        breadcrumb: 'Tool-Use Loop, Crews, Cited RAG Vault & MCP',
        icon: Bot,
      },
    ],
  },
  {
    title: 'HARDWARE & INFRA',
    items: [
      {
        id: 'resources',
        index: '6',
        label: 'Hardware Telemetry',
        breadcrumb: 'Zero-Latency CPU, GPU, RAM, Disk & Net',
        icon: Activity,
      },
      {
        id: 'ops',
        index: '7',
        label: 'Services, Git & Docker',
        breadcrumb: 'Windows Services, Listening Ports, Git & Containers',
        icon: Server,
      },
      {
        id: 'virt',
        index: '8',
        label: 'VMs, WSL2 & Sandbox',
        breadcrumb: 'WSL2 Distros, Hyper-V/VBox & Windows Sandbox',
        icon: Monitor,
      },
    ],
  },
  {
    title: 'WINDOWS SYSTEM SUITE',
    items: [
      {
        id: 'win-updates',
        index: '9',
        label: 'Drivers & Updates',
        breadcrumb: 'NVIDIA, AMD, Intel DSA, MS Catalog, WinGet, Choco & Scoop',
        icon: HardDriveDownload,
      },
      {
        id: 'win-tweaker',
        index: '10',
        label: 'Windows 10/11 Tweaker',
        breadcrumb: '26 Reversible Tweaks & Auto .reg Backups',
        icon: Sliders,
      },
      {
        id: 'win-registry',
        index: '11',
        label: 'Registry & Backups',
        breadcrumb: '.reg Snapshot Vault, Restore Points & Safe Orphan Scan',
        icon: DatabaseBackup,
      },
      {
        id: 'win-gaming',
        index: '12',
        label: 'Gaming Optimizer',
        breadcrumb: 'FPS vs. Visuals, HAGS, MPO & GPU Tuning',
        icon: Gamepad2,
      },
    ],
  },
  {
    title: 'NETWORK & MOBILE',
    items: [
      {
        id: 'network-radar',
        index: '13',
        label: 'Wi-Fi, LAN & Servers',
        breadcrumb: 'Wi-Fi Spectrum, LAN Radar & Server Fleet',
        icon: Radio,
      },
      {
        id: 'adb',
        index: '14',
        label: 'Android ADB Bridge',
        breadcrumb: 'USB/Wi-Fi ADB Shell, Logcat AI & APKs',
        icon: Smartphone,
      },
    ],
  },
  {
    title: 'SECURITY & DEPLOYMENT',
    items: [
      {
        id: 'security',
        index: '15',
        label: 'Zero-Trust & Policies',
        breadcrumb: '2FA, DLP, Hardening, Guardrails & Audit Ledger',
        icon: Shield,
      },
      {
        id: 'audit',
        index: '16',
        label: 'Host Settings & IIS',
        breadcrumb: 'AI Failover, Alerts & IIS Deployment ZIP',
        icon: Settings,
      },
    ],
  },
];

const NAV_ITEMS: NavItemDef[] = NAV_GROUPS.flatMap((g) => g.items);

export default function App() {
  // Auth token stays strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const { privateMode, togglePrivateMode, mIp } = usePrivacy();
  const toast = useToast();

  // Workspace state (defaults to Feldman 3D Mesh HUD)
  const [activeNav, setActiveNav] = useState<NavSection>('mesh-hud');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved =
        localStorage.getItem('moneydeck-sidebar-collapsed') ??
        localStorage.getItem('commanddeck-sidebar-collapsed');
      return saved === 'true';
    } catch {
      return false;
    }
  });
  // Default to Feldman Tactical Amber Dark HUD unless user explicitly chose light
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved =
        localStorage.getItem('moneydeck-theme') ??
        localStorage.getItem('commanddeck-theme');
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });
  const [sessionSeconds, setSessionSeconds] = useState<number>(0);
  const [clockTime, setClockTime] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  });

  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [systemMetrics, setSystemMetrics] = useState<SystemMetrics | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceProfile[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('ws-primary');
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('approval-required');
  const [apps, setApps] = useState<AppPermission[]>([]);
  const [agents, setAgents] = useState<AgentConfig[]>([]);
  const [scripts, setScripts] = useState<SavedScript[]>([]);
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  const [connections, setConnections] = useState<ApiConnectionConfig[]>([]);
  const [settings, setSettings] = useState<DeckSettings>(INITIAL_SETTINGS);
  const [aiUsage, setAiUsage] = useState<AiUsageTelemetry | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('agent-architect');
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>('conn-gemini');
  const [selectedModel, setSelectedModel] = useState<GeminiModelId>('gemini-4-hydrogen');
  const [activeCwd, setActiveCwd] = useState<string>('');
  const [workspaceTargetDir, setWorkspaceTargetDir] = useState<string | undefined>(undefined);
  const [attachedFile, setAttachedFile] = useState<AttachedFileContext | null>(null);
  const [pendingMacro, setPendingMacro] = useState<SavedScript | null>(null);
  const [pendingCommandDraft, setPendingCommandDraft] = useState<{
    command: string;
    label?: string;
  } | null>(null);
  const [pendingPromptText, setPendingPromptText] = useState<string | null>(null);
  const [pendingWslTab, setPendingWslTab] = useState<{ distro?: string; nonce: number } | null>(
    null
  );
  const [consoleHistory, setConsoleHistory] = useState<ShellExecutionResult[]>([]);
  const [geminiMessages, setGeminiMessages] = useState<GeminiMessage[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  // Sync Tailwind v4 `.dark`, `.theme-feldman`, and `.theme-paper` classes on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.classList.toggle('theme-feldman', darkMode);
    document.documentElement.classList.toggle('theme-paper', !darkMode);
    try {
      localStorage.setItem('moneydeck-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem('moneydeck-sidebar-collapsed', sidebarCollapsed ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }, [sidebarCollapsed]);

  // Live mission timer & telemetry clock
  useEffect(() => {
    const updateClock = () => {
      setSessionSeconds((s) => s + 1);
      const now = new Date();
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');
      setClockTime(`${hh}:${mm}:${ss}`);
    };
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Initial auth check (supports RAM-only token OR optional HttpOnly cookie session)
  useEffect(() => {
    let cancelled = false;
    api
      .getAuthStatus(token)
      .then((status) => {
        if (!cancelled) {
          setAuthStatus(status);
          if (!token && status.authenticated && status.cookieSessionActive) {
            setToken('__cookie_session__');
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAuthError('Unable to reach the local MoneyDeck server.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const loadWorkspaceData = useCallback(async (activeToken: string) => {
    setLoadingWorkspace(true);
    try {
      const [
        sys,
        metrics,
        wsRes,
        policies,
        agentRes,
        scriptRes,
        jobRes,
        connRes,
        settingsRes,
        auditRes,
      ] = await Promise.all([
        api.getSystemInfo(activeToken),
        api.getSystemMetrics(activeToken),
        api.getWorkspaces(activeToken),
        api.getPolicies(activeToken),
        api.getAgents(activeToken),
        api.getScripts(activeToken),
        api.getJobs(activeToken),
        api.getConnections(activeToken),
        api.getSettings(activeToken),
        api.getAuditLog(activeToken),
      ]);
      setSystemInfo(sys);
      setSystemMetrics(metrics);
      setWorkspaces(wsRes.workspaces);
      setActiveWorkspaceId(wsRes.activeWorkspaceId);
      setConnections(connRes.connections);
      setSettings(settingsRes.settings);
      setAiUsage(settingsRes.aiUsage);
      const firstEnabled = connRes.connections.find((c) => c.enabled && c.models.length > 0);
      if (firstEnabled) {
        setSelectedConnectionId(firstEnabled.id);
        setSelectedModel(firstEnabled.defaultModel || firstEnabled.models[0]);
      } else if (sys.modelName) {
        setSelectedModel(sys.modelName);
      }
      setExecutionMode(policies.executionMode);
      setApps(policies.apps);
      setAgents(agentRes.agents);
      setScripts(scriptRes.scripts);
      setJobs(jobRes.jobs);
      setAuditEntries(auditRes.entries);
    } catch {
      setToken(null);
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      loadWorkspaceData(token);
    }
  }, [token, loadWorkspaceData]);

  const refreshAudit = useCallback(() => {
    if (!token) return;
    api
      .getAuditLog(token)
      .then((res) => setAuditEntries(res.entries))
      .catch(() => {});
  }, [token]);

  const refreshMetrics = useCallback(() => {
    if (!token) return;
    api
      .getSystemMetrics(token)
      .then((res) => setSystemMetrics(res))
      .catch(() => {});
  }, [token]);

  const handleWorkspaceChanged = useCallback(
    (nextActiveId: string, nextRoot: string, nextWorkspaces: WorkspaceProfile[]) => {
      setWorkspaces(nextWorkspaces);
      setActiveWorkspaceId(nextActiveId);
      setActiveCwd('');
      setSystemInfo((prev) => (prev ? { ...prev, workspaceRoot: nextRoot } : prev));
    },
    []
  );

  async function handleQuickSwitchWorkspace(workspaceId: string) {
    if (!token || workspaceId === activeWorkspaceId) return;
    try {
      const res = await api.switchWorkspace(token, workspaceId);
      handleWorkspaceChanged(res.activeWorkspaceId, res.activeWorkspaceRoot, res.workspaces);
      refreshAudit();
      toast.info('Switched active workspace.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to switch workspace.');
    }
  }

  async function handleSaveMacroFromWorkbench(command: string, suggestedName?: string) {
    if (!token) return;
    const cleanName = suggestedName?.trim() || command.split(/\s+/).slice(0, 3).join(' ');
    const res = await api.createScript(token, {
      name: cleanName.slice(0, 60),
      category: 'Custom',
      command,
      description: 'Saved directly from Workbench console.',
      pinned: true,
    });
    setScripts((prev) => [res.script, ...prev]);
    toast.success(`Saved macro "${res.script.name}".`);
  }

  async function handleRunMacroFromLibrary(script: SavedScript) {
    if (token) {
      api
        .updateScript(token, script.id, { markRun: true })
        .then((res) => {
          setScripts((prev) => prev.map((s) => (s.id === script.id ? res.script : s)));
        })
        .catch(() => {});
    }
    setPendingMacro(script);
    setActiveNav('workbench');
  }

  const handleLockVault = useCallback(async () => {
    if (token) {
      await api.logout(token).catch(() => {});
    }
    setToken(null);
    setConsoleHistory([]);
    setGeminiMessages([]);
    setAttachedFile(null);
    setActiveCwd('');
    setPaletteOpen(false);
    setMobileMenuOpen(false);
  }, [token]);

  // Global Ctrl+K / Cmd+K launcher shortcut
  useEffect(() => {
    if (!token) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [token]);

  // Idle auto-lock timer
  useEffect(() => {
    if (!token || !settings.autoLockMinutes || settings.autoLockMinutes <= 0) return;
    const timeoutMs = settings.autoLockMinutes * 60_000;
    let timer = window.setTimeout(() => {
      handleLockVault();
    }, timeoutMs);

    function resetTimer() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        handleLockVault();
      }, timeoutMs);
    }

    const events: Array<keyof WindowEventMap> = ['mousemove', 'keydown', 'mousedown', 'touchstart'];
    for (const evt of events) {
      window.addEventListener(evt, resetTimer, { passive: true });
    }
    return () => {
      window.clearTimeout(timer);
      for (const evt of events) {
        window.removeEventListener(evt, resetTimer);
      }
    };
  }, [token, settings.autoLockMinutes, handleLockVault]);

  async function handleUpdateBookmarks(bookmarks: WorkspaceBookmark[]) {
    if (!token) return;
    const nextSettings: DeckSettings = { ...settings, bookmarks };
    setSettings(nextSettings);
    try {
      const res = await api.saveSettings(token, nextSettings);
      setSettings(res.settings);
    } catch {
      // Revert silently if save fails
    }
  }

  function handleLaunchAgent(agentId: string) {
    setSelectedAgentId(agentId);
    const picked = agents.find((a) => a.id === agentId);
    if (picked?.preferredConnectionId && picked?.preferredModel) {
      const conn = connections.find(
        (c) => c.id === picked.preferredConnectionId && c.enabled
      );
      if (conn) {
        setSelectedConnectionId(conn.id);
        setSelectedModel(picked.preferredModel);
      }
    }
    setActiveNav('workbench');
  }

  const [confirmPanic, setConfirmPanic] = useState(false);

  async function handleModeChange(mode: ExecutionMode) {
    if (!token) return;
    const res = await api.setExecutionMode(token, mode);
    setExecutionMode(res.executionMode);
  }

  async function handleTriggerPanicLockdown() {
    if (!token) return;
    setConfirmPanic(false);
    try {
      await api.triggerPanicLockdown(token);
    } catch {
      // Proceed with client lockdown regardless
    }
    setExecutionMode('safe-allowlist');
    setToken(null);
    try {
      const st = await api.getAuthStatus(null);
      setAuthStatus(st);
    } catch {
      // Ignore
    }
  }

  if (authError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#EEF2F6] dark:bg-[#0A0D0F] text-[#0F172A] dark:text-[#E6EDF3]">
        <div className="max-w-md w-full bg-white dark:bg-[#101418] border border-[#CBD5E1] dark:border-[#263038] tui-pane p-6 space-y-3">
          <h1 className="font-display text-base font-bold">Server Unavailable</h1>
          <p className="text-xs text-[#475569] dark:text-[#8B98A5]">{authError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-semibold tui-pane border border-[#0284C7] dark:border-[#3FB950] bg-[#0284C7] dark:bg-[#238636] text-white hover:bg-[#0369A1] dark:hover:opacity-90"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#EEF2F6] dark:bg-[#0A0D0F] text-[#475569] dark:text-[#8B98A5] text-xs font-mono">
        Initializing local MoneyDeck session...
      </div>
    );
  }

  if (!token) {
    return (
      <VaultGate
        authStatus={authStatus}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onAuthenticated={(newToken) => {
          setToken(newToken);
          setAuthStatus({ ...authStatus, authenticated: true, needsSetup: false });
        }}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeNav) ?? NAV_ITEMS[0];
  const fullAccessAppsCount = apps.filter((a) => a.accessLevel === 'full-access').length;
  const uptimeMm = String(Math.floor(sessionSeconds / 60)).padStart(2, '0');
  const uptimeSs = String(sessionSeconds % 60).padStart(2, '0');
  const ramPct = systemMetrics?.usedMemoryPct ?? 41;

  return (
    <TelemetryProvider token={token}>
    <TransferProgressProvider>
    <div className="min-h-screen bg-[#EEF2F6] dark:bg-[#0A0D0F] text-[#0F172A] dark:text-[#E6EDF3] flex font-mono">
      {/* Desktop Sidebar (Collapsible 256px / 68px) */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 bg-white dark:bg-[#101418] border-r border-[#CBD5E1] dark:border-[#263038] transition-[width] duration-200 ${
          sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-[256px]'
        }`}
      >
        <div
          className={`h-16 flex items-center border-b border-[#CBD5E1] dark:border-[#263038] ${
            sidebarCollapsed ? 'px-2 justify-center gap-1' : 'px-3.5 justify-between'
          }`}
        >
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <MoneyDeckLogo className="w-7 h-7 shrink-0" />
              <div className="min-w-0">
                <span className="block font-display text-xs font-bold tracking-wider uppercase whitespace-nowrap text-[#0F172A] dark:text-[#E6EDF3]">
                  MONEYDECK // 3D
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#0284C7] dark:text-[#3FB950] truncate">
                  COMMAND DECK · TTY0
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar menu' : 'Collapse sidebar menu'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 tui-pane border border-[#CBD5E1] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#0284C7] dark:hover:border-[#FF8A00] hover:bg-[#F0F9FF] dark:hover:bg-[#161D24] hover:text-[#0369A1] dark:hover:text-[#F5E7D6] transition-colors shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4 text-[#0284C7] dark:text-[#FF8A00]" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav
          className={`flex-1 overflow-y-auto console-scroll ${
            sidebarCollapsed ? 'p-1.5 space-y-2' : 'p-2.5 space-y-3'
          }`}
          aria-label="Workspace sections"
        >
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              {!sidebarCollapsed ? (
                <p className="px-3 pt-1 text-[10px] font-bold tracking-wider uppercase text-[#64748B] dark:text-[#6E7B88]">
                  {group.title}
                </p>
              ) : (
                <div className="border-t border-[#CBD5E1]/70 dark:border-[#263038] my-1" />
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveNav(item.id)}
                    title={`[${item.index}] ${item.label} — ${item.breadcrumb}`}
                    aria-label={`${item.label} [${item.index}]`}
                    className={`w-full flex items-center tui-pane text-xs font-medium transition-colors whitespace-nowrap border ${
                      sidebarCollapsed
                        ? 'flex-col justify-center gap-0.5 px-1 py-1.5'
                        : 'justify-between gap-2 px-3 py-1.5'
                    } ${
                      isActive
                        ? 'bg-[#E0F2FE] text-[#0369A1] border-[#38BDF8] font-semibold dark:bg-[#161D24] dark:text-[#3FB950] dark:border-[#3FB950]'
                        : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:bg-[#F1F5F9] dark:hover:bg-[#161D24] hover:text-[#0F172A] dark:hover:text-[#E6EDF3]'
                    }`}
                  >
                    {sidebarCollapsed ? (
                      <>
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="text-[9px] opacity-80 tabular-nums leading-none">
                          [{item.index}]
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="text-[10px] opacity-70 tabular-nums">[{item.index}]</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div
          className={`border-t border-[#CBD5E1] dark:border-[#263038] text-[11px] text-[#475569] dark:text-[#8B98A5] ${
            sidebarCollapsed ? 'p-1.5 space-y-1.5' : 'p-3.5 space-y-3'
          }`}
        >
          {!sidebarCollapsed && (
            <div className="space-y-1">
              <p className="font-semibold text-[#0F172A] dark:text-[#E6EDF3]">Host Context</p>
              <p className="tabular-nums whitespace-nowrap">
                {workspaces.length} workspaces · {scripts.length} macros · {fullAccessAppsCount} full
              </p>
              <p className="truncate">
                {systemInfo
                  ? `${systemInfo.platform}/${systemInfo.arch} · ${systemInfo.nodeVersion}`
                  : 'loading'}
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            title={darkMode ? 'Switch to Paper White Light Mode' : 'Switch to Money Amber Dark HUD'}
            className={`w-full flex items-center justify-center gap-2 tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-transparent text-[#0F172A] dark:text-[#E6EDF3] hover:bg-[#E0F2FE] hover:border-[#38BDF8] hover:text-[#0369A1] dark:hover:bg-[#161D24] transition-colors whitespace-nowrap ${
              sidebarCollapsed ? 'p-2' : 'px-3 py-2'
            }`}
          >
            {darkMode ? (
              <>
                <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {!sidebarCollapsed && <span>Paper White Mode</span>}
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5 shrink-0 text-[#0284C7]" aria-hidden="true" />
                {!sidebarCollapsed && <span>Money Dark HUD</span>}
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-64 max-w-[82vw] bg-white dark:bg-[#101418] h-full flex flex-col border-r border-[#CBD2D9] dark:border-[#263038]">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#CBD2D9] dark:border-[#263038]">
              <div className="flex items-center gap-2">
                <MoneyDeckLogo className="w-6 h-6 shrink-0" />
                <span className="font-display text-sm font-bold">MONEYDECK // 3D</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-2.5 space-y-3 overflow-y-auto console-scroll" aria-label="Mobile workspace sections">
              {NAV_GROUPS.map((group) => (
                <div key={group.title} className="space-y-1">
                  <p className="px-3 pt-1 text-[10px] font-bold tracking-wider uppercase text-[#64748B] dark:text-[#6E7B88]">
                    {group.title}
                  </p>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeNav === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveNav(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 tui-pane text-xs font-medium border ${
                          isActive
                            ? 'bg-[#E0F2FE] text-[#0369A1] border-[#38BDF8] font-semibold dark:bg-[#161D24] dark:text-[#3FB950] dark:border-[#3FB950]'
                            : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:bg-[#F1F5F9] dark:hover:bg-[#161D24]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="text-[10px] opacity-70">[{item.index}]</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="p-3 border-t border-[#CBD5E1] dark:border-[#263038]">
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-transparent text-[#0F172A] dark:text-[#E6EDF3]"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5 text-[#0284C7]" />}
                <span>{darkMode ? 'Paper White Mode' : 'Money Dark HUD'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Tactical Telemetry Ribbon */}
        <header className="bg-white dark:bg-[#101418] border-b border-[#CBD5E1] dark:border-[#263038] shrink-0">
          <div className="h-16 px-4 sm:px-5 flex items-center justify-between gap-4">
            {/* Left Brand & Active Route */}
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-2 -ml-2 text-[#475569] dark:text-[#8B98A5] hover:text-[#0F172A] dark:hover:text-white"
              >
                <Menu className="w-4 h-4" />
              </button>
              <MoneyDeckLogo className="hidden sm:block w-8 h-8 shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <span className="font-display font-bold tracking-wider uppercase text-[#0F172A] dark:text-[#E6EDF3] shrink-0">
                    MONEYDECK
                  </span>
                  <span className="text-[#94A3B8] dark:text-[#4B5865] shrink-0" aria-hidden="true">
                    ·
                  </span>
                  <h1 className="font-display font-semibold text-[#0284C7] dark:text-[#3FB950] truncate">
                    [{currentNav.index}] {currentNav.label}
                  </h1>
                </div>
                <p className="text-[10px] tracking-widest uppercase text-[#64748B] dark:text-[#8B98A5] truncate">
                  {mIp('127.0.0.1:3000')} · {currentNav.breadcrumb}
                </p>
              </div>
            </div>

            {/* Center Tactical Telemetry Strip */}
            <div className="hidden 2xl:flex shrink-0 items-center gap-5 px-4 py-1.5 border-x border-[#CBD5E1] dark:border-[#263038] tabular-nums">
              <div>
                <span className="block font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                  {uptimeMm}:{uptimeSs}
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#64748B] dark:text-[#8B98A5]">
                  SESSION
                </span>
              </div>
              <div>
                <span className="block font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                  {scripts.length}
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#64748B] dark:text-[#8B98A5]">
                  MACROS
                </span>
              </div>
              <div>
                <span className="block font-display text-sm font-bold text-[#0F172A] dark:text-[#E6EDF3]">
                  {agents.length}
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#64748B] dark:text-[#8B98A5]">
                  AGENTS
                </span>
              </div>
              <div>
                <span className="block font-display text-sm font-bold text-[#0284C7] dark:text-[#3FB950]">
                  {ramPct}%
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#64748B] dark:text-[#8B98A5]">
                  RAM LOAD
                </span>
              </div>
              <div>
                <span className="block font-display text-sm font-bold text-[#0284C7] dark:text-[#3FB950]">
                  ${(aiUsage?.estimatedCostUsd ?? 0).toFixed(aiUsage?.estimatedCostUsd && aiUsage.estimatedCostUsd > 0 ? 4 : 2)}
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#64748B] dark:text-[#8B98A5]">
                  {(aiUsage?.estimatedCostUsd ?? 0) > 0 ? 'EST AI COST' : 'LOCAL AI COST'}
                </span>
              </div>
            </div>

            {/* Right Controls + Global Transfer Dock + Live Mission Clock */}
            <div className="flex items-center gap-2 shrink-0">
              <GlobalTransferDock />
              <div className="hidden 2xl:block text-right pr-2 border-r border-[#CBD5E1] dark:border-[#263038] tabular-nums">
                <span className="block font-display text-sm font-bold tracking-wider text-[#0F172A] dark:text-[#E6EDF3]">
                  {clockTime}
                </span>
                <span className="block text-[9px] tracking-widest uppercase text-[#0284C7] dark:text-[#3FB950]">
                  SYNC · LIVE
                </span>
              </div>

              {workspaces.length > 0 && (
                <label className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] text-[#0F172A] dark:text-[#E6EDF3]">
                  <HardDrive className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#3FB950] shrink-0" aria-hidden="true" />
                  <span className="sr-only">Active Workspace</span>
                  <select
                    aria-label="Active Workspace"
                    value={activeWorkspaceId}
                    onChange={(e) => handleQuickSwitchWorkspace(e.target.value)}
                    className="bg-transparent text-xs font-semibold focus:outline-none max-w-[150px] truncate"
                  >
                    {workspaces.map((ws) => (
                      <option key={ws.id} value={ws.id} className="bg-white dark:bg-[#101418]">
                        {ws.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                onClick={togglePrivateMode}
                aria-pressed={privateMode}
                aria-label={privateMode ? 'Disable Private Mode' : 'Enable Private Mode'}
                title={
                  privateMode
                    ? 'Private Mode ON — IPs, MACs, SSIDs, hostnames & paths are masked'
                    : 'Private Mode OFF — Click to mask sensitive IPs, MACs, SSIDs & paths'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold tui-pane border transition-colors whitespace-nowrap shrink-0 ${
                  privateMode
                    ? 'border-[#0284C7] bg-[#0284C7] text-white dark:border-[#FF8A00] dark:bg-[#FF8A00]/20 dark:text-[#FF8A00]'
                    : 'border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-transparent text-[#475569] dark:text-[#8B98A5] hover:border-[#0284C7] hover:bg-[#F0F9FF] hover:text-[#0369A1] dark:hover:border-[#FF8A00] dark:hover:text-[#F5E7D6]'
                }`}
              >
                {privateMode ? (
                  <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{privateMode ? 'Private ON' : 'Private'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="Open Command Palette"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-transparent text-[#475569] dark:text-[#8B98A5] hover:border-[#0284C7] hover:bg-[#F0F9FF] hover:text-[#0369A1] dark:hover:border-[#3FB950] dark:hover:text-[#E6EDF3] transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Palette</span>
                <span className="text-[10px] opacity-75 border border-[#CBD5E1] dark:border-[#263038] px-1">
                  Ctrl+K
                </span>
              </button>
              {confirmPanic ? (
                <button
                  type="button"
                  onClick={handleTriggerPanicLockdown}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold tui-pane border border-[#F85149] bg-[#B91C1C] text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Confirm Panic</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmPanic(true)}
                  title="Emergency Kill-Switch: Kills active shell jobs, switches to Safe Allowlist, and locks the Vault"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold tui-pane border border-[#FCA5A5] dark:border-[#F85149]/60 bg-[#FEF2F2] dark:bg-transparent text-[#DC2626] dark:text-[#F85149] hover:bg-[#FEE2E2] dark:hover:bg-[#F85149]/15 transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Panic</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleLockVault}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium tui-pane border border-[#CBD5E1] dark:border-[#263038] bg-[#F8FAFC] dark:bg-transparent text-[#0F172A] dark:text-[#E6EDF3] hover:border-[#DC2626] hover:text-[#DC2626] dark:hover:border-[#F85149] dark:hover:text-[#F85149] transition-colors whitespace-nowrap shrink-0"
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Lock Vault</span>
              </button>
            </div>
          </div>
        </header>

        {/* Active Viewport */}
        <main className="flex-1 p-4 sm:p-5 max-w-[1520px] w-full mx-auto feldman-grid-bg">
          {loadingWorkspace && apps.length === 0 ? (
            <div className="space-y-4">
              <div className="h-10 bg-[#E2E8F0] dark:bg-[#161D24] tui-pane animate-pulse" />
              <div className="h-96 bg-[#E2E8F0] dark:bg-[#161D24] tui-pane animate-pulse" />
            </div>
          ) : (
            <>
              {activeNav !== 'mesh-hud' && activeNav !== 'resources' && (
                <FeldmanSubdeckBanner
                  token={token}
                  sectionId={currentNav.id}
                  sectionIndex={currentNav.index}
                  sectionLabel={currentNav.label}
                  sectionBreadcrumb={currentNav.breadcrumb}
                  systemMetrics={systemMetrics}
                  executionMode={executionMode}
                  workspaces={workspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  agents={agents}
                  scripts={scripts}
                  jobs={jobs}
                  apps={apps}
                  auditEntries={auditEntries}
                  connections={connections}
                  aiUsage={aiUsage}
                  commandHistory={consoleHistory}
                  defaultReasoningPreset={settings.ai.reasoningPreset}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onAuditUpdated={refreshAudit}
                  onOpen3dHud={() => setActiveNav('mesh-hud')}
                />
              )}

              {activeNav === 'mesh-hud' && (
                <TacticalMeshHudView
                  token={token}
                  systemInfo={systemInfo}
                  systemMetrics={systemMetrics}
                  workspaces={workspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  apps={apps}
                  agents={agents}
                  scripts={scripts}
                  aiUsage={aiUsage}
                  auditEntries={auditEntries}
                  executionMode={executionMode}
                  connections={connections}
                  reasoningPreset={settings.ai.reasoningPreset}
                  onAuditUpdated={refreshAudit}
                  onNavigate={(section) => setActiveNav(section as NavSection)}
                  onLaunchAgentInWorkbench={handleLaunchAgent}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                />
              )}

              {activeNav === 'workbench' && (
                <WorkbenchView
                  token={token}
                  systemInfo={systemInfo}
                  systemMetrics={systemMetrics}
                  executionMode={executionMode}
                  apps={apps}
                  agents={agents}
                  scripts={scripts}
                  connections={connections}
                  settings={settings}
                  selectedAgentId={selectedAgentId}
                  selectedConnectionId={selectedConnectionId}
                  selectedModel={selectedModel}
                  activeCwd={activeCwd}
                  attachedFile={attachedFile}
                  pendingMacro={pendingMacro}
                  pendingCommandDraft={pendingCommandDraft}
                  pendingPromptText={pendingPromptText}
                  pendingWslTab={pendingWslTab}
                  history={consoleHistory}
                  messages={geminiMessages}
                  onHistoryChange={setConsoleHistory}
                  onMessagesChange={setGeminiMessages}
                  onSelectAgent={(agentId) => {
                    setSelectedAgentId(agentId);
                    const picked = agents.find((a) => a.id === agentId);
                    if (picked?.preferredConnectionId && picked?.preferredModel) {
                      const conn = connections.find(
                        (c) => c.id === picked.preferredConnectionId && c.enabled
                      );
                      if (conn) {
                        setSelectedConnectionId(conn.id);
                        setSelectedModel(picked.preferredModel);
                      }
                    }
                  }}
                  onSelectConnectionModel={(connId, model) => {
                    setSelectedConnectionId(connId);
                    setSelectedModel(model);
                  }}
                  onResetCwd={() => setActiveCwd('')}
                  onClearAttachedFile={() => setAttachedFile(null)}
                  onPendingMacroConsumed={() => setPendingMacro(null)}
                  onPendingCommandDraftConsumed={() => setPendingCommandDraft(null)}
                  onPendingPromptConsumed={() => setPendingPromptText(null)}
                  onPendingWslTabConsumed={() => setPendingWslTab(null)}
                  onModeChange={handleModeChange}
                  onSaveMacro={handleSaveMacroFromWorkbench}
                  onRefreshMetrics={refreshMetrics}
                  onAuditUpdated={refreshAudit}
                />
              )}

              {activeNav === 'workspace' && (
                <WorkspaceView
                  token={token}
                  activeCwd={activeCwd}
                  initialDir={workspaceTargetDir}
                  bookmarks={settings.bookmarks}
                  workspaces={workspaces}
                  activeWorkspaceId={activeWorkspaceId}
                  onWorkspaceChanged={handleWorkspaceChanged}
                  onUpdateBookmarks={handleUpdateBookmarks}
                  onSetWorkbenchCwd={(relDir) => {
                    setActiveCwd(relDir);
                    setActiveNav('workbench');
                  }}
                  onSendFileToGemini={(fileCtx) => {
                    setAttachedFile(fileCtx);
                    setActiveNav('workbench');
                  }}
                  onAuditUpdated={refreshAudit}
                />
              )}

              {activeNav === 'scripts' && (
                <ScriptsView
                  token={token}
                  scripts={scripts}
                  jobs={jobs}
                  agents={agents}
                  onScriptsUpdated={setScripts}
                  onJobsUpdated={setJobs}
                  onRunScriptInWorkbench={handleRunMacroFromLibrary}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'ai-studio' && (
                <LocalAiStudioView
                  token={token}
                  connections={connections}
                  onConnectionsUpdated={setConnections}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'agents' && (
                <AgentHubView
                  token={token}
                  agents={agents}
                  apps={apps}
                  connections={connections}
                  onAgentsUpdated={setAgents}
                  onLaunchAgentInWorkbench={handleLaunchAgent}
                  onLaunchPromptInWorkbench={(prompt, agentId) => {
                    if (agentId) setSelectedAgentId(agentId);
                    setPendingPromptText(prompt);
                    setActiveNav('workbench');
                  }}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'resources' && (
                <ResourcesView
                  token={token}
                  alerts={settings.alerts}
                  connections={connections}
                  reasoningPreset={settings.ai.reasoningPreset}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onAuditUpdated={refreshAudit}
                />
              )}

              {activeNav === 'ops' && (
                <SystemOpsView token={token} onRefreshAudit={refreshAudit} />
              )}

              {activeNav === 'virt' && (
                <VirtualizationView
                  token={token}
                  onOpenWslTabInWorkbench={(distro) => {
                    setPendingWslTab({ distro, nonce: Date.now() });
                    setActiveNav('workbench');
                  }}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'win-updates' && (
                <WindowsUpdatesTab token={token} onRefreshAudit={refreshAudit} />
              )}

              {activeNav === 'win-tweaker' && (
                <WindowsTweakerTab token={token} onRefreshAudit={refreshAudit} />
              )}

              {activeNav === 'win-registry' && (
                <RegistryMaintenanceTab token={token} onRefreshAudit={refreshAudit} />
              )}

              {activeNav === 'win-gaming' && (
                <GamingOptimizerTab token={token} onRefreshAudit={refreshAudit} />
              )}

              {activeNav === 'adb' && (
                <AndroidAdbView
                  token={token}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'network-radar' && (
                <NetworkRadarView
                  token={token}
                  onSendCommandToWorkbench={(command, label) => {
                    setPendingCommandDraft({ command, label });
                    setActiveNav('workbench');
                  }}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'security' && (
                <SecurityCenterView
                  token={token}
                  initialTab="zero-trust"
                  executionMode={executionMode}
                  apps={apps}
                  settings={settings}
                  auditEntries={auditEntries}
                  onPoliciesUpdated={(mode, updatedApps) => {
                    setExecutionMode(mode);
                    setApps(updatedApps);
                  }}
                  onSettingsUpdated={setSettings}
                  onRefreshAudit={refreshAudit}
                />
              )}

              {activeNav === 'audit' && (
                <AuditSetupView
                  token={token}
                  systemInfo={systemInfo}
                  executionMode={executionMode}
                  apps={apps}
                  connections={connections}
                  settings={settings}
                  aiUsage={aiUsage}
                  auditEntries={auditEntries}
                  onPoliciesUpdated={(mode, updatedApps) => {
                    setExecutionMode(mode);
                    setApps(updatedApps);
                  }}
                  onConnectionsUpdated={setConnections}
                  onSettingsUpdated={setSettings}
                  onBackupRestored={() => loadWorkspaceData(token)}
                  onRefreshAudit={refreshAudit}
                />
              )}
            </>
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        navItems={NAV_ITEMS.map(({ id, label, breadcrumb }) => ({ id, label, breadcrumb }))}
        scripts={scripts}
        agents={agents}
        connections={connections}
        bookmarks={settings.bookmarks}
        darkMode={darkMode}
        onNavigate={(navId) => setActiveNav(navId as NavSection)}
        onRunMacro={handleRunMacroFromLibrary}
        onLaunchAgent={handleLaunchAgent}
        onSelectModel={(connId, model) => {
          setSelectedConnectionId(connId);
          setSelectedModel(model);
          setActiveNav('workbench');
        }}
        onOpenBookmark={(relPath) => {
          setWorkspaceTargetDir(relPath);
          setActiveNav('workspace');
        }}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onLockVault={handleLockVault}
      />
    </div>
    </TransferProgressProvider>
    </TelemetryProvider>
  );
}

