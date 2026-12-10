import React, { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Check,
  Copy,
  Cpu,
  Download,
  HardDrive,
  History,
  Monitor,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Square,
  Terminal,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import type {
  HyperVHostStatus,
  HyperVSetupResult,
  LocalVmInfo,
  SandboxExecutionResult,
  VmOsPreset,
  VmOverview,
  VmProvisionResult,
  WslConfigSettings,
  WslInstallResult,
  WslOverview,
} from '../types/moneydeck';

interface VirtualizationViewProps {
  token: string;
  onOpenWslTabInWorkbench: (distro?: string) => void;
  onSendCommandToWorkbench?: (command: string, label?: string) => void;
  onRefreshAudit: () => void;
}

type VirtTab = 'wsl' | 'vms' | 'sandbox';

const WSL_INSTALL_PRESETS = [
  'Ubuntu-24.04',
  'Ubuntu-22.04',
  'Debian',
  'kali-linux',
  'OracleLinux_9_1',
  'openSUSE-Tumbleweed',
] as const;

interface VmQuickTemplate {
  id: string;
  label: string;
  name: string;
  osPreset: VmOsPreset;
  cpuCount: number;
  memoryMb: number;
  diskSizeGb: number;
}

const VM_QUICK_TEMPLATES: VmQuickTemplate[] = [
  {
    id: 'ubuntu-ai',
    label: 'Ubuntu 24.04 AI Lab (4 vCPU · 8 GB · 60 GB)',
    name: 'MD-Ubuntu-AI-Lab',
    osPreset: 'ubuntu-24.04',
    cpuCount: 4,
    memoryMb: 8192,
    diskSizeGb: 60,
  },
  {
    id: 'debian-min',
    label: 'Debian 12 Minimal (2 vCPU · 2 GB · 25 GB)',
    name: 'MD-Debian-12',
    osPreset: 'debian-12',
    cpuCount: 2,
    memoryMb: 2048,
    diskSizeGb: 25,
  },
  {
    id: 'win11-dev',
    label: 'Windows 11 Dev Box (4 vCPU · 8 GB · 80 GB)',
    name: 'MD-Win11-Dev',
    osPreset: 'windows-11',
    cpuCount: 4,
    memoryMb: 8192,
    diskSizeGb: 80,
  },
  {
    id: 'kali-sec',
    label: 'Kali Security Audit (4 vCPU · 4 GB · 50 GB)',
    name: 'MD-Kali-Audit',
    osPreset: 'kali-linux',
    cpuCount: 4,
    memoryMb: 4096,
    diskSizeGb: 50,
  },
];

export function VirtualizationView({
  token,
  onOpenWslTabInWorkbench,
  onSendCommandToWorkbench,
  onRefreshAudit,
}: VirtualizationViewProps) {
  const { mPath, mIp } = usePrivacy();
  const { pushToast } = useToast();
  const telemetry = useTelemetryStore();
  const [activeTab, setActiveTab] = useState<VirtTab>('wsl');

  // WSL2 state — pre-hydrated from background telemetry store
  const [wsl, setWsl] = useState<WslOverview | null>(() => telemetry.wslOverview);
  const [loadingWsl, setLoadingWsl] = useState(false);
  const [confirmWslAction, setConfirmWslAction] = useState<string | null>(null);
  const [wslConfig, setWslConfig] = useState<WslConfigSettings | null>(null);
  const [wslMem, setWslMem] = useState('8GB');
  const [wslProcs, setWslProcs] = useState(4);
  const [wslSwap, setWslSwap] = useState('2GB');
  const [wslLocalhostFwd, setWslLocalhostFwd] = useState(true);
  const [savingWslConfig, setSavingWslConfig] = useState(false);

  // WSL2 1-Click Automated Installer state
  const [wslInstallDistro, setWslInstallDistro] = useState('Ubuntu-24.04');
  const [wslWebDownload, setWslWebDownload] = useState(true);
  const [installingWsl, setInstallingWsl] = useState(false);
  const [wslInstallResult, setWslInstallResult] = useState<WslInstallResult | null>(null);
  const [copiedWslCmd, setCopiedWslCmd] = useState(false);

  // VMs state — pre-hydrated from background telemetry store
  const [vmOverview, setVmOverview] = useState<VmOverview | null>(() => telemetry.vmOverview);
  const [loadingVms, setLoadingVms] = useState(false);
  const [confirmVmAction, setConfirmVmAction] = useState<string | null>(null);
  const [snapNames, setSnapNames] = useState<Record<string, string>>({});

  // Hyper-V Service Auto-Installer & Host Configurator state
  const [hyperVStatus, setHyperVStatus] = useState<HyperVHostStatus | null>(
    () => telemetry.vmOverview?.hyperVStatus ?? null
  );
  const [hvEnableFeature, setHvEnableFeature] = useState(true);
  const [hvIncludeHomeDism, setHvIncludeHomeDism] = useState(false);
  const [hvEnsureVmms, setHvEnsureVmms] = useState(true);
  const [hvAddAdminGroup, setHvAddAdminGroup] = useState(true);
  const [hvConfigurePaths, setHvConfigurePaths] = useState(true);
  const [hvEnhancedSession, setHvEnhancedSession] = useState(true);
  const [hvCreateNatSwitch, setHvCreateNatSwitch] = useState(true);
  const [hvNatSwitchName, setHvNatSwitchName] = useState('MoneyDeck-NAT-Switch');
  const [hvNatSubnetCidr, setHvNatSubnetCidr] = useState('10.88.0.0/24');
  const [settingUpHyperV, setSettingUpHyperV] = useState(false);
  const [hyperVSetupResult, setHyperVSetupResult] = useState<HyperVSetupResult | null>(null);
  const [copiedHvScript, setCopiedHvScript] = useState(false);

  // Automated VM Provisioner state
  const [showVmProvisioner, setShowVmProvisioner] = useState(true);
  const [vmHypervisor, setVmHypervisor] = useState<'hyper-v' | 'virtualbox'>('hyper-v');
  const [vmName, setVmName] = useState('MD-Ubuntu-AI-Lab');
  const [vmOsPreset, setVmOsPreset] = useState<VmOsPreset>('ubuntu-24.04');
  const [vmCpuCount, setVmCpuCount] = useState(4);
  const [vmMemoryMb, setVmMemoryMb] = useState(8192);
  const [vmDiskSizeGb, setVmDiskSizeGb] = useState(60);
  const [vmSwitchName, setVmSwitchName] = useState('Default Switch');
  const [vmIsoPath, setVmIsoPath] = useState('');
  const [vmAutoStart, setVmAutoStart] = useState(true);
  const [provisioningVm, setProvisioningVm] = useState(false);
  const [vmProvisionResult, setVmProvisionResult] = useState<VmProvisionResult | null>(null);
  const [copiedVmScript, setCopiedVmScript] = useState(false);

  // Sandbox state
  const [sandboxRuntime, setSandboxRuntime] = useState<
    'windows-sandbox-wsb' | 'docker-pwsh' | 'docker-bash'
  >('windows-sandbox-wsb');
  const [sandboxScript, setSandboxScript] = useState(
    'Get-ChildItem C:\\Users\\WDAGUtilityAccount\\Desktop\\MD-Workspace | Select-Object Name, Length'
  );
  const [readOnlyMount, setReadOnlyMount] = useState(true);
  const [networking, setNetworking] = useState(false);
  const [vGpu, setVGpu] = useState(false);
  const [runningSandbox, setRunningSandbox] = useState(false);
  const [sandboxResult, setSandboxResult] = useState<SandboxExecutionResult | null>(null);
  const [copiedWsb, setCopiedWsb] = useState(false);

  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (telemetry.wslOverview) {
      setWsl(telemetry.wslOverview);
    }
  }, [telemetry.wslOverview]);

  useEffect(() => {
    if (telemetry.vmOverview) {
      setVmOverview(telemetry.vmOverview);
      if (telemetry.vmOverview.hyperVStatus) {
        setHyperVStatus(telemetry.vmOverview.hyperVStatus);
      }
    }
  }, [telemetry.vmOverview]);

  const loadWsl = useCallback(async () => {
    setLoadingWsl(true);
    try {
      const [data, cfg] = await Promise.all([
        api.getWslOverview(token),
        api.getWslConfig(token).catch(() => null),
      ]);
      setWsl(data);
      if (cfg) {
        setWslConfig(cfg);
        setWslMem(cfg.memory || '8GB');
        setWslProcs(cfg.processors || 4);
        setWslSwap(cfg.swap || '2GB');
        setWslLocalhostFwd(cfg.localhostForwarding ?? true);
      }
    } finally {
      setLoadingWsl(false);
    }
  }, [token]);

  const loadVms = useCallback(async () => {
    setLoadingVms(true);
    try {
      const data = await api.getVmOverview(token);
      setVmOverview(data);
      if (data.hyperVStatus) {
        setHyperVStatus(data.hyperVStatus);
      }
    } finally {
      setLoadingVms(false);
    }
  }, [token]);

  useEffect(() => {
    loadWsl();
    if (!telemetry.vmOverview) {
      loadVms();
    }
  }, [loadWsl, loadVms, telemetry.vmOverview]);

  async function handleSaveWslConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingWslConfig(true);
    setNotice(null);
    try {
      const res = await api.saveWslConfig(token, {
        memory: wslMem.trim() || '8GB',
        processors: Math.max(1, Math.min(32, Number(wslProcs) || 4)),
        swap: wslSwap.trim() || '2GB',
        localhostForwarding: wslLocalhostFwd,
      });
      setWslConfig(res.config);
      setNotice({ ok: res.ok, text: res.message });
      pushToast(res.message || 'Saved .wslconfig profile.', 'success');
      onRefreshAudit();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to save .wslconfig.';
      setNotice({ ok: false, text: msg });
      pushToast(msg, 'error');
    } finally {
      setSavingWslConfig(false);
    }
  }

  async function handleSetupHyperV(e: React.FormEvent) {
    e.preventDefault();
    if (settingUpHyperV) return;
    setSettingUpHyperV(true);
    setNotice(null);
    try {
      const res = await api.setupHyperV(token, {
        enableHyperVFeature: hvEnableFeature,
        includeWindowsHomeDism: hvIncludeHomeDism,
        ensureVmmsServiceRunning: hvEnsureVmms,
        addCurrentUserToHyperVAdmins: hvAddAdminGroup,
        configureWorkspaceStoragePaths: hvConfigurePaths,
        enableEnhancedSessionMode: hvEnhancedSession,
        createNatSwitch: hvCreateNatSwitch,
        natSwitchName: hvNatSwitchName.trim() || 'MoneyDeck-NAT-Switch',
        natSubnetCidr: hvNatSubnetCidr.trim() || '10.88.0.0/24',
      });
      setHyperVSetupResult(res);
      if (res.status) {
        setHyperVStatus(res.status);
      }
      setNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadVms();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Failed to configure Hyper-V.',
      });
    } finally {
      setSettingUpHyperV(false);
    }
  }

  async function handleWslControl(distro: string, action: 'start' | 'terminate' | 'shutdown-all') {
    setConfirmWslAction(null);
    setNotice(null);
    try {
      const res = await api.controlWsl(token, distro, action);
      setNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadWsl();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'WSL2 action failed.',
      });
    }
  }

  async function handleInstallWslDistro(e: React.FormEvent) {
    e.preventDefault();
    if (installingWsl) return;
    setInstallingWsl(true);
    setNotice(null);
    setWslInstallResult(null);
    try {
      const res = await api.installWslDistro(token, {
        distro: wslInstallDistro.trim(),
        webDownload: wslWebDownload,
      });
      setWslInstallResult(res);
      setNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadWsl();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Failed to install WSL2 distribution.',
      });
    } finally {
      setInstallingWsl(false);
    }
  }

  function applyVmTemplate(tpl: VmQuickTemplate) {
    setVmName(tpl.name);
    setVmOsPreset(tpl.osPreset);
    setVmCpuCount(tpl.cpuCount);
    setVmMemoryMb(tpl.memoryMb);
    setVmDiskSizeGb(tpl.diskSizeGb);
  }

  async function handleProvisionVm(e: React.FormEvent) {
    e.preventDefault();
    if (provisioningVm) return;
    setProvisioningVm(true);
    setNotice(null);
    setVmProvisionResult(null);
    try {
      const res = await api.provisionVm(token, {
        hypervisor: vmHypervisor,
        name: vmName.trim(),
        osPreset: vmOsPreset,
        cpuCount: Number(vmCpuCount),
        memoryMb: Number(vmMemoryMb),
        diskGb: Number(vmDiskSizeGb),
        switchName: vmSwitchName.trim() || 'Default Switch',
        isoPath: vmIsoPath.trim() || undefined,
        autoStart: vmAutoStart,
      });
      setVmProvisionResult(res);
      setNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadVms();
    } catch (err) {
      if (err instanceof ApiError && err.data && typeof err.data === 'object') {
        const script = (err.data as { powerShellScript?: string }).powerShellScript;
        if (script) {
          setVmProvisionResult({
            ok: false,
            executedOnHost: false,
            message: err.message,
            powerShellScript: script,
          });
        }
      }
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Failed to provision virtual machine.',
      });
    } finally {
      setProvisioningVm(false);
    }
  }

  function downloadPs1Script(scriptText: string, filename: string) {
    const blob = new Blob([scriptText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleVmControl(
    vm: LocalVmInfo,
    action: 'start' | 'stop' | 'pause' | 'save' | 'reset'
  ) {
    setConfirmVmAction(null);
    setNotice(null);
    try {
      const res = await api.controlVm(token, {
        hypervisor: vm.hypervisor,
        name: vm.name,
        action,
      });
      setNotice({ ok: res.ok, text: res.message });
      onRefreshAudit();
      await loadVms();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'VM action failed.',
      });
    }
  }

  async function handleVmSnapshot(
    vm: LocalVmInfo,
    action: 'create' | 'restore',
    snapshotName: string
  ) {
    const cleanSnap = snapshotName.trim();
    if (!cleanSnap) return;
    setConfirmVmAction(null);
    setNotice(null);
    try {
      const res = await api.manageVmSnapshot(token, {
        hypervisor: vm.hypervisor,
        vmName: vm.name,
        action,
        snapshotName: cleanSnap,
      });
      setNotice({ ok: res.ok, text: res.message });
      if (action === 'create') {
        setSnapNames((prev) => ({ ...prev, [vm.id]: '' }));
      }
      onRefreshAudit();
      await loadVms();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Snapshot operation failed.',
      });
    }
  }

  async function handleRunSandbox(e: React.FormEvent) {
    e.preventDefault();
    if (runningSandbox) return;
    setRunningSandbox(true);
    setSandboxResult(null);
    setNotice(null);
    try {
      const res = await api.runSandbox(token, {
        runtime: sandboxRuntime,
        script: sandboxScript,
        readOnlyMount,
        networking,
        vGpu,
      });
      setSandboxResult(res);
      onRefreshAudit();
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof ApiError ? err.message : 'Sandbox run failed.',
      });
    } finally {
      setRunningSandbox(false);
    }
  }

  function downloadWsb(xml: string) {
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'moneydeck-sandbox.wsb';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Sub-Tab Switcher */}
      <div
        role="tablist"
        aria-label="Virtualization, WSL2 and Sandbox sections"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'wsl', label: `WSL2 Distros (${wsl?.distros.length ?? 0})`, icon: Terminal },
              {
                id: 'vms',
                label: `Hyper-V & VirtualBox (${vmOverview?.vms.length ?? 0})`,
                icon: Monitor,
              },
              { id: 'sandbox', label: 'Isolated Sandbox Runner', icon: Shield },
            ] as Array<{ id: VirtTab; label: string; icon: React.ComponentType<{ className?: string }> }>
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs tui-pane border transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'border-[#111820] bg-[#111820] text-white dark:border-[#3FB950] dark:bg-[#161D24] dark:text-[#3FB950] font-semibold'
                    : 'border-transparent text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            loadWsl();
            loadVms();
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115]"
        >
          <RefreshCw
            className={`w-3 h-3 ${loadingWsl || loadingVms ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh Host</span>
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className={`px-3.5 py-2.5 text-xs tui-pane border ${
            notice.ok
              ? 'bg-[#ECFDF5] dark:bg-[#0F2417] border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950]'
              : 'bg-[#FEF2F2] dark:bg-[#2A1215] border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* TAB 1: WSL2 DISTRO MANAGER + 1-CLICK AUTOMATED INSTALLER */}
      {activeTab === 'wsl' && (
        <div className="space-y-4">
          {/* 1-Click Automated WSL2 Distribution Installer */}
          <form
            onSubmit={handleInstallWslDistro}
            className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  1-Click Automated WSL2 Distribution Installer
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Automatically download and register a fresh Linux distribution on your Windows PC via wsl.exe --install.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {WSL_INSTALL_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setWslInstallDistro(preset)}
                    className={`px-2 py-0.5 text-[10px] tui-pane border transition-colors ${
                      wslInstallDistro === preset
                        ? 'border-[#3FB950] bg-[#161D24] text-[#3FB950] font-semibold'
                        : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#58A6FF]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[200px] space-y-1">
                  <label htmlFor="wsl-install-distro" className="block text-[11px] font-semibold">
                    Distribution Name
                  </label>
                  <input
                    id="wsl-install-distro"
                    type="text"
                    value={wslInstallDistro}
                    onChange={(e) => setWslInstallDistro(e.target.value)}
                    placeholder="Ubuntu-24.04"
                    className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                  />
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs pb-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wslWebDownload}
                    onChange={(e) => setWslWebDownload(e.target.checked)}
                    className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <span>Direct Web Download (--web-download, bypasses Microsoft Store)</span>
                </label>

                <button
                  type="submit"
                  disabled={installingWsl || !wslInstallDistro.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{installingWsl ? 'Installing Distro...' : 'Auto-Install WSL2 Distro'}</span>
                </button>
              </div>

              {wslInstallResult && (
                <div className="p-3 tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[#3FB950] font-semibold">
                      Installer Command: {wslInstallResult.command}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(wslInstallResult.command).catch(() => {});
                          setCopiedWslCmd(true);
                          setTimeout(() => setCopiedWslCmd(false), 1600);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] tui-pane border border-[#263038] bg-[#101418] text-[#E6EDF3]"
                      >
                        {copiedWslCmd ? (
                          <Check className="w-3 h-3 text-[#3FB950]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedWslCmd ? 'Copied' : 'Copy Command'}</span>
                      </button>
                      {onSendCommandToWorkbench && (
                        <button
                          type="button"
                          onClick={() =>
                            onSendCommandToWorkbench(
                              wslInstallResult.command,
                              `Install WSL2 (${wslInstallDistro})`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] tui-pane border border-[#58A6FF] text-[#58A6FF]"
                        >
                          <Terminal className="w-3 h-3" />
                          <span>Load in Workbench</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </form>

          {/* Existing WSL2 Registered Distributions Table */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Installed WSL2 Linux Distributions
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Start/terminate distros, release WSL2 VM memory with Shutdown All, or open a live WSL Bash tab in Workbench.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenWslTabInWorkbench()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                >
                  <Terminal className="w-3 h-3" aria-hidden="true" />
                  <span>Open WSL Bash Tab</span>
                </button>
                {confirmWslAction === 'shutdown-all' ? (
                  <button
                    type="button"
                    onClick={() => handleWslControl('', 'shutdown-all')}
                    className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                  >
                    Confirm Shutdown All
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmWslAction('shutdown-all')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#D29922] text-[#B45309] dark:text-[#D29922]"
                  >
                    <Power className="w-3 h-3" aria-hidden="true" />
                    <span>Shutdown All WSL</span>
                  </button>
                )}
              </div>
            </div>

            <div className="p-4 space-y-3">
              {wsl?.note && (
                <div className="px-3.5 py-2.5 text-xs tui-pane border border-[#FF8A00]/50 bg-[#FFFBEB] dark:bg-[#140F0A] text-[#B45309] dark:text-[#FF8A00]">
                  {wsl.note}
                </div>
              )}

              <div className="overflow-x-auto border border-[#CBD2D9] dark:border-[#263038] tui-pane">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                      <th className="py-2 px-4">Distribution</th>
                      <th className="py-2 px-3">State</th>
                      <th className="py-2 px-3">WSL Version</th>
                      <th className="py-2 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                    {!wsl || wsl.distros.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 px-4 text-center text-[#64748B] dark:text-[#8B98A5]">
                          No WSL2 distros reported on this host yet. Use the 1-Click Installer above or run on your Windows PC to manage Ubuntu / Debian / Kali distros.
                        </td>
                      </tr>
                    ) : (
                      wsl.distros.map((d) => (
                        <tr key={d.name}>
                          <td className="py-2.5 px-4 font-semibold text-[#111820] dark:text-[#E6EDF3]">
                            {d.name}{' '}
                            {d.isDefault && (
                              <span className="text-[10px] text-[#3FB950] ml-1">[default]</span>
                            )}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-semibold ${
                              d.state === 'Running'
                                ? 'text-[#1E6F3C] dark:text-[#3FB950]'
                                : 'text-[#64748B] dark:text-[#8B98A5]'
                            }`}
                          >
                            {d.state}
                          </td>
                          <td className="py-2.5 px-3 tabular-nums">WSL {d.version}</td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenWslTabInWorkbench(d.name)}
                                className="px-2 py-1 text-[11px] tui-pane border border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF]"
                              >
                                Open Shell
                              </button>
                              <button
                                type="button"
                                onClick={() => handleWslControl(d.name, 'start')}
                                className="px-2 py-1 text-[11px] tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]"
                              >
                                Start
                              </button>
                              {confirmWslAction === `term:${d.name}` ? (
                                <button
                                  type="button"
                                  onClick={() => handleWslControl(d.name, 'terminate')}
                                  className="px-2 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                                >
                                  Confirm Terminate
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmWslAction(`term:${d.name}`)}
                                  className="px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#64748B] hover:text-[#F85149]"
                                >
                                  Terminate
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
            </div>
          </section>

          {/* WSL2 .wslconfig Resource Tuner */}
          <form
            onSubmit={handleSaveWslConfig}
            className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#58A6FF]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                    WSL2 Resource Tuner (.wslconfig)
                  </h2>
                  <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                    Cap WSL2 VM RAM, CPU cores, and swap at {mPath(wslConfig?.configPath || '%USERPROFILE%\\.wslconfig')}. Run Shutdown All WSL after saving to apply.
                  </p>
                </div>
              </div>
              <span className="text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                {wslConfig?.rawContent ? 'Config Found' : 'Will Create on Save'}
              </span>
            </div>

            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="space-y-1">
                <label htmlFor="wsl-cfg-mem" className="block text-[11px] font-semibold">
                  Memory Cap (e.g. 4GB, 8GB, 16GB)
                </label>
                <input
                  id="wsl-cfg-mem"
                  type="text"
                  value={wslMem}
                  onChange={(e) => setWslMem(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="wsl-cfg-procs" className="block text-[11px] font-semibold">
                  vCPU Processors (1–32)
                </label>
                <input
                  id="wsl-cfg-procs"
                  type="number"
                  min={1}
                  max={32}
                  value={wslProcs}
                  onChange={(e) => setWslProcs(Number(e.target.value))}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="wsl-cfg-swap" className="block text-[11px] font-semibold">
                  Swap Size (e.g. 0, 2GB, 4GB)
                </label>
                <input
                  id="wsl-cfg-swap"
                  type="text"
                  value={wslSwap}
                  onChange={(e) => setWslSwap(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wslLocalhostFwd}
                    onChange={(e) => setWslLocalhostFwd(e.target.checked)}
                    className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <span>localhostForwarding</span>
                </label>
                <button
                  type="submit"
                  disabled={savingWslConfig}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{savingWslConfig ? 'Saving...' : 'Save .wslconfig'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: HYPER-V & VIRTUALBOX VMs + 1-CLICK AUTOMATED VM PROVISIONER */}
      {activeTab === 'vms' && (
        <div className="space-y-4">
          {/* Hyper-V Service Auto-Installer, Readiness Diagnostics & Host Configurator */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  1-Click Hyper-V Service Auto-Installer &amp; Host Configurator (vmms)
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Detects if the Hyper-V service (vmms) is missing or stopped, automatically installs Microsoft-Hyper-V-All (including Windows Home DISM fallback), grants Hyper-V Administrators access, and provisions an isolated NAT switch.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`px-2 py-0.5 tui-pane border font-semibold ${
                    hyperVStatus?.vmmsServiceState === 'Running'
                      ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] bg-[#ECFDF5] dark:bg-[#0F2417]'
                      : 'border-[#D29922] text-[#B45309] dark:text-[#D29922] bg-[#FFFBEB] dark:bg-[#221A0B]'
                  }`}
                >
                  vmms: {hyperVStatus?.vmmsServiceState ?? 'NotInstalled'}
                </span>
                <span
                  className={`px-2 py-0.5 tui-pane border font-semibold ${
                    hyperVStatus?.featureState === 'Enabled'
                      ? 'border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]'
                      : 'border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]'
                  }`}
                >
                  Feature: {hyperVStatus?.featureState ?? 'Disabled'}
                </span>
                <span className="px-2 py-0.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]">
                  VT-x/AMD-V: {hyperVStatus?.cpuVirtualizationEnabled !== false ? 'Ready' : 'Disabled in BIOS'}
                </span>
              </div>
            </div>

            <form onSubmit={handleSetupHyperV} className="p-4 space-y-3.5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                <label className="flex items-start gap-2 p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hvEnableFeature}
                    onChange={(e) => setHvEnableFeature(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Auto-Install Microsoft-Hyper-V-All if missing
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Checks if vmms service exists; enables Hyper-V hypervisor, tools &amp; PowerShell module if not installed.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hvEnsureVmms}
                    onChange={(e) => setHvEnsureVmms(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Set vmms &amp; vmcompute Services to Automatic &amp; Running
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Configures StartupType Automatic and starts Hyper-V Virtual Machine Management immediately.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hvAddAdminGroup}
                    onChange={(e) => setHvAddAdminGroup(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Grant Current User &quot;Hyper-V Administrators&quot; Role
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Adds $env:USERDOMAIN\$env:USERNAME to Hyper-V Administrators so MoneyDeck can manage VMs.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hvConfigurePaths}
                    onChange={(e) => setHvConfigurePaths(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Configure Default VM &amp; VHDX Storage in Workspace + Enhanced Session
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Sets Set-VMHost paths to WORKSPACE_ROOT\VMs and enables clipboard/drive sharing.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2 p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hvIncludeHomeDism}
                    onChange={(e) => setHvIncludeHomeDism(e.target.checked)}
                    className="mt-0.5 accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <div>
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Windows 10/11 Home Edition DISM MUM Package Injector
                    </span>
                    <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                      Automatically registers %SystemRoot%\servicing\Packages\*Hyper-V*.mum if running on Windows Home.
                    </p>
                  </div>
                </label>

                <div className="p-2 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hvCreateNatSwitch}
                      onChange={(e) => setHvCreateNatSwitch(e.target.checked)}
                      className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                    />
                    <span className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                      Auto-Create Internal NAT Virtual Switch (New-VMSwitch + New-NetNat)
                    </span>
                  </label>
                  {hvCreateNatSwitch && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <label htmlFor="hv-nat-name" className="block text-[10px] text-[#64748B]">
                          Switch Name
                        </label>
                        <input
                          id="hv-nat-name"
                          type="text"
                          value={hvNatSwitchName}
                          onChange={(e) => setHvNatSwitchName(e.target.value)}
                          className="w-full px-2 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B]"
                        />
                      </div>
                      <div>
                        <label htmlFor="hv-nat-cidr" className="block text-[10px] text-[#64748B]">
                          NAT Subnet CIDR
                        </label>
                        <input
                          id="hv-nat-cidr"
                          type="text"
                          value={hvNatSubnetCidr}
                          onChange={(e) => setHvNatSubnetCidr(e.target.value)}
                          className="w-full px-2 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5]">
                  Target VHDX Storage: <code>{mPath(hyperVStatus?.defaultVhdPath || 'X:\\MD-Workspace\\VMs\\VHDs')}</code>
                </span>
                <button
                  type="submit"
                  disabled={settingUpHyperV}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {settingUpHyperV
                      ? 'Checking & Configuring Hyper-V...'
                      : 'Auto-Install & Configure Hyper-V Service'}
                  </span>
                </button>
              </div>

              {hyperVSetupResult && (
                <div className="p-3.5 tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-xs space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold text-[#3FB950]">
                        Generated Hyper-V Auto-Installer &amp; Host Configuration Script
                      </span>
                      <p className="text-[11px] text-[#8B98A5]">
                        {hyperVSetupResult.message}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard
                            ?.writeText(hyperVSetupResult.powerShellScript)
                            .catch(() => {});
                          setCopiedHvScript(true);
                          setTimeout(() => setCopiedHvScript(false), 1600);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#263038] bg-[#101418] text-[#E6EDF3]"
                      >
                        {copiedHvScript ? (
                          <Check className="w-3 h-3 text-[#3FB950]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedHvScript ? 'Copied' : 'Copy Script'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadPs1Script(
                            hyperVSetupResult.powerShellScript,
                            'install-configure-hyperv.ps1'
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#3FB950] text-[#3FB950]"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download install-configure-hyperv.ps1</span>
                      </button>
                      {onSendCommandToWorkbench && (
                        <button
                          type="button"
                          onClick={() =>
                            onSendCommandToWorkbench(
                              hyperVSetupResult.powerShellScript,
                              'Auto-Install & Configure Hyper-V'
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#58A6FF] text-[#58A6FF]"
                        >
                          <Terminal className="w-3 h-3" />
                          <span>Load in Workbench</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <pre className="whitespace-pre-wrap text-[11px] text-[#58A6FF] border-t border-[#263038] pt-2.5 max-h-60 overflow-auto console-scroll">
                    {hyperVSetupResult.powerShellScript}
                  </pre>
                </div>
              )}
            </form>
          </section>

          {/* Automated VM Provisioner (Hyper-V Gen 2 & VirtualBox) */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Automated Virtual Machine Provisioner (1-Click Hyper-V &amp; VirtualBox)
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Automatically creates dynamic VHDX/VDI storage in WORKSPACE_ROOT\VMs, configures vCPU, RAM, Secure Boot/NAT, mounts your ISO, and takes a Clean-Provisioned checkpoint.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowVmProvisioner((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0D1115]"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>{showVmProvisioner ? 'Hide Builder' : 'Open Auto-Provisioner'}</span>
              </button>
            </div>

            {showVmProvisioner && (
              <form onSubmit={handleProvisionVm} className="p-4 space-y-3.5">
                {/* Quick Presets Bar */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5]">
                    Quick Hardware &amp; OS Templates:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {VM_QUICK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => applyVmTemplate(tpl)}
                        className={`px-2.5 py-1 text-[11px] tui-pane border transition-colors ${
                          vmName === tpl.name && vmOsPreset === tpl.osPreset
                            ? 'border-[#3FB950] bg-[#161D24] text-[#3FB950] font-semibold'
                            : 'border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#58A6FF]'
                        }`}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Primary Configuration Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="vm-hypervisor" className="block text-[11px] font-semibold">
                      Target Hypervisor
                    </label>
                    <select
                      id="vm-hypervisor"
                      value={vmHypervisor}
                      onChange={(e) =>
                        setVmHypervisor(e.target.value as 'hyper-v' | 'virtualbox')
                      }
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    >
                      <option value="hyper-v">Hyper-V (Gen 2 + Dynamic VHDX)</option>
                      <option value="virtualbox">VirtualBox (VBoxManage + SATA VDI)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="vm-name" className="block text-[11px] font-semibold">
                      Virtual Machine Name
                    </label>
                    <input
                      id="vm-name"
                      type="text"
                      value={vmName}
                      onChange={(e) => setVmName(e.target.value)}
                      placeholder="MD-Ubuntu-AI-Lab"
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="vm-os-preset" className="block text-[11px] font-semibold">
                      Guest OS Profile
                    </label>
                    <select
                      id="vm-os-preset"
                      value={vmOsPreset}
                      onChange={(e) => setVmOsPreset(e.target.value as VmOsPreset)}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    >
                      <option value="ubuntu-24.04">Ubuntu 24.04 LTS Server / Desktop</option>
                      <option value="debian-12">Debian 12 Bookworm (64-bit)</option>
                      <option value="windows-11">Windows 11 Pro / Enterprise (Secure Boot)</option>
                      <option value="kali-linux">Kali Linux Security Audit (64-bit)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="vm-switch" className="block text-[11px] font-semibold">
                      Virtual Switch / Network
                    </label>
                    <select
                      id="vm-switch"
                      value={vmSwitchName}
                      onChange={(e) => setVmSwitchName(e.target.value)}
                      disabled={vmHypervisor === 'virtualbox'}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs disabled:opacity-50"
                    >
                      {Array.from(
                        new Set(
                          [
                            ...(hyperVStatus?.virtualSwitches ?? []).map((s) => s.name),
                            'Default Switch',
                            'MoneyDeck-NAT-Switch',
                            vmSwitchName,
                          ].filter(Boolean)
                        )
                      ).map((sw) => (
                        <option key={sw} value={sw}>
                          {sw}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Hardware Allocation & ISO */}
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="vm-cpu" className="block text-[11px] font-semibold">
                      <Cpu className="w-3 h-3 inline mr-1" />
                      vCPU Cores (1-16)
                    </label>
                    <input
                      id="vm-cpu"
                      type="number"
                      min={1}
                      max={16}
                      value={vmCpuCount}
                      onChange={(e) => setVmCpuCount(Number(e.target.value))}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="vm-ram" className="block text-[11px] font-semibold">
                      Memory (MB)
                    </label>
                    <input
                      id="vm-ram"
                      type="number"
                      min={512}
                      max={65536}
                      step={512}
                      value={vmMemoryMb}
                      onChange={(e) => setVmMemoryMb(Number(e.target.value))}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="vm-disk" className="block text-[11px] font-semibold">
                      <HardDrive className="w-3 h-3 inline mr-1" />
                      Dynamic Disk (GB)
                    </label>
                    <input
                      id="vm-disk"
                      type="number"
                      min={10}
                      max={500}
                      value={vmDiskSizeGb}
                      onChange={(e) => setVmDiskSizeGb(Number(e.target.value))}
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-3 space-y-1">
                    <label htmlFor="vm-iso" className="block text-[11px] font-semibold">
                      Bootable Installer ISO Path (optional local .iso file)
                    </label>
                    <input
                      id="vm-iso"
                      type="text"
                      value={vmIsoPath}
                      onChange={(e) => setVmIsoPath(e.target.value)}
                      placeholder="X:\ISOs\ubuntu-24.04-live-server-amd64.iso"
                      className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vmAutoStart}
                      onChange={(e) => setVmAutoStart(e.target.checked)}
                      className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                    />
                    <span>
                      Auto-Start VM immediately after provisioning &amp; taking Clean-Provisioned checkpoint
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={provisioningVm || !vmName.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {provisioningVm
                        ? 'Provisioning VM...'
                        : `Auto-Provision ${vmHypervisor === 'hyper-v' ? 'Hyper-V' : 'VirtualBox'} VM`}
                    </span>
                  </button>
                </div>

                {vmProvisionResult && (
                  <div className="p-3.5 tui-pane border border-[#263038] bg-[#07090B] text-[#C9D1D9] text-xs space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-bold text-[#3FB950]">
                          Generated Automated Provisioning Script ({vmHypervisor})
                        </span>
                        <p className="text-[11px] text-[#8B98A5]">
                          {vmProvisionResult.executedOnHost
                            ? 'Executed directly on your Windows host.'
                            : 'Ready to run in an elevated PowerShell 7 prompt or load directly into Workbench.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard
                              ?.writeText(vmProvisionResult.powerShellScript)
                              .catch(() => {});
                            setCopiedVmScript(true);
                            setTimeout(() => setCopiedVmScript(false), 1600);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#263038] bg-[#101418] text-[#E6EDF3]"
                        >
                          {copiedVmScript ? (
                            <Check className="w-3 h-3 text-[#3FB950]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedVmScript ? 'Copied' : 'Copy Script'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadPs1Script(
                              vmProvisionResult.powerShellScript,
                              `provision-${vmName.trim() || 'vm'}.ps1`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#3FB950] text-[#3FB950]"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download .ps1</span>
                        </button>
                        {onSendCommandToWorkbench && (
                          <button
                            type="button"
                            onClick={() =>
                              onSendCommandToWorkbench(
                                vmProvisionResult.powerShellScript,
                                `Provision VM ${vmName}`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#58A6FF] text-[#58A6FF]"
                          >
                            <Terminal className="w-3 h-3" />
                            <span>Load in Workbench</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <pre className="whitespace-pre-wrap text-[11px] text-[#58A6FF] border-t border-[#263038] pt-2.5 max-h-56 overflow-auto console-scroll">
                      {vmProvisionResult.powerShellScript}
                    </pre>
                  </div>
                )}
              </form>
            )}
          </section>

          {/* Existing Detected Local VMs & Checkpoints */}
          <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Detected Local Virtual Machines (Hyper-V &amp; VirtualBox)
                </h2>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Detected hypervisors:{' '}
                  {vmOverview?.detectedHypervisors.length
                    ? vmOverview.detectedHypervisors.join(', ')
                    : 'none on preview host'}
                </p>
              </div>
            </div>

            <div className="p-4 space-y-3">
              {vmOverview?.note && (
                <div className="px-3.5 py-2.5 text-xs tui-pane border border-[#FF8A00]/50 bg-[#FFFBEB] dark:bg-[#140F0A] text-[#B45309] dark:text-[#FF8A00]">
                  {vmOverview.note}
                </div>
              )}

              {!vmOverview || vmOverview.vms.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B98A5] border border-dashed border-[#CBD2D9] dark:border-[#263038] tui-pane space-y-1.5">
                  <p className="font-semibold text-[#111820] dark:text-[#E6EDF3]">
                    No local VMs detected on this host yet
                  </p>
                  <p>
                    Use the Automated VM Provisioner above to create a new Hyper-V or VirtualBox VM in one click, or run MoneyDeck on your Windows PC to control existing VMs and snapshots.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {vmOverview.vms.map((vm) => (
                    <article
                      key={`${vm.hypervisor}-${vm.id}`}
                      className="p-3.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#FAFBF9] dark:bg-[#0D1115] space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                              {vm.name}
                            </h3>
                            <span className="text-[10px] uppercase px-1.5 py-0.5 tui-pane border border-[#58A6FF]/50 text-[#58A6FF]">
                              {vm.hypervisor}
                            </span>
                            <span
                              className={`text-[10px] font-semibold ${
                                vm.state === 'Running' ? 'text-[#3FB950]' : 'text-[#8B98A5]'
                              }`}
                            >
                              {vm.state}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#64748B] dark:text-[#8B98A5] mt-1 tabular-nums">
                            {vm.cpuCount} vCPU · {vm.memoryMb} MB RAM
                            {vm.ipAddresses.length > 0
                              ? ` · IP: ${vm.ipAddresses.map((ip) => mIp(ip)).join(', ')}`
                              : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleVmControl(vm, 'start')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950]"
                          >
                            <Play className="w-3 h-3" />
                            <span>Start</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleVmControl(vm, 'pause')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
                          >
                            <Pause className="w-3 h-3" />
                            <span>Pause</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleVmControl(vm, 'save')}
                            className="px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
                          >
                            Save
                          </button>
                          {confirmVmAction === `stop:${vm.id}` ? (
                            <button
                              type="button"
                              onClick={() => handleVmControl(vm, 'stop')}
                              className="px-2 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                            >
                              Confirm Stop
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmVmAction(`stop:${vm.id}`)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#D29922] text-[#B45309] dark:text-[#D29922]"
                            >
                              <Square className="w-3 h-3" />
                              <span>Stop</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Checkpoints / Snapshots Bar */}
                      <div className="pt-2 border-t border-[#CBD2D9] dark:border-[#263038] space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <History className="w-3.5 h-3.5 text-[#58A6FF]" aria-hidden="true" />
                          <span className="text-[11px] font-semibold">
                            Checkpoints / Snapshots ({vm.snapshots.length})
                          </span>
                          <input
                            type="text"
                            value={snapNames[vm.id] ?? ''}
                            onChange={(e) =>
                              setSnapNames((prev) => ({ ...prev, [vm.id]: e.target.value }))
                            }
                            placeholder="pre-agent-test"
                            className="tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] px-2 py-1 text-[11px] w-44"
                          />
                          <button
                            type="button"
                            disabled={!(snapNames[vm.id] ?? '').trim()}
                            onClick={() => handleVmSnapshot(vm, 'create', snapNames[vm.id] ?? '')}
                            className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] disabled:opacity-45"
                          >
                            Create Checkpoint
                          </button>
                        </div>

                        {vm.snapshots.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {vm.snapshots.map((snap) => (
                              <div
                                key={snap.id}
                                className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                              >
                                <span>{snap.name}</span>
                                {confirmVmAction === `restore:${vm.id}:${snap.name}` ? (
                                  <button
                                    type="button"
                                    onClick={() => handleVmSnapshot(vm, 'restore', snap.name)}
                                    className="text-[10px] font-bold text-[#F85149] underline"
                                  >
                                    Confirm Rollback
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmVmAction(`restore:${vm.id}:${snap.name}`)
                                    }
                                    className="inline-flex items-center gap-0.5 text-[10px] text-[#58A6FF] hover:underline"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                    <span>Restore</span>
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: ISOLATED SANDBOX RUNNER */}
      {activeTab === 'sandbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={handleRunSandbox}
            className="lg:col-span-6 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24]">
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Isolated AI Script Sandbox Runner
              </h2>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Test untrusted AI-generated scripts safely inside a disposable Windows Sandbox (.wsb) or ephemeral Docker --rm container before touching your host PC.
              </p>
            </div>

            <div className="p-4 space-y-3">
              {/* Quick Sandbox Presets */}
              <div className="space-y-1">
                <span className="block text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5]">
                  Quick Disposable Presets:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSandboxRuntime('windows-sandbox-wsb');
                      setReadOnlyMount(true);
                      setNetworking(true);
                      setVGpu(true);
                      setSandboxScript('Start-Process msedge.exe "https://example.com"');
                    }}
                    className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#58A6FF]"
                  >
                    Untrusted Browser
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSandboxRuntime('docker-pwsh');
                      setReadOnlyMount(true);
                      setNetworking(false);
                      setVGpu(false);
                      setSandboxScript('Get-ChildItem /workspace | Measure-Object; Write-Output "Clean build sandbox ready."');
                    }}
                    className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#58A6FF]"
                  >
                    Clean Build Test
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSandboxRuntime('windows-sandbox-wsb');
                      setReadOnlyMount(true);
                      setNetworking(false);
                      setVGpu(false);
                      setSandboxScript('Get-ChildItem C:\\Users\\WDAGUtilityAccount\\Desktop\\MD-Workspace | Select-Object Name, Length');
                    }}
                    className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0D1115] hover:border-[#58A6FF]"
                  >
                    PowerShell Scratch
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="sandbox-runtime" className="block text-[11px] font-semibold">
                  Isolation Engine
                </label>
                <select
                  id="sandbox-runtime"
                  value={sandboxRuntime}
                  onChange={(e) =>
                    setSandboxRuntime(
                      e.target.value as 'windows-sandbox-wsb' | 'docker-pwsh' | 'docker-bash'
                    )
                  }
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  <option value="windows-sandbox-wsb">
                    Windows Sandbox (.wsb Disposable Hyper-V Desktop Profile)
                  </option>
                  <option value="docker-pwsh">
                    Docker Ephemeral PowerShell (--rm, 512MB RAM, 1 CPU)
                  </option>
                  <option value="docker-bash">
                    Docker Ephemeral Alpine Shell (--rm, 512MB RAM, 1 CPU)
                  </option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={readOnlyMount}
                    onChange={(e) => setReadOnlyMount(e.target.checked)}
                    className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <span>Read-Only Workspace Mount</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={networking}
                    onChange={(e) => setNetworking(e.target.checked)}
                    className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                  />
                  <span>Allow Networking</span>
                </label>
                {sandboxRuntime === 'windows-sandbox-wsb' && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vGpu}
                      onChange={(e) => setVGpu(e.target.checked)}
                      className="accent-[#1E6F3C] dark:accent-[#3FB950]"
                    />
                    <span>Enable vGPU</span>
                  </label>
                )}
              </div>

              <div className="space-y-1">
                <label htmlFor="sandbox-script" className="block text-[11px] font-semibold">
                  Startup / Test Command inside Sandbox
                </label>
                <textarea
                  id="sandbox-script"
                  rows={5}
                  value={sandboxScript}
                  onChange={(e) => setSandboxScript(e.target.value)}
                  className="w-full tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#07090B] px-3 py-2 text-xs text-[#1E6F3C] dark:text-[#3FB950]"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={runningSandbox}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                >
                  <Box className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {runningSandbox
                      ? 'Executing...'
                      : sandboxRuntime === 'windows-sandbox-wsb'
                        ? 'Generate Windows Sandbox (.wsb)'
                        : 'Run in Ephemeral Container'}
                  </span>
                </button>
              </div>
            </div>
          </form>

          <section className="lg:col-span-6 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Sandbox Output / .wsb Profile
              </h3>
              {sandboxResult?.wsbXml && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(sandboxResult.wsbXml!).catch(() => {});
                      setCopiedWsb(true);
                      setTimeout(() => setCopiedWsb(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                  >
                    {copiedWsb ? <Check className="w-3 h-3 text-[#3FB950]" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedWsb ? 'Copied' : 'Copy XML'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadWsb(sandboxResult.wsbXml!)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download .wsb</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex-1 bg-[#07090B] text-[#C9D1D9] text-[11px] p-4 min-h-[260px] overflow-auto console-scroll space-y-2.5">
              {!sandboxResult ? (
                <p className="text-[#8B98A5]">
                  Select Windows Sandbox (.wsb) or an ephemeral Docker container on the left and run to inspect isolated output or export a hardened .wsb profile.
                </p>
              ) : (
                <>
                  <p className={sandboxResult.ok ? 'text-[#3FB950] font-semibold' : 'text-[#D29922] font-semibold'}>
                    engine: {sandboxResult.engine} · exit {sandboxResult.exitCode} · {sandboxResult.durationMs} ms
                  </p>
                  {sandboxResult.stdout && (
                    <pre className="whitespace-pre-wrap text-[#C9D1D9]">{sandboxResult.stdout}</pre>
                  )}
                  {sandboxResult.wsbXml && (
                    <pre className="whitespace-pre-wrap text-[#58A6FF] border-t border-[#263038] pt-2.5">
                      {sandboxResult.wsbXml}
                    </pre>
                  )}
                  {sandboxResult.stderr && (
                    <pre className="whitespace-pre-wrap text-[#F85149]">{sandboxResult.stderr}</pre>
                  )}
                  {sandboxResult.note && (
                    <p className="text-[#D29922]">{sandboxResult.note}</p>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
