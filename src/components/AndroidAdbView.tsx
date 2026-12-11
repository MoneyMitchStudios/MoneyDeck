import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Battery,
  Bot,
  Bug,
  Camera,
  Download,
  FolderOpen,
  Monitor,
  Package,
  Play,
  Power,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Terminal,
  Trash2,
  Unplug,
  Upload,
  Usb,
  Wifi,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { usePrivacy } from '../lib/PrivacyContext';
import { useToast } from '../lib/ToastContext';
import { useTelemetryStore } from '../lib/TelemetryContext';
import type {
  AdbCommandResult,
  AdbDeviceFileEntry,
  AdbDeviceInfo,
  AdbLogcatEntry,
  AdbOverview,
  AdbPackageInfo,
  PolicyEvaluation,
} from '../types/moneydeck';

interface AndroidAdbViewProps {
  token: string;
  onSendCommandToWorkbench: (command: string, label?: string) => void;
  onRefreshAudit: () => void;
}

type AdbTab = 'terminal-ai' | 'logcat-ai' | 'packages' | 'files-screen';

const QUICK_ADB_ACTIONS: Array<{ label: string; command: string }> = [
  { label: 'Battery & Thermal', command: 'adb shell dumpsys battery' },
  { label: 'Device Props (getprop)', command: 'adb shell getprop' },
  { label: 'Top CPU/RAM (top -n 1)', command: 'adb shell top -n 1' },
  { label: 'Storage (df -h)', command: 'adb shell df -h' },
  { label: 'Network & Wi-Fi IP', command: 'adb shell ip -br addr' },
  { label: '3rd-Party Packages', command: 'adb shell pm list packages -3' },
  { label: 'Enable TCP/IP :5555', command: 'adb tcpip 5555' },
  { label: 'Screencap to Workspace', command: 'adb shell screencap -p /sdcard/Download/md-screen.png' },
];

const KEYEVENT_BUTTONS: Array<{ label: string; code: number }> = [
  { label: 'HOME', code: 3 },
  { label: 'BACK', code: 4 },
  { label: 'RECENTS', code: 187 },
  { label: 'WAKEUP', code: 224 },
  { label: 'POWER', code: 26 },
  { label: 'VOL+', code: 24 },
  { label: 'VOL-', code: 25 },
];

const AI_ADB_PRESETS: string[] = [
  'Check battery level, voltage, and temperature on the selected Android phone',
  'List all third-party installed APKs and inspect active memory usage',
  'Forward local PC port 3000 to the Android device using adb reverse',
  'Check active Wi-Fi link IP address and routing table on the device',
];

export function AndroidAdbView({
  token,
  onSendCommandToWorkbench,
  onRefreshAudit,
}: AndroidAdbViewProps) {
  const { mSerial, mPath, mText } = usePrivacy();
  const { pushToast } = useToast();
  const telemetry = useTelemetryStore();
  const [activeTab, setActiveTab] = useState<AdbTab>('terminal-ai');
  const [overview, setOverview] = useState<AdbOverview | null>(() => telemetry.adbOverview);
  const [selectedSerial, setSelectedSerial] = useState<string>(
    () => telemetry.adbOverview?.devices[0]?.serial ?? ''
  );
  const [loading, setLoading] = useState(() => !telemetry.adbOverview);
  const [statusBanner, setStatusBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Wireless ADB Pair & Connect (Android 11-15 two-port + mDNS discovery)
  const [wifiHostPort, setWifiHostPort] = useState('');
  const [wifiPairHostPort, setWifiPairHostPort] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [connectingWifi, setConnectingWifi] = useState(false);
  const [scanningMdns, setScanningMdns] = useState(false);
  const [mdnsEndpoints, setMdnsEndpoints] = useState<
    Array<{ name: string; serviceType: string; hostPort: string }>
  >([]);

  // Platform-Tools WinGet Installer
  const [installingTools, setInstallingTools] = useState(false);
  const [installerScript, setInstallerScript] = useState<string | null>(null);

  // ADB Shell Terminal state
  const [commandInput, setCommandInput] = useState('adb shell dumpsys battery');
  const [executingCmd, setExecutingCmd] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<{
    command: string;
    evaluation: PolicyEvaluation;
  } | null>(null);
  const [history, setHistory] = useState<AdbCommandResult[]>([]);

  // AI-to-ADB Copilot state
  const [aiPrompt, setAiPrompt] = useState(
    'Check battery temperature, charging voltage, and top CPU-consuming processes on this device'
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResponse, setAiResponse] = useState<{
    reply: string;
    suggestedCommand: string | null;
    modelUsed: string;
    connectionName: string;
    latencyMs: number;
  } | null>(null);

  // Logcat & AI Crash Diagnosis state
  const [logcatLevel, setLogcatLevel] = useState<'ALL' | 'W' | 'E'>('ALL');
  const [logcatSearch, setLogcatSearch] = useState('');
  const [logcatEntries, setLogcatEntries] = useState<AdbLogcatEntry[]>([]);
  const [logcatRaw, setLogcatRaw] = useState('');
  const [loadingLogcat, setLoadingLogcat] = useState(false);
  const [streamingLogcat, setStreamingLogcat] = useState(false);
  const logcatAbortRef = useRef<AbortController | null>(null);
  const [diagnosingLogcat, setDiagnosingLogcat] = useState(false);
  const [logcatDiagnosis, setLogcatDiagnosis] = useState<{
    reply: string;
    suggestedCommand: string | null;
    modelUsed: string;
    connectionName: string;
  } | null>(null);

  // Package Manager state
  const [packages, setPackages] = useState<AdbPackageInfo[]>([]);
  const [includeSystemPkgs, setIncludeSystemPkgs] = useState(false);
  const [pkgSearch, setPkgSearch] = useState('');
  const [loadingPackages, setLoadingPackages] = useState(false);
  const [apkWorkspacePath, setApkWorkspacePath] = useState('');
  const [installingApk, setInstallingApk] = useState(false);
  const [pendingUninstallPkg, setPendingUninstallPkg] = useState<string | null>(null);
  const [busyPkg, setBusyPkg] = useState<string | null>(null);

  // Files, Screen & Reboot state
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [capturingScreen, setCapturingScreen] = useState(false);
  const [launchingScrcpy, setLaunchingScrcpy] = useState(false);
  const [devicePath, setDevicePath] = useState('/sdcard');
  const [deviceFiles, setDeviceFiles] = useState<AdbDeviceFileEntry[]>([]);
  const [deviceFilesNote, setDeviceFilesNote] = useState<string | null>(null);
  const [loadingDeviceFiles, setLoadingDeviceFiles] = useState(false);
  const [pushLocalRelPath, setPushLocalRelPath] = useState('');
  const [transferringFile, setTransferringFile] = useState(false);
  const [pendingRebootMode, setPendingRebootMode] = useState<'system' | 'recovery' | 'bootloader' | null>(null);

  useEffect(() => {
    if (telemetry.adbOverview) {
      setOverview(telemetry.adbOverview);
      setLoading(false);
      if (telemetry.adbOverview.devices.length === 0) {
        setSelectedSerial('');
      } else if (!telemetry.adbOverview.devices.some((d) => d.serial === selectedSerial)) {
        setSelectedSerial(telemetry.adbOverview.devices[0].serial);
      }
    }
  }, [telemetry.adbOverview, selectedSerial]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAdbOverview(token);
      setOverview(res);
      if (res.devices.length === 0) {
        setSelectedSerial('');
      } else if (!res.devices.some((d) => d.serial === selectedSerial)) {
        setSelectedSerial(res.devices[0].serial);
      }
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to query Android ADB overview.',
      });
    } finally {
      setLoading(false);
    }
  }, [token, selectedSerial]);

  const loadLogcat = useCallback(
    async (serial: string, level: 'ALL' | 'W' | 'E') => {
      if (!serial) {
        setLogcatEntries([]);
        setLogcatRaw('');
        return;
      }
      setLoadingLogcat(true);
      try {
        const res = await api.getAdbLogcat(token, serial, level);
        setLogcatEntries(res.entries);
        setLogcatRaw(res.rawText);
      } catch {
        // Ignore transient logcat error
      } finally {
        setLoadingLogcat(false);
      }
    },
    [token]
  );

  const loadPackages = useCallback(
    async (serial: string, showSys: boolean) => {
      if (!serial) {
        setPackages([]);
        return;
      }
      setLoadingPackages(true);
      try {
        const res = await api.getAdbPackages(token, serial, showSys);
        setPackages(res.packages);
      } catch {
        // Ignore
      } finally {
        setLoadingPackages(false);
      }
    },
    [token]
  );

  const loadDeviceFiles = useCallback(
    async (serial: string, targetPath: string) => {
      if (!serial) {
        setDeviceFiles([]);
        setDeviceFilesNote(null);
        return;
      }
      setLoadingDeviceFiles(true);
      try {
        const res = await api.listAdbFiles(token, serial, targetPath);
        setDevicePath(res.path);
        setDeviceFiles(res.entries);
        setDeviceFilesNote(res.note ?? null);
      } catch (err) {
        setDeviceFilesNote(err instanceof ApiError ? err.message : 'Unable to browse device path.');
      } finally {
        setLoadingDeviceFiles(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (!telemetry.adbOverview) {
      loadOverview();
    }
  }, [loadOverview, telemetry.adbOverview]);

  useEffect(() => {
    if (selectedSerial) {
      loadLogcat(selectedSerial, logcatLevel);
      loadPackages(selectedSerial, includeSystemPkgs);
      loadDeviceFiles(selectedSerial, '/sdcard');
    } else {
      setLogcatEntries([]);
      setLogcatRaw('');
      setPackages([]);
      setDeviceFiles([]);
    }
  }, [selectedSerial, logcatLevel, includeSystemPkgs, loadLogcat, loadPackages, loadDeviceFiles]);

  useEffect(() => {
    return () => {
      logcatAbortRef.current?.abort();
    };
  }, []);

  async function handleRunAdbCommand(cmdToRun: string, approvedByUser = false) {
    const clean = cmdToRun.trim();
    if (!clean) return;
    setExecutingCmd(true);
    setStatusBanner(null);
    try {
      const res = await api.executeAdbCommand(token, {
        command: clean,
        serial: selectedSerial,
        approvedByUser,
      });
      if (res.requiresApproval && res.evaluation) {
        setPendingApproval({ command: clean, evaluation: res.evaluation });
        return;
      }
      setPendingApproval(null);
      if (res.result) {
        setHistory((prev) => [res.result!, ...prev.slice(0, 24)]);
        onRefreshAudit();
      }
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'ADB command execution failed.',
      });
      onRefreshAudit();
    } finally {
      setExecutingCmd(false);
    }
  }

  async function handleConnectWifi(e: React.FormEvent) {
    e.preventDefault();
    if (!wifiHostPort.trim()) return;
    setConnectingWifi(true);
    setStatusBanner(null);
    try {
      const res = await api.connectWirelessAdb(
        token,
        wifiHostPort.trim(),
        pairingCode.trim() || undefined,
        wifiPairHostPort.trim() || undefined
      );
      setOverview(res.overview);
      setSelectedSerial(res.result.serial);
      setPairingCode('');
      setWifiPairHostPort('');
      setStatusBanner({ tone: res.result.ok ? 'ok' : 'err', text: res.result.message });
      onRefreshAudit();
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Wireless ADB connection failed.',
      });
    } finally {
      setConnectingWifi(false);
    }
  }

  async function handleScanMdns() {
    if (scanningMdns) return;
    setScanningMdns(true);
    setStatusBanner(null);
    try {
      const res = await api.discoverAdbMdns(token);
      setMdnsEndpoints(res.endpoints);
      setStatusBanner({
        tone: res.ok ? 'ok' : 'err',
        text: res.message,
      });
      if (res.endpoints.length > 0 && !wifiHostPort) {
        const connectMatch =
          res.endpoints.find((ep) => ep.serviceType.includes('connect')) ?? res.endpoints[0];
        setWifiHostPort(connectMatch.hostPort);
      }
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'mDNS discovery failed.',
      });
    } finally {
      setScanningMdns(false);
    }
  }

  async function handleDisconnectWifi(serial: string) {
    setStatusBanner(null);
    try {
      const res = await api.disconnectWirelessAdb(token, serial);
      setOverview(res.overview);
      if (selectedSerial === serial) {
        setSelectedSerial(res.overview.devices[0]?.serial ?? '');
      }
      setStatusBanner({ tone: res.result.ok ? 'ok' : 'err', text: res.result.message });
      pushToast(res.result.message, res.result.ok ? 'success' : 'error');
      onRefreshAudit();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to disconnect wireless ADB.';
      setStatusBanner({ tone: 'err', text: msg });
      pushToast(msg, 'error');
    }
  }

  function stopLogcatStream() {
    logcatAbortRef.current?.abort();
    logcatAbortRef.current = null;
    setStreamingLogcat(false);
  }

  async function handleStartLogcatStream() {
    if (!selectedSerial) return;
    stopLogcatStream();
    setStreamingLogcat(true);
    const controller = new AbortController();
    logcatAbortRef.current = controller;
    try {
      await api.streamAdbLogcat(
        token,
        selectedSerial,
        logcatLevel,
        (entry) => {
          setLogcatEntries((prev) => [entry, ...prev.slice(0, 299)]);
          setLogcatRaw((prev) => {
            const line = `${entry.timestamp} ${entry.level}/${entry.tag}(${entry.pid}): ${entry.message}`;
            const next = prev ? `${line}\n${prev}` : line;
            return next.length > 32000 ? next.slice(0, 32000) : next;
          });
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        pushToast(err instanceof ApiError ? err.message : 'Logcat SSE stream ended.', 'warning');
      }
    } finally {
      if (logcatAbortRef.current === controller) {
        logcatAbortRef.current = null;
      }
      setStreamingLogcat(false);
    }
  }

  async function handlePackageAction(
    packageName: string,
    action: 'force-stop' | 'clear-cache' | 'uninstall' | 'pull-apk',
    approved = false
  ) {
    if (!selectedSerial) return;
    setPendingUninstallPkg(null);
    setBusyPkg(packageName);
    try {
      const res = await api.runAdbPackageAction(token, {
        serial: selectedSerial,
        packageName,
        action,
        approved,
      });
      setStatusBanner({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message, res.ok ? 'success' : 'error');
      onRefreshAudit();
      if (action === 'uninstall' && res.ok) {
        void loadPackages(selectedSerial, includeSystemPkgs);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : `ADB package ${action} failed.`;
      setStatusBanner({ tone: 'err', text: msg });
      pushToast(msg, 'error');
    } finally {
      setBusyPkg(null);
    }
  }

  async function handleInstallApk(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSerial || !apkWorkspacePath.trim()) return;
    setInstallingApk(true);
    try {
      const res = await api.installAdbApk(token, selectedSerial, apkWorkspacePath.trim());
      setStatusBanner({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message, res.ok ? 'success' : 'error');
      if (res.ok) {
        setApkWorkspacePath('');
        void loadPackages(selectedSerial, includeSystemPkgs);
      }
      onRefreshAudit();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'APK installation failed.';
      setStatusBanner({ tone: 'err', text: msg });
      pushToast(msg, 'error');
    } finally {
      setInstallingApk(false);
    }
  }

  async function handleCaptureScreenshot() {
    if (!selectedSerial) return;
    setCapturingScreen(true);
    try {
      const res = await api.captureAdbScreenshot(token, selectedSerial);
      if (res.ok && res.dataUrl) {
        setScreenshotDataUrl(res.dataUrl);
        pushToast('Captured live device screenshot.', 'success');
      } else {
        pushToast(res.message || 'Unable to capture screenshot.', 'warning');
      }
      onRefreshAudit();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Screenshot failed.', 'error');
    } finally {
      setCapturingScreen(false);
    }
  }

  async function handleLaunchScrcpy() {
    if (!selectedSerial) return;
    setLaunchingScrcpy(true);
    try {
      const res = await api.launchAdbScrcpy(token, selectedSerial);
      setStatusBanner({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message, res.ok ? 'success' : 'warning');
      onRefreshAudit();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Failed to launch scrcpy.', 'error');
    } finally {
      setLaunchingScrcpy(false);
    }
  }

  async function handleTransferFile(direction: 'push' | 'pull', targetDevicePath: string, localRelPath: string) {
    if (!selectedSerial || !localRelPath.trim()) return;
    setTransferringFile(true);
    try {
      const res = await api.transferAdbFile(token, {
        serial: selectedSerial,
        direction,
        localRelPath: localRelPath.trim(),
        devicePath: targetDevicePath,
      });
      setStatusBanner({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message, res.ok ? 'success' : 'error');
      onRefreshAudit();
      if (direction === 'push' && res.ok) {
        setPushLocalRelPath('');
        void loadDeviceFiles(selectedSerial, devicePath);
      }
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : `File ${direction} failed.`, 'error');
    } finally {
      setTransferringFile(false);
    }
  }

  async function handleRebootDevice(mode: 'system' | 'recovery' | 'bootloader') {
    if (!selectedSerial) return;
    setPendingRebootMode(null);
    try {
      const res = await api.rebootAdbDevice(token, selectedSerial, mode);
      setStatusBanner({ tone: res.ok ? 'ok' : 'err', text: res.message });
      pushToast(res.message, res.ok ? 'success' : 'error');
      onRefreshAudit();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : `Reboot (${mode}) failed.`, 'error');
    }
  }

  async function handleInstallPlatformTools() {
    setInstallingTools(true);
    setStatusBanner(null);
    try {
      const res = await api.installAdbPlatformTools(token);
      setInstallerScript(res.script);
      setStatusBanner({ tone: res.ok ? 'ok' : 'err', text: res.message });
      if (res.executedOnHost && res.ok) {
        await loadOverview();
      }
      onRefreshAudit();
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to run Platform-Tools installer.',
      });
    } finally {
      setInstallingTools(false);
    }
  }

  async function handleAskAiCopilot(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setStatusBanner(null);
    try {
      const res = await api.askAdbAiCopilot(token, {
        serial: selectedSerial,
        mode: 'generate-command',
        prompt: aiPrompt.trim(),
      });
      setAiResponse(res);
      if (res.suggestedCommand) {
        setCommandInput(res.suggestedCommand);
      }
      onRefreshAudit();
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'AI ADB Copilot request failed.',
      });
    } finally {
      setAiLoading(false);
    }
  }

  async function handleAiDiagnoseLogcat() {
    setDiagnosingLogcat(true);
    setStatusBanner(null);
    try {
      const res = await api.askAdbAiCopilot(token, {
        serial: selectedSerial,
        mode: 'diagnose-logcat',
        prompt:
          'Analyze these Logcat / ANR errors, identify the root cause in Android code or device config, and provide a safe ADB remediation command.',
        logcatText: logcatRaw,
      });
      setLogcatDiagnosis({
        reply: res.reply,
        suggestedCommand: res.suggestedCommand,
        modelUsed: res.modelUsed,
        connectionName: res.connectionName,
      });
      onRefreshAudit();
    } catch (err) {
      setStatusBanner({
        tone: 'err',
        text: err instanceof ApiError ? err.message : 'AI Logcat diagnosis failed.',
      });
    } finally {
      setDiagnosingLogcat(false);
    }
  }

  const activeDevice: AdbDeviceInfo | undefined =
    overview?.devices.find((d) => d.serial === selectedSerial) ?? overview?.devices[0];

  const filteredLogcat = logcatEntries.filter((entry) => {
    if (!logcatSearch.trim()) return true;
    const q = logcatSearch.trim().toLowerCase();
    return (
      entry.tag.toLowerCase().includes(q) ||
      entry.message.toLowerCase().includes(q) ||
      String(entry.pid).includes(q)
    );
  });

  const filteredPackages = packages.filter((pkg) => {
    if (!pkgSearch.trim()) return true;
    return pkg.packageName.toLowerCase().includes(pkgSearch.trim().toLowerCase());
  });

  return (
    <div className="space-y-4 font-mono">
      {/* Top Android ADB Status & Device Selector */}
      <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
              <h2 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Android ADB Bridge, Fastboot &amp; AI Device Copilot
              </h2>
              <span
                className={`px-2 py-0.5 text-[10px] font-bold tui-pane border ${
                  overview?.adbInstalled
                    ? 'border-[#3FB950]/40 text-[#1E6F3C] dark:text-[#3FB950]'
                    : 'border-[#D29922]/50 text-[#B45309] dark:text-[#D29922]'
                }`}
              >
                {overview?.adbInstalled ? 'HOST ADB ACTIVE' : 'ADB NOT INSTALLED'}
              </span>
            </div>
            <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] mt-0.5">
              {overview?.adbVersion ?? 'Scanning Android Debug Bridge...'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleInstallPlatformTools}
              disabled={installingTools}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3] hover:border-[#3FB950] transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
              <span>
                {installingTools
                  ? 'Installing...'
                  : '1-Click Install ADB (Platform-Tools)'}
              </span>
            </button>
            <button
              type="button"
              onClick={loadOverview}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:text-[#111820] dark:hover:text-[#E6EDF3]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Scan Devices</span>
            </button>
          </div>
        </div>

        {statusBanner && (
          <div
            role="status"
            className={`px-3 py-2 text-xs tui-pane border ${
              statusBanner.tone === 'ok'
                ? 'border-[#3FB950]/50 bg-[#ECFDF5] dark:bg-[#0F2417] text-[#1E6F3C] dark:text-[#3FB950]'
                : 'border-[#F85149]/50 bg-[#FEF2F2] dark:bg-[#2A1215] text-[#B91C1C] dark:text-[#F85149]'
            }`}
          >
            {statusBanner.text}
          </div>
        )}

        {installerScript && (
          <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#111820] dark:text-[#3FB950]">
                Windows PowerShell Installer (Direct Google Platform-Tools)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onSendCommandToWorkbench(
                      'Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile "$env:TEMP\\platform-tools.zip" -UseBasicParsing; Expand-Archive -Path "$env:TEMP\\platform-tools.zip" -DestinationPath "C:\\" -Force; Remove-Item "$env:TEMP\\platform-tools.zip" -Force; C:\\platform-tools\\adb.exe version',
                      'Install Android SDK Platform-Tools'
                    )
                  }
                  className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                >
                  Open in Workbench
                </button>
                <button
                  type="button"
                  onClick={() => setInstallerScript(null)}
                  className="px-2 py-1 text-[11px] text-[#64748B] hover:text-[#111820] dark:hover:text-white"
                >
                  Hide
                </button>
              </div>
            </div>
            <pre className="text-[11px] text-[#475569] dark:text-[#C9D1D9] overflow-x-auto whitespace-pre-wrap">
              {installerScript}
            </pre>
          </div>
        )}

        {overview?.note && (
          <div className="px-3 py-2 text-[11px] tui-pane border border-[#D29922]/50 bg-[#FEF3C7]/40 dark:bg-[#1C140A] text-[#78350F] dark:text-[#F5E7D6]">
            {overview.note}
          </div>
        )}

        {/* Connected Android Device Cards */}
        {(overview?.devices ?? []).length === 0 ? (
          <div className="p-4 tui-pane border border-dashed border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-xs text-[#64748B] dark:text-[#8B98A5]">
            No Android devices currently detected via USB or Wireless ADB. Connect a device with USB Debugging enabled or pair via Wireless ADB below.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(overview?.devices ?? []).map((dev) => {
              const isSelected = dev.serial === selectedSerial;
              return (
                <div
                  key={dev.serial}
                  className={`p-3 tui-pane border transition-colors flex flex-col justify-between gap-2 ${
                    isSelected
                      ? 'border-[#111820] bg-[#F8FAFC] dark:border-[#3FB950] dark:bg-[#161D24]'
                      : 'border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] hover:border-[#64748B]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedSerial(dev.serial)}
                    className="text-left w-full"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#111820] dark:text-[#E6EDF3] truncate">
                        {dev.model.replace(/_/g, ' ')}
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold tui-pane border border-[#3FB950]/40 text-[#1E6F3C] dark:text-[#3FB950] uppercase">
                        {dev.transport === 'wifi' ? (
                          <Wifi className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <Usb className="w-3 h-3" aria-hidden="true" />
                        )}
                        {dev.transport}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#475569] dark:text-[#8B98A5] mt-1 truncate">
                      Serial: <span className="text-[#111820] dark:text-[#58A6FF]">{mSerial(dev.serial)}</span>
                    </p>
                  </button>
                  <div className="flex items-center justify-between text-[11px] text-[#64748B] dark:text-[#8B98A5] pt-2 border-t border-[#CBD2D9]/60 dark:border-[#263038] gap-2">
                    <span>
                      Android {dev.androidVersion} {dev.sdkLevel > 0 ? `(API ${dev.sdkLevel})` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-[#1E6F3C] dark:text-[#3FB950] font-semibold tabular-nums">
                        <Battery className="w-3 h-3" aria-hidden="true" />
                        {dev.batteryPct}%
                      </span>
                      {dev.transport === 'wifi' && (
                        <button
                          type="button"
                          onClick={() => handleDisconnectWifi(dev.serial)}
                          aria-label={`Disconnect wireless ADB ${dev.serial}`}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] tui-pane border border-[#F85149]/50 text-[#B91C1C] dark:text-[#F85149] hover:bg-[#F85149]/10"
                        >
                          <Unplug className="w-2.5 h-2.5" aria-hidden="true" />
                          <span>Disconnect</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Wireless ADB over Wi-Fi Pairing (Android 11-15 Two-Port) & mDNS Discovery */}
        <form
          onSubmit={handleConnectWifi}
          className="pt-2 border-t border-[#CBD2D9] dark:border-[#263038] space-y-2"
        >
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="flex-1 min-w-[180px]">
              <label
                htmlFor="adb-connect-hostport"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Connect IP:Port (Wireless Debugging / TCP 5555)
              </label>
              <input
                id="adb-connect-hostport"
                type="text"
                value={wifiHostPort}
                onChange={(e) => setWifiHostPort(e.target.value)}
                placeholder="192.168.1.42:37891"
                className="w-full px-2.5 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />
            </div>
            <div className="flex-1 min-w-[180px]">
              <label
                htmlFor="adb-pair-hostport"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                Pairing IP:Port (Android 11–15 Pair Dialog, Optional)
              </label>
              <input
                id="adb-pair-hostport"
                type="text"
                value={wifiPairHostPort}
                onChange={(e) => setWifiPairHostPort(e.target.value)}
                placeholder="192.168.1.42:41234"
                className="w-full px-2.5 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />
            </div>
            <div className="w-36">
              <label
                htmlFor="adb-pair-code"
                className="block text-[11px] text-[#475569] dark:text-[#8B98A5] mb-1"
              >
                6-Digit Pair Code
              </label>
              <input
                id="adb-pair-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pairingCode}
                onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full px-2.5 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F] tabular-nums"
              />
            </div>
            <button
              type="button"
              onClick={handleScanMdns}
              disabled={scanningMdns}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-[#111820] dark:text-[#E6EDF3] hover:border-[#0284C7] dark:hover:border-[#FF8A00] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanningMdns ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{scanningMdns ? 'Scanning...' : 'Scan mDNS'}</span>
            </button>
            <button
              type="submit"
              disabled={connectingWifi}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 disabled:opacity-50"
            >
              <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{connectingWifi ? 'Connecting...' : 'Pair & Connect Wi-Fi'}</span>
            </button>
          </div>
          {mdnsEndpoints.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="uppercase tracking-wider font-semibold text-[#64748B] dark:text-[#8B98A5]">
                mDNS Services:
              </span>
              {mdnsEndpoints.map((ep) => (
                <button
                  key={`${ep.serviceType}-${ep.hostPort}`}
                  type="button"
                  onClick={() => {
                    if (ep.serviceType.includes('pairing')) {
                      setWifiPairHostPort(ep.hostPort);
                    } else {
                      setWifiHostPort(ep.hostPort);
                    }
                  }}
                  className="px-2 py-0.5 border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[#111820] dark:text-[#E6EDF3] hover:border-[#3FB950]"
                >
                  {ep.serviceType.includes('pairing') ? 'PAIR' : 'CONNECT'} · {ep.hostPort}
                </button>
              ))}
            </div>
          )}
        </form>
      </section>

      {/* Sub-Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Android ADB workspace tabs"
        className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane px-4 py-2 flex flex-wrap items-center gap-1.5"
      >
        {(
          [
            { id: 'terminal-ai', label: 'ADB Shell Terminal & AI Copilot', icon: Terminal },
            {
              id: 'logcat-ai',
              label: `Live Logcat & AI Crash Diagnosis (${logcatEntries.length})`,
              icon: Bug,
            },
            {
              id: 'packages',
              label: `APK Package Manager (${packages.length})`,
              icon: Package,
            },
            {
              id: 'files-screen',
              label: 'Files, Screen & Reboot',
              icon: FolderOpen,
            },
          ] as Array<{
            id: AdbTab;
            label: string;
            icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
          }>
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

      {/* TAB 1: ADB Shell Terminal & AI Copilot */}
      {activeTab === 'terminal-ai' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 7 Cols: Interactive ADB Shell Terminal */}
          <section className="lg:col-span-7 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-3.5 h-3.5 text-[#1E6F3C] dark:text-[#3FB950]" aria-hidden="true" />
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Interactive ADB Shell · {activeDevice?.model.replace(/_/g, ' ') ?? (selectedSerial || 'No Device Selected')}
                </h3>
              </div>
              <span className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Target: <code className="text-[#111820] dark:text-[#3FB950]">{selectedSerial || 'none'}</code>
              </span>
            </div>

            <div className="p-4 space-y-3">
              {/* Quick 1-Click ADB Presets */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5]">
                  1-Click Device Inspection &amp; Control:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_ADB_ACTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setCommandInput(item.command);
                        handleRunAdbCommand(item.command);
                      }}
                      className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-[#111820] dark:text-[#E6EDF3] hover:border-[#3FB950] transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Hardware Keyevents */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] text-[#64748B] dark:text-[#8B98A5] mr-1">
                  Keyevents:
                </span>
                {KEYEVENT_BUTTONS.map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={() => {
                      const cmd = `adb shell input keyevent ${btn.code}`;
                      setCommandInput(cmd);
                      handleRunAdbCommand(cmd);
                    }}
                    className="px-2 py-0.5 text-[10px] font-semibold tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5] hover:border-[#58A6FF] hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {/* Command Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleRunAdbCommand(commandInput);
                }}
                className="flex items-center gap-2 pt-1"
              >
                <label htmlFor="adb-cmd-input" className="sr-only">
                  ADB Command
                </label>
                <input
                  id="adb-cmd-input"
                  type="text"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder="adb shell dumpsys battery"
                  className="flex-1 px-3 py-1.5 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] text-[#111820] dark:text-[#E6EDF3]"
                />
                <button
                  type="submit"
                  disabled={executingCmd}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{executingCmd ? 'Running...' : 'Run ADB'}</span>
                </button>
              </form>

              {/* Approval Gate Confirmation Banner */}
              {pendingApproval && (
                <div className="p-3 tui-pane border border-[#D29922] bg-[#FEF3C7]/60 dark:bg-[#2A200E] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#B45309] dark:text-[#D29922] flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      Approval Gate Required ({pendingApproval.evaluation.riskTier})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleRunAdbCommand(pendingApproval.command, true)}
                        className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                      >
                        Approve &amp; Execute
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingApproval(null)}
                        className="px-2 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#78350F] dark:text-[#E6EDF3]">
                    <code>{pendingApproval.evaluation.command}</code> —{' '}
                    {pendingApproval.evaluation.reasons.join(' ')}
                  </p>
                </div>
              )}

              {/* Terminal Output Stream */}
              <div className="tui-pane border border-[#263038] bg-[#07090B] text-[#E6EDF3] p-3 min-h-[270px] max-h-[420px] overflow-y-auto console-scroll space-y-3 text-xs">
                {history.length === 0 ? (
                  <div className="text-[#8B98A5] space-y-1">
                    <p>
                      $ adb {selectedSerial ? `-s ${mSerial(selectedSerial)} ` : ''}shell # Ready. {selectedSerial ? 'Click any quick button above or run a command.' : 'Connect a device to target a specific serial.'}
                    </p>
                    <p className="text-[11px] text-[#6E7B88]">
                      All commands pass through MoneyDeck Policy Guard and are signed into the SHA-256 Audit Ledger.
                    </p>
                  </div>
                ) : (
                  history.map((item, idx) => (
                    <div
                      key={`${item.command}-${idx}`}
                      className="pb-3 border-b border-[#161D24] last:border-b-0 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#3FB950] font-semibold">$ {mText(item.command)}</span>
                        <span className="text-[#8B98A5] tabular-nums">
                          exit {item.exitCode} · {item.durationMs} ms ·{' '}
                          {item.executedOnHost ? 'host-adb' : 'device-bridge'}
                        </span>
                      </div>
                      {item.stdout && (
                        <pre className="text-[11px] text-[#C9D1D9] whitespace-pre-wrap leading-relaxed">
                          {mText(item.stdout)}
                        </pre>
                      )}
                      {item.stderr && (
                        <pre className="text-[11px] text-[#F85149] whitespace-pre-wrap">
                          {mText(item.stderr)}
                        </pre>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Right 5 Cols: AI-to-ADB Natural Language Copilot */}
          <section className="lg:col-span-5 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane flex flex-col overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bot className="w-3.5 h-3.5 text-[#58A6FF]" aria-hidden="true" />
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  AI-to-ADB Natural Language Copilot
                </h3>
              </div>
              <span className="text-[10px] text-[#1D4ED8] dark:text-[#58A6FF] font-semibold">
                DLP Protected
              </span>
            </div>

            <div className="p-4 space-y-3 flex-1 flex flex-col">
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Describe in plain language what you want to inspect or run on Android — AI will generate a ready-to-run <code>adb{selectedSerial ? ` -s ${selectedSerial}` : ''}</code> command.
              </p>

              <div className="flex flex-wrap gap-1.5">
                {AI_ADB_PRESETS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => setAiPrompt(sample)}
                    className="text-left px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] text-[#475569] dark:text-[#8B98A5] hover:border-[#58A6FF] hover:text-[#111820] dark:hover:text-[#E6EDF3]"
                  >
                    {sample}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAskAiCopilot} className="space-y-2">
                <textarea
                  rows={3}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="e.g. Check which apps use the most RAM and clear their cache..."
                  className="w-full px-3 py-2 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
                />
                <button
                  type="submit"
                  disabled={aiLoading}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] text-[#FFF7ED] disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {aiLoading ? 'Synthesizing ADB Command...' : 'Generate ADB Command with AI'}
                  </span>
                </button>
              </form>

              {aiResponse && (
                <div className="p-3 tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0A0D0F] space-y-2.5 text-xs">
                  <div className="flex items-center justify-between text-[10px] text-[#64748B] dark:text-[#8B98A5]">
                    <span>
                      {aiResponse.connectionName} · {aiResponse.modelUsed}
                    </span>
                    <span className="tabular-nums">{aiResponse.latencyMs} ms</span>
                  </div>
                  <div className="text-[11px] text-[#111820] dark:text-[#E6EDF3] whitespace-pre-wrap leading-relaxed max-h-52 overflow-y-auto console-scroll">
                    {aiResponse.reply}
                  </div>
                  {aiResponse.suggestedCommand && (
                    <div className="pt-2 border-t border-[#CBD2D9] dark:border-[#263038] space-y-2">
                      <code className="block p-2 tui-pane bg-[#07090B] text-[#3FB950] text-[11px] break-all">
                        {aiResponse.suggestedCommand}
                      </code>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleRunAdbCommand(aiResponse.suggestedCommand!)}
                          className="px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                        >
                          Run in ADB Terminal
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onSendCommandToWorkbench(
                              aiResponse.suggestedCommand!,
                              'AI ADB Command'
                            )
                          }
                          className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3]"
                        >
                          Send to Workbench
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Live Logcat & AI Crash Diagnosis */}
      {activeTab === 'logcat-ai' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Android Logcat Crash &amp; ANR Inspector · {selectedSerial || 'No Device Selected'}
              </h3>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Inspect real-time AndroidRuntime exceptions, ANR traces, and system events with 1-Click AI root-cause diagnosis.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center border border-[#CBD2D9] dark:border-[#263038] tui-pane bg-white dark:bg-[#0A0D0F]">
                {(
                  [
                    { id: 'ALL', label: 'All Logs' },
                    { id: 'W', label: 'Warnings & Errors (W+)' },
                    { id: 'E', label: 'Crashes Only (E/F)' },
                  ] as const
                ).map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setLogcatLevel(lvl.id)}
                    className={`px-2.5 py-1 text-[11px] border-r last:border-r-0 border-[#CBD2D9] dark:border-[#263038] ${
                      logcatLevel === lvl.id
                        ? 'bg-[#111820] text-white dark:bg-[#238636] font-semibold'
                        : 'text-[#475569] dark:text-[#8B98A5]'
                    }`}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={logcatSearch}
                onChange={(e) => setLogcatSearch(e.target.value)}
                placeholder="Filter tag / PID / exception..."
                className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />

              {streamingLogcat ? (
                <button
                  type="button"
                  onClick={stopLogcatStream}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#F85149] text-[#B91C1C] dark:text-[#F85149]"
                >
                  <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" />
                  <span>Stop Live SSE</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartLogcatStream}
                  disabled={!selectedSerial}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#3FB950] text-[#1E6F3C] dark:text-[#3FB950] disabled:opacity-45"
                >
                  <Radio className="w-3 h-3" aria-hidden="true" />
                  <span>Live Stream (SSE)</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleAiDiagnoseLogcat}
                disabled={diagnosingLogcat || !logcatRaw.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#FF8A00] bg-[#C85A00] hover:bg-[#E06600] text-[#FFF7ED] disabled:opacity-50"
              >
                <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {diagnosingLogcat ? 'Analyzing Logcat...' : 'AI Diagnose Crash / Logcat'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => loadLogcat(selectedSerial, logcatLevel)}
                disabled={loadingLogcat}
                className="p-1.5 tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#475569] dark:text-[#8B98A5]"
                aria-label="Refresh Logcat"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingLogcat ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="p-4 space-y-4">
            {logcatDiagnosis && (
              <div className="p-3.5 tui-pane border border-[#FF8A00]/60 bg-[#FFFBEB] dark:bg-[#140F0A] space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#B45309] dark:text-[#FF8A00]">
                    AI Logcat Root-Cause Diagnosis ({logcatDiagnosis.connectionName} ·{' '}
                    {logcatDiagnosis.modelUsed})
                  </span>
                  {logcatDiagnosis.suggestedCommand && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('terminal-ai');
                        setCommandInput(logcatDiagnosis.suggestedCommand!);
                        handleRunAdbCommand(logcatDiagnosis.suggestedCommand!);
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white"
                    >
                      Run Recommended Fix in ADB Terminal
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-[#111820] dark:text-[#E6EDF3] whitespace-pre-wrap leading-relaxed">
                  {logcatDiagnosis.reply}
                </div>
              </div>
            )}

            <div className="tui-pane border border-[#263038] bg-[#07090B] p-3 max-h-[420px] overflow-y-auto console-scroll divide-y divide-[#161D24] text-[11px]">
              {filteredLogcat.length === 0 ? (
                <div className="py-6 text-center text-[#8B98A5]">
                  {selectedSerial
                    ? 'No matching Logcat entries returned from this device.'
                    : 'No Android device selected. Connect a device via USB or Wi-Fi ADB to inspect live Logcat.'}
                </div>
              ) : (
                filteredLogcat.map((entry) => {
                  const levelColor =
                    entry.level === 'E' || entry.level === 'F'
                      ? 'text-[#F85149] font-bold'
                      : entry.level === 'W'
                        ? 'text-[#D29922] font-semibold'
                        : 'text-[#3FB950]';
                  return (
                    <div key={entry.id} className="py-2 first:pt-0 last:pb-0 space-y-0.5">
                      <div className="flex items-center gap-2 text-[10px] text-[#8B98A5] tabular-nums">
                        <span>{entry.timestamp}</span>
                        <span className={levelColor}>[{entry.level}]</span>
                        <span className="text-[#58A6FF] font-semibold">{entry.tag}</span>
                        <span>(PID {entry.pid})</span>
                      </div>
                      <pre className="text-[#C9D1D9] whitespace-pre-wrap leading-relaxed pl-2">
                        {entry.message}
                      </pre>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: APK Package Manager */}
      {activeTab === 'packages' && (
        <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                Installed Android APK Packages · {selectedSerial || 'No Device Selected'}
              </h3>
              <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                Inspect package dumpsys, force-stop processes, or clear application data over ADB.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSystemPkgs}
                  onChange={(e) => setIncludeSystemPkgs(e.target.checked)}
                />
                <span>Include System Packages</span>
              </label>
              <input
                type="text"
                value={pkgSearch}
                onChange={(e) => setPkgSearch(e.target.value)}
                placeholder="Filter package name..."
                className="px-2.5 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#0A0D0F]"
              />
            </div>
          </div>

          {/* Install APK from Workspace Bar */}
          <form
            onSubmit={handleInstallApk}
            className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] flex flex-wrap items-center gap-2 text-xs"
          >
            <label htmlFor="adb-install-apk-path" className="text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5]">
              Install APK from Workspace:
            </label>
            <input
              id="adb-install-apk-path"
              type="text"
              value={apkWorkspacePath}
              onChange={(e) => setApkWorkspacePath(e.target.value)}
              placeholder="builds/app-release.apk"
              className="flex-1 min-w-[200px] px-2.5 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B]"
            />
            <button
              type="submit"
              disabled={!selectedSerial || !apkWorkspacePath.trim() || installingApk}
              className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>{installingApk ? 'Installing...' : 'Install APK'}</span>
            </button>
          </form>

          {pendingUninstallPkg && (
            <div
              role="alert"
              className="px-4 py-2.5 bg-[#FEF2F2] dark:bg-[#2A1215] border-b border-[#F85149] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="text-[#B91C1C] dark:text-[#F85149]">
                Confirm uninstalling package <code>{pendingUninstallPkg}</code> from{' '}
                {mSerial(selectedSerial)}?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPendingUninstallPkg(null)}
                  className="px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handlePackageAction(pendingUninstallPkg, 'uninstall', true)}
                  className="px-2 py-0.5 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                >
                  Approve Uninstall
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  <th className="py-2.5 px-4">Package Name</th>
                  <th className="py-2.5 px-3">Version</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-4 text-right">ADB Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD2D9] dark:divide-[#263038]">
                {loadingPackages ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[#64748B]">
                      Loading packages from {mSerial(selectedSerial)}...
                    </td>
                  </tr>
                ) : filteredPackages.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-[#64748B]">
                      {selectedSerial
                        ? 'No matching APK packages returned from device.'
                        : 'No Android device selected. Connect an Android device over ADB to list installed packages.'}
                    </td>
                  </tr>
                ) : (
                  filteredPackages.map((pkg) => (
                    <tr key={pkg.packageName} className="hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60">
                      <td className="py-2.5 px-4 font-semibold text-[#111820] dark:text-[#E6EDF3]">
                        {pkg.packageName}
                      </td>
                      <td className="py-2.5 px-3 text-[#475569] dark:text-[#8B98A5] tabular-nums">
                        {pkg.versionName}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] tui-pane border ${
                            pkg.isSystem
                              ? 'border-[#CBD2D9] dark:border-[#263038] text-[#64748B]'
                              : 'border-[#3FB950]/40 text-[#1E6F3C] dark:text-[#3FB950]'
                          }`}
                        >
                          {pkg.isSystem ? 'SYSTEM' : 'USER APK'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right space-x-1 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={busyPkg === pkg.packageName}
                          onClick={() => handlePackageAction(pkg.packageName, 'force-stop')}
                          className="px-2 py-1 text-[10px] tui-pane border border-[#D29922]/60 text-[#B45309] dark:text-[#D29922] hover:bg-[#D29922]/10 disabled:opacity-45"
                        >
                          Force Stop
                        </button>
                        <button
                          type="button"
                          disabled={busyPkg === pkg.packageName}
                          onClick={() => handlePackageAction(pkg.packageName, 'clear-cache')}
                          className="px-2 py-1 text-[10px] tui-pane border border-[#CBD2D9] dark:border-[#263038] hover:border-[#58A6FF] disabled:opacity-45"
                        >
                          Clear Cache
                        </button>
                        <button
                          type="button"
                          disabled={busyPkg === pkg.packageName}
                          onClick={() => handlePackageAction(pkg.packageName, 'pull-apk')}
                          className="px-2 py-1 text-[10px] tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950] disabled:opacity-45"
                        >
                          Pull APK
                        </button>
                        <button
                          type="button"
                          disabled={busyPkg === pkg.packageName || pkg.isSystem}
                          onClick={() => setPendingUninstallPkg(pkg.packageName)}
                          aria-label={`Uninstall ${pkg.packageName}`}
                          className="inline-flex items-center gap-0.5 px-2 py-1 text-[10px] tui-pane border border-[#F85149]/60 text-[#B91C1C] dark:text-[#F85149] hover:bg-[#F85149]/10 disabled:opacity-35"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          <span>Uninstall</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: Device Files (Push/Pull), Screenshot, scrcpy & Reboot */}
      {activeTab === 'files-screen' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 7 Cols: Device File Browser */}
          <section className="lg:col-span-7 bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#EAECE8] dark:bg-[#161D24] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Device File Browser (ADB Push / Pull)
                </h3>
                <p className="text-[11px] text-[#475569] dark:text-[#8B98A5]">
                  Path: <code>{mPath(devicePath)}</code>
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadDeviceFiles(selectedSerial, devicePath);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={devicePath}
                  onChange={(e) => setDevicePath(e.target.value)}
                  className="px-2 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B] w-44"
                />
                <button
                  type="submit"
                  disabled={!selectedSerial || loadingDeviceFiles}
                  className="px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418] disabled:opacity-45"
                >
                  Open
                </button>
              </form>
            </div>

            {/* Push Workspace File Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleTransferFile('push', devicePath, pushLocalRelPath);
              }}
              className="px-4 py-2.5 border-b border-[#CBD2D9] dark:border-[#263038] bg-[#F8FAFC] dark:bg-[#0B0F13] flex flex-wrap items-center gap-2 text-xs"
            >
              <label htmlFor="adb-push-local" className="text-[11px] font-semibold text-[#475569] dark:text-[#8B98A5]">
                Push Workspace File → {mPath(devicePath)}:
              </label>
              <input
                id="adb-push-local"
                type="text"
                value={pushLocalRelPath}
                onChange={(e) => setPushLocalRelPath(e.target.value)}
                placeholder="notes/config.json"
                className="flex-1 min-w-[160px] px-2 py-1 text-xs tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#07090B]"
              />
              <button
                type="submit"
                disabled={!selectedSerial || !pushLocalRelPath.trim() || transferringFile}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                <span>Push</span>
              </button>
            </form>

            {deviceFilesNote && (
              <div className="px-4 py-2 text-[11px] text-[#78350F] dark:text-[#D29922] bg-[#FFFBEB] dark:bg-[#1C140A] border-b border-[#CBD2D9] dark:border-[#263038]">
                {deviceFilesNote}
              </div>
            )}

            <div className="max-h-72 overflow-y-auto console-scroll divide-y divide-[#CBD2D9] dark:divide-[#263038] text-xs">
              {devicePath !== '/' && selectedSerial && (
                <button
                  type="button"
                  onClick={() => {
                    const parent = devicePath.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
                    void loadDeviceFiles(selectedSerial, parent);
                  }}
                  className="w-full text-left px-4 py-2 text-[#1D4ED8] dark:text-[#58A6FF] hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]"
                >
                  .. (Parent Folder)
                </button>
              )}
              {deviceFiles.length === 0 ? (
                <div className="p-6 text-center text-[#64748B] dark:text-[#8B98A5]">
                  {selectedSerial
                    ? 'No files listed in this folder.'
                    : 'Connect an Android device to browse /sdcard and transfer files.'}
                </div>
              ) : (
                deviceFiles.map((entry) => (
                  <div
                    key={entry.path}
                    className="px-4 py-2 flex items-center justify-between gap-2 hover:bg-[#F8FAFC] dark:hover:bg-[#161D24]/60"
                  >
                    {entry.type === 'directory' ? (
                      <button
                        type="button"
                        onClick={() => void loadDeviceFiles(selectedSerial, entry.path)}
                        className="text-left font-semibold text-[#1D4ED8] dark:text-[#58A6FF] truncate"
                      >
                        {entry.name}/
                      </button>
                    ) : (
                      <span className="truncate text-[#111820] dark:text-[#E6EDF3]">{entry.name}</span>
                    )}
                    {entry.type !== 'directory' && (
                      <button
                        type="button"
                        disabled={transferringFile}
                        onClick={() =>
                          void handleTransferFile('pull', entry.path, `adb-pulls/${entry.name}`)
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] tui-pane border border-[#3FB950]/50 text-[#1E6F3C] dark:text-[#3FB950] shrink-0"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span>Pull to Workspace</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Right 5 Cols: Live Screenshot, scrcpy & Reboot Controls */}
          <div className="lg:col-span-5 space-y-4">
            <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Screen Capture &amp; Mirroring
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!selectedSerial || capturingScreen}
                    onClick={handleCaptureScreenshot}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold tui-pane border border-[#1E6F3C] dark:border-[#3FB950] bg-[#1E6F3C] dark:bg-[#238636] text-white disabled:opacity-45"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{capturingScreen ? 'Capturing...' : 'Capture Screenshot'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!selectedSerial || launchingScrcpy}
                    onClick={handleLaunchScrcpy}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#58A6FF] text-[#1D4ED8] dark:text-[#58A6FF] disabled:opacity-45"
                  >
                    <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{launchingScrcpy ? 'Launching...' : 'Launch scrcpy'}</span>
                  </button>
                </div>
              </div>

              {screenshotDataUrl ? (
                <div className="space-y-2">
                  <img
                    src={screenshotDataUrl}
                    alt="Captured Android device screen"
                    className="w-full max-h-64 object-contain bg-[#07090B] border border-[#263038] tui-pane"
                  />
                  <div className="flex justify-end">
                    <a
                      href={screenshotDataUrl}
                      download={`adb-screenshot-${Date.now()}.png`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] text-[#111820] dark:text-[#E6EDF3]"
                    >
                      <Download className="w-3 h-3" aria-hidden="true" />
                      <span>Download PNG</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="p-6 text-center text-xs text-[#64748B] dark:text-[#8B98A5] border border-dashed border-[#CBD2D9] dark:border-[#263038] tui-pane">
                  Capture a live PNG frame directly from the selected device via <code>adb exec-out screencap -p</code> or open a low-latency desktop mirror with <code>scrcpy</code>.
                </div>
              )}
            </section>

            <section className="bg-white dark:bg-[#101418] border border-[#CBD2D9] dark:border-[#263038] tui-pane p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Power className="w-3.5 h-3.5 text-[#D29922]" aria-hidden="true" />
                <h3 className="font-display text-xs font-bold text-[#111820] dark:text-[#E6EDF3]">
                  Device Power &amp; Reboot Modes
                </h3>
              </div>
              <div className="flex flex-wrap gap-2">
                {(['system', 'recovery', 'bootloader'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={!selectedSerial}
                    onClick={() => setPendingRebootMode(mode)}
                    className="px-3 py-1.5 text-xs font-semibold uppercase tui-pane border border-[#D29922]/60 text-[#B45309] dark:text-[#D29922] hover:bg-[#D29922]/10 disabled:opacity-40"
                  >
                    Reboot {mode}
                  </button>
                ))}
              </div>
              {pendingRebootMode && (
                <div
                  role="alert"
                  className="p-2.5 tui-pane border border-[#F85149] bg-[#FEF2F2] dark:bg-[#2A1215] flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="text-[#B91C1C] dark:text-[#F85149]">
                    Confirm rebooting {mSerial(selectedSerial)} into <strong>{pendingRebootMode}</strong>?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPendingRebootMode(null)}
                      className="px-2 py-0.5 text-[11px] tui-pane border border-[#CBD2D9] dark:border-[#263038] bg-white dark:bg-[#101418]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRebootDevice(pendingRebootMode)}
                      className="px-2 py-0.5 text-[11px] font-semibold tui-pane border border-[#F85149] bg-[#B91C1C] text-white"
                    >
                      Approve Reboot
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
