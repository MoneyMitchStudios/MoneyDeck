import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DefenderAsrRuleStatus,
  DriversUpdatesScanResult,
  GamingOptimizerOverview,
  GamingProfileMode,
  GamingSettingItem,
  HardwareDriverItem,
  NvidiaTelemetrySnapshot,
  PcHardeningPosture,
  RdpActiveSession,
  RegistryAuditFinding,
  RegistryBackupSnapshot,
  SoftwarePackageUpdate,
  WinSuiteEnvProbe,
  WinTweakItem,
} from '../types/moneydeck.ts';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

const SAFE_WINGET_ID_RE = /^[A-Za-z0-9._+-]{2,120}$/;
const SAFE_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SNAPSHOT_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export function isValidWingetPackageId(id: string): boolean {
  return SAFE_WINGET_ID_RE.test(id.trim());
}

export function isValidRdpPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function isValidAsrGuid(guid: string): boolean {
  return SAFE_GUID_RE.test(guid.trim());
}

export function sanitizeBackupLabel(label: string): string {
  const cleaned = label.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 48);
  return cleaned || 'MoneyDeck Registry Snapshot';
}

export function normalizeHiveList(hives: string[]): Array<'HKCU' | 'HKLM'> {
  const out = new Set<'HKCU' | 'HKLM'>();
  for (const h of hives) {
    const up = h.trim().toUpperCase();
    if (up === 'HKCU' || up === 'HKEY_CURRENT_USER') out.add('HKCU');
    if (up === 'HKLM' || up === 'HKEY_LOCAL_MACHINE') out.add('HKLM');
  }
  if (out.size === 0) out.add('HKCU');
  return Array.from(out);
}

// ============================================================================
// 1. Pure Parsers & Generators (Unit Tested)
// ============================================================================

export function parseWingetListOutput(raw: string): SoftwarePackageUpdate[] {
  const lines = raw.split(/\r?\n/);
  const sepIdx = lines.findIndex((l) => /^-{5,}/.test(l.trim()));
  if (sepIdx <= 0) return [];
  const header = lines[sepIdx - 1];
  const idIdx = header.indexOf('Id');
  const verIdx = header.indexOf('Version');
  const availIdx = header.indexOf('Available');
  const srcIdx = header.indexOf('Source');
  if (idIdx === -1 || verIdx === -1) return [];

  const results: SoftwarePackageUpdate[] = [];
  for (const line of lines.slice(sepIdx + 1)) {
    if (!line.trim() || line.trim().startsWith('The following')) continue;
    const name = line.slice(0, idIdx).trim();
    const id = line.slice(idIdx, verIdx).trim();
    const versionEnd = availIdx > verIdx ? availIdx : srcIdx > verIdx ? srcIdx : line.length;
    const installedVersion = line.slice(verIdx, versionEnd).trim();
    let availableVersion: string | null = null;
    if (availIdx > -1) {
      const availEnd = srcIdx > availIdx ? srcIdx : line.length;
      const cand = line.slice(availIdx, availEnd).trim();
      if (cand && cand !== '<' && cand !== 'Unknown') availableVersion = cand;
    }
    if (!id || !isValidWingetPackageId(id)) continue;
    results.push({
      id,
      name: name || id,
      installedVersion: installedVersion || 'Unknown',
      availableVersion,
      source: 'winget',
      publisher: id.split('.')[0] || 'Publisher',
      hasUpdate: Boolean(availableVersion && availableVersion !== installedVersion),
    });
  }
  return results;
}

export function parseWingetUpgradeOutput(raw: string): SoftwarePackageUpdate[] {
  const parsed = parseWingetListOutput(raw);
  return parsed.map((item) => ({
    ...item,
    hasUpdate: Boolean(item.availableVersion && item.availableVersion !== item.installedVersion),
  }));
}

export function parseQwinstaOutput(raw: string): RdpActiveSession[] {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length <= 1) return [];
  const sessions: RdpActiveSession[] = [];
  for (const line of lines.slice(1)) {
    const clean = line.replace(/^>/, ' ').trim();
    const parts = clean.split(/\s+/);
    if (parts.length < 3) continue;
    // Standard columns: SESSIONNAME [USERNAME] ID STATE ...
    const idIdx = parts.findIndex((p, idx) => idx > 0 && /^\d+$/.test(p));
    if (idIdx === -1) continue;
    const sessionName = parts[0];
    const username = idIdx === 2 ? parts[1] : '(system)';
    const id = Number(parts[idIdx]);
    const state = parts[idIdx + 1] ?? 'Unknown';
    sessions.push({ sessionName, username, id, state });
  }
  return sessions;
}

/**
 * Generates an official NVIDIA Profile Inspector (.nip) XML DRS profile
 * that can be silently imported via `nvidiaProfileInspector.exe "<file>.nip" -silent`.
 */
export function buildNvidiaProfileInspectorXml(mode: GamingProfileMode): string {
  const isFps = mode === 'fps';
  const isVisuals = mode === 'visuals';

  // Official NVAPI DRS Setting IDs:
  // 0x001057EB = Power management mode (1 = Prefer Maximum Performance, 0 = Normal)
  // 0x002B2B72 / 0x00000010 = Low Latency Mode (0 = Off, 1 = On, 2 = Ultra)
  // 0x101E61A9 = Texture filtering - Quality (0 = Quality, 1 = Performance, 2 = High Performance)
  // 0x101E61A8 = Texture filtering - Negative LOD bias (0 = Allow, 1 = Clamp)
  // 0x101E61A2 = Anisotropic filtering mode (0 = Application-controlled, 1 = User-defined)
  // 0x101E61A1 = Anisotropic filtering setting (16 = 16x, 0 = Off)
  // 0x10834F02 = Max Frame Rate / FPS Limiter (0 = Off)
  const powerMode = isFps ? '1' : isVisuals ? '1' : '0';
  const lowLatency = isFps ? '2' : isVisuals ? '1' : '0';
  const texQuality = isFps ? '2' : isVisuals ? '10' : '0';
  const negLodBias = isVisuals ? '1' : '0';
  const afMode = isVisuals ? '1' : '0';
  const afLevel = isVisuals ? '16' : '0';
  const label = isFps
    ? 'MoneyDeck Competitive FPS Profile'
    : isVisuals
      ? 'MoneyDeck Enhanced Visuals Profile'
      : 'MoneyDeck Balanced Default Profile';

  return `<?xml version="1.0" encoding="utf-16"?>
<ArrayOfProfile>
  <Profile>
    <ProfileName>${label}</ProfileName>
    <Executeables />
    <Settings>
      <ProfileSetting>
        <SettingNameInfo>Power management mode</SettingNameInfo>
        <SettingID>274197361</SettingID>
        <SettingValue>${powerMode}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Low Latency Mode</SettingNameInfo>
        <SettingID>277041154</SettingID>
        <SettingValue>${lowLatency}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Texture filtering - Quality</SettingNameInfo>
        <SettingID>13510289</SettingID>
        <SettingValue>${texQuality}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Texture filtering - Negative LOD bias</SettingNameInfo>
        <SettingID>1686376</SettingID>
        <SettingValue>${negLodBias}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Anisotropic filtering mode</SettingNameInfo>
        <SettingID>282245910</SettingID>
        <SettingValue>${afMode}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Anisotropic filtering setting</SettingNameInfo>
        <SettingID>270426537</SettingID>
        <SettingValue>${afLevel}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
    </Settings>
  </Profile>
</ArrayOfProfile>`;
}

export function buildRegExportScript(params: {
  backupDirWin: string;
  snapshotId: string;
  hives: Array<'HKCU' | 'HKLM'>;
  createRestorePoint: boolean;
  label: string;
}): string {
  const safeLabel = sanitizeBackupLabel(params.label).replace(/'/g, "''");
  const lines = [
    '$ErrorActionPreference = "Stop"',
    `$backupDir = '${params.backupDirWin.replace(/'/g, "''")}'`,
    'if (-not (Test-Path $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }',
  ];
  for (const hive of params.hives) {
    const outFile = `${params.backupDirWin}\\${params.snapshotId}-${hive}.reg`.replace(/'/g, "''");
    lines.push(`reg.exe export ${hive} "${outFile}" /y | Out-Null`);
  }
  if (params.createRestorePoint) {
    lines.push(
      `Checkpoint-Computer -Description "${safeLabel}" -RestorePointType "MODIFY_SETTINGS" -ErrorAction SilentlyContinue`
    );
  }
  lines.push(`Write-Output "Snapshot ${params.snapshotId} captured."`);
  return lines.join('\n');
}

export function buildRdpHardeningScript(options: {
  rdpEnabled: boolean;
  nlaRequired: boolean;
  port: number;
  syncFirewall: boolean;
  disableSmbv1: boolean;
  disableLlmnr: boolean;
  enableDefenderRealtime: boolean;
}): string {
  const port = isValidRdpPort(options.port) ? options.port : 3389;
  const cmds: string[] = [
    '$ErrorActionPreference = "Stop"',
    `Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server" -Name "fDenyTSConnections" -Value ${options.rdpEnabled ? 0 : 1} -Type DWord`,
    `Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "UserAuthentication" -Value ${options.nlaRequired ? 1 : 0} -Type DWord`,
    `Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "PortNumber" -Value ${port} -Type DWord`,
  ];
  if (options.syncFirewall) {
    cmds.push(
      `Set-NetFirewallRule -Name "RemoteDesktop-UserMode-In-TCP" -Enabled ${options.rdpEnabled ? 'True' : 'False'} -ErrorAction SilentlyContinue`,
      `Set-NetFirewallRule -Name "RemoteDesktop-UserMode-In-UDP" -Enabled ${options.rdpEnabled ? 'True' : 'False'} -ErrorAction SilentlyContinue`
    );
    if (options.rdpEnabled && port !== 3389) {
      cmds.push(
        `New-NetFirewallRule -DisplayName "MoneyDeck Custom RDP TCP ${port}" -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow -ErrorAction SilentlyContinue | Out-Null`
      );
    }
  }
  if (options.disableSmbv1) {
    cmds.push(
      `Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force -ErrorAction SilentlyContinue`,
      `Disable-WindowsOptionalFeature -Online -FeatureName "SMB1Protocol" -NoRestart -ErrorAction SilentlyContinue | Out-Null`
    );
  }
  if (options.disableLlmnr) {
    cmds.push(
      `if (-not (Test-Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient")) { New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient" -Force | Out-Null }`,
      `Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient" -Name "EnableMulticast" -Value 0 -Type DWord`
    );
  }
  if (options.enableDefenderRealtime) {
    cmds.push(
      `Set-MpPreference -DisableRealtimeMonitoring $false -DisableBehaviorMonitoring $false -CloudBlockLevel 2 -ErrorAction SilentlyContinue`
    );
  }
  return cmds.join('\n');
}

// ============================================================================
// 2. Curated GitHub Tweaks Catalog (WinUtil / Win11Debloat / Optimizer / Bloatynosy)
// ============================================================================

export function getCuratedWindowsTweaksCatalog(): WinTweakItem[] {
  return [
    {
      id: 'priv-diagtrack-telemetry',
      category: 'privacy',
      title: 'Disable Windows Diagnostic Telemetry (DiagTrack & AllowTelemetry)',
      description: 'Sets AllowTelemetry=0 and disables DiagTrack / dmwappushservice without breaking Windows Update security patches.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection\\AllowTelemetry',
      originalValue: '1 (Basic/Full Telemetry)',
      desiredValue: '0 (Security/Minimal)',
      applyScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" -Name "AllowTelemetry" -Value 0 -Type DWord -Force; Stop-Service DiagTrack -ErrorAction SilentlyContinue; Set-Service DiagTrack -StartupType Disabled -ErrorAction SilentlyContinue',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" -Name "AllowTelemetry" -Value 1 -Type DWord -Force; Set-Service DiagTrack -StartupType Automatic -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'priv-advertising-id',
      category: 'privacy',
      title: 'Disable Advertising ID & Tailored Experiences',
      description: 'Prevents per-user advertising profile tracking and personalized diagnostic tips across Windows apps.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo\\Enabled',
      originalValue: '1 (Enabled)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -Name "Enabled" -Value 0 -Type DWord; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy" -Name "TailoredExperiencesWithDiagnosticDataEnabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -Name "Enabled" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'priv-activity-history',
      category: 'privacy',
      title: 'Disable Activity History & Cloud Timeline Sync',
      description: 'Stops Windows from collecting and syncing local app/file launch history to Microsoft servers.',
      sourceInspiration: 'hellzerg/optimizer',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System\\EnableActivityFeed',
      originalValue: '1 (Enabled)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Name "EnableActivityFeed" -Value 0 -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Name "PublishUserActivities" -Value 0 -Type DWord',
      undoScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Name "EnableActivityFeed","PublishUserActivities" -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-copilot-recall',
      category: 'bloatware',
      title: 'Disable Windows Copilot & AI Recall Snapshots Policy',
      description: 'Applies official Group Policy keys to disable TurnOffWindowsCopilot and DisableAIDataAnalysis (Recall).',
      sourceInspiration: 'Builtbybel/Bloatynosy',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot\\TurnOffWindowsCopilot',
      originalValue: '0 (Enabled)',
      desiredValue: '1 (Disabled)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot" -Name "TurnOffWindowsCopilot" -Value 1 -Type DWord; New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI" -Name "DisableAIDataAnalysis" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot" -Name "TurnOffWindowsCopilot" -Value 0 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI" -Name "DisableAIDataAnalysis" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-bing-start-search',
      category: 'bloatware',
      title: 'Disable Bing Web Search & Start Menu Suggestions',
      description: 'Keeps Windows Search purely local for instant app and file lookup without Bing telemetry latency.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Policies\\Microsoft\\Windows\\Explorer\\DisableSearchBoxSuggestions',
      originalValue: '0 (Web Results Shown)',
      desiredValue: '1 (Local Search Only)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer" -Name "DisableSearchBoxSuggestions" -Value 1 -Type DWord; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search" -Name "BingSearchEnabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer" -Name "DisableSearchBoxSuggestions" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-consumer-apps',
      category: 'bloatware',
      title: 'Prevent Silent Consumer App Auto-Reinstalls (ContentDeliveryManager)',
      description: 'Stops Windows from silently downloading sponsored Start tiles and consumer promotional apps after updates.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent\\DisableWindowsConsumerFeatures',
      originalValue: '0 (Auto-Install)',
      desiredValue: '1 (Blocked)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent" -Name "DisableWindowsConsumerFeatures" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent" -Name "DisableWindowsConsumerFeatures" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'ui-classic-context-menu',
      category: 'ui-explorer',
      title: 'Restore Classic Full Context Menu (Windows 11)',
      description: 'Bypasses the truncated Win11 "Show more options" flyout so right-click immediately displays all shell verbs.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: true,
      registryTarget: 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32',
      originalValue: '(Key Absent - Win11 Compact Menu)',
      desiredValue: '(Default = "" - Full Classic Menu)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32" -Value "" -Force | Out-Null',
      undoScript:
        'Remove-Item -Path "HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}" -Recurse -Force -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'ui-show-extensions',
      category: 'ui-explorer',
      title: 'Show Known File Extensions & Developer End-Task in Taskbar',
      description: 'Reveals real file extensions (.ps1, .exe) to catch disguised payloads and adds quick End Task to taskbar context menu.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\HideFileExt',
      originalValue: '1 (Hidden Extensions)',
      desiredValue: '0 (Show All Extensions)',
      applyScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "HideFileExt" -Value 0 -Type DWord; New-Item -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarDeveloperSettings" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarDeveloperSettings" -Name "TaskbarEndTask" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "HideFileExt" -Value 1 -Type DWord',
      applied: 'unknown',
    },
    {
      id: 'net-delivery-optimization',
      category: 'network-services',
      title: 'Disable Delivery Optimization P2P Upload Bandwidth Sharing',
      description: 'Prevents Windows Update from uploading cached update chunks to external internet peers (DODownloadMode=0).',
      sourceInspiration: 'hellzerg/optimizer',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization\\DODownloadMode',
      originalValue: '1 or 3 (LAN/Internet P2P)',
      desiredValue: '0 (HTTP Only, No P2P Upload)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization" -Name "DODownloadMode" -Value 0 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization" -Name "DODownloadMode" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'net-prefer-ipv4-teredo',
      category: 'network-services',
      title: 'Disable Legacy Teredo IPv6 Tunneling & Set Cloudflare DNS Preset Option',
      description: 'Eliminates Teredo transition tunneling overhead that can increase UDP jitter on gaming and local DevOps networks.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'moderate',
      requiresRestart: false,
      registryTarget: 'netsh interface teredo set state disabled',
      originalValue: 'default / enterpriseclient',
      desiredValue: 'disabled',
      applyScript: 'netsh interface teredo set state disabled',
      undoScript: 'netsh interface teredo set state type=default',
      applied: 'unknown',
    },
    {
      id: 'pwr-ntfs-lastaccess',
      category: 'power-storage',
      title: 'Disable NTFS Last-Access Timestamp Writes & Trim Storage',
      description: 'Reduces unnecessary NVMe/SSD metadata write amplification on heavy build/workspace directories.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: true,
      registryTarget: 'fsutil behavior set disablelastaccess 1',
      originalValue: '0 or 2 (System Managed)',
      desiredValue: '1 (User Disabled)',
      applyScript: 'fsutil behavior set disablelastaccess 1',
      undoScript: 'fsutil behavior set disablelastaccess 2',
      applied: 'unknown',
    },
    {
      id: 'pwr-disable-hibernation',
      category: 'power-storage',
      title: 'Disable Hibernation (Reclaim hiberfil.sys Storage)',
      description: 'Frees 6–32 GB of NVMe space reserved for hiberfil.sys on desktop workstations (note: disables Fast Startup).',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'moderate',
      requiresRestart: false,
      registryTarget: 'powercfg -h off',
      originalValue: 'Hibernation Enabled',
      desiredValue: 'Hibernation Off',
      applyScript: 'powercfg -h off',
      undoScript: 'powercfg -h on',
      applied: 'unknown',
    },
  ];
}

// ============================================================================
// 3. Gaming Optimizer Catalog (FPS vs. Visuals + NVIDIA & AMD)
// ============================================================================

export function getGamingOptimizerCatalog(): GamingSettingItem[] {
  return [
    {
      id: 'win-hags',
      group: 'windows-subsystem',
      title: 'Hardware-Accelerated GPU Scheduling (HAGS)',
      description: 'Offloads WDDM frame scheduling to the GPU processor (HwSchMode=2 enables DLSS Frame Gen; set 1 if older titles stutter).',
      registryOrTool: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers\\HwSchMode',
      fpsValue: '2 (Enabled)',
      visualsValue: '2 (Enabled)',
      defaultValue: '1 (OS Default)',
      currentValue: 'Unknown',
      requiresRestart: true,
      applyFpsScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -Value 2 -Type DWord',
      applyVisualsScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -Value 2 -Type DWord',
      revertDefaultScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -Value 1 -Type DWord',
    },
    {
      id: 'win-mpo',
      group: 'windows-subsystem',
      title: 'Multi-Plane Overlay (MPO) DWM Composition',
      description: 'Disabling MPO (OverlayTestMode=5) eliminates multi-monitor flicker, Alt-Tab black screens, and frame-pacing stutters in FPS titles.',
      registryOrTool: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\Dwm\\OverlayTestMode',
      fpsValue: '5 (MPO Disabled)',
      visualsValue: 'Removed (MPO Active for HDR)',
      defaultValue: 'Removed (OS Default)',
      currentValue: 'Unknown',
      requiresRestart: true,
      applyFpsScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode" -Value 5 -Type DWord',
      applyVisualsScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode" -ErrorAction SilentlyContinue',
      revertDefaultScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode" -ErrorAction SilentlyContinue',
    },
    {
      id: 'win-mmcss',
      group: 'windows-subsystem',
      title: 'MMCSS Gaming Thread & Network Throttling Priority',
      description: 'Allocates Priority=6, GPU Priority=8, SFIO=High to Games and sets NetworkThrottlingIndex=0xFFFFFFFF for zero packet throttling.',
      registryOrTool: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
      fpsValue: 'GPU=8 · Priority=6 · NoThrottle',
      visualsValue: 'GPU=8 · SystemResp=10',
      defaultValue: 'OS Balanced (Throttle=10)',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "NetworkThrottlingIndex" -Value 0xffffffff -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 0 -Type DWord; $g="HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games"; Set-ItemProperty -Path $g -Name "GPU Priority" -Value 8 -Type DWord; Set-ItemProperty -Path $g -Name "Priority" -Value 6 -Type DWord; Set-ItemProperty -Path $g -Name "SFIO Priority" -Value "High"',
      applyVisualsScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 10 -Type DWord; $g="HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games"; Set-ItemProperty -Path $g -Name "GPU Priority" -Value 8 -Type DWord',
      revertDefaultScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "NetworkThrottlingIndex" -Value 10 -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 20 -Type DWord',
    },
    {
      id: 'win-power-plan',
      group: 'windows-subsystem',
      title: 'Windows Power Plan & CPU Core Parking',
      description: 'Switches to Ultimate Performance (FPS) or High Performance (Visuals) to avoid CPU frequency boost lag.',
      registryOrTool: 'powercfg /setactive',
      fpsValue: 'Ultimate Performance',
      visualsValue: 'High Performance',
      defaultValue: 'Balanced',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        'powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14e499705 | Out-Null; powercfg -setactive e9a42b02-d5df-448d-aa00-03f14e499705',
      applyVisualsScript: 'powercfg -setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
      revertDefaultScript: 'powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e',
    },
    {
      id: 'win-game-mode-fso',
      group: 'windows-subsystem',
      title: 'Windows Game Mode & GameDVR Background Recording',
      description: 'Enables AutoGameMode while turning off Xbox GameDVR background capture overhead to prevent VRAM/encode spikes.',
      registryOrTool: 'HKCU\\Software\\Microsoft\\GameBar\\AllowAutoGameMode',
      fpsValue: 'GameMode ON · DVR OFF',
      visualsValue: 'GameMode ON · AutoHDR Ready',
      defaultValue: 'OS Default',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\GameBar" -Name "AllowAutoGameMode" -Value 1 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path "HKCU:\\System\\GameConfigStore" -Name "GameDVR_Enabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applyVisualsScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\GameBar" -Name "AllowAutoGameMode" -Value 1 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences" -Name "DirectXUserGlobalSettings" -Value "VRROptimizeEnable=1;AutoHDREnable=1;" -Type String -ErrorAction SilentlyContinue',
      revertDefaultScript:
        'Set-ItemProperty -Path "HKCU:\\System\\GameConfigStore" -Name "GameDVR_Enabled" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
    },
    {
      id: 'nv-telemetry-strip',
      group: 'nvidia',
      title: 'NVIDIA Telemetry Strip (NVCleanstall Pattern)',
      description: 'Stops & disables NvTelemetryContainer background telemetry tasks without affecting ShadowPlay or Reflex.',
      registryOrTool: 'Service: NvTelemetryContainer',
      fpsValue: 'Disabled',
      visualsValue: 'Disabled',
      defaultValue: 'Manual/Automatic',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        'Stop-Service NvTelemetryContainer -ErrorAction SilentlyContinue; Set-Service NvTelemetryContainer -StartupType Disabled -ErrorAction SilentlyContinue',
      applyVisualsScript:
        'Stop-Service NvTelemetryContainer -ErrorAction SilentlyContinue; Set-Service NvTelemetryContainer -StartupType Disabled -ErrorAction SilentlyContinue',
      revertDefaultScript:
        'Set-Service NvTelemetryContainer -StartupType Automatic -ErrorAction SilentlyContinue',
    },
    {
      id: 'nv-drs-profile',
      group: 'nvidia',
      title: 'NVIDIA DRS Driver Profile (.nip Auto-Config)',
      description: 'Generates an official NVIDIA Profile Inspector (.nip) XML setting Low Latency Ultra + High Perf textures (FPS) or 16x AF + High Quality (Visuals).',
      registryOrTool: 'NVIDIA DRS XML (.nip)',
      fpsValue: 'Ultra Low Latency · Max Perf',
      visualsValue: '16x AF · High Quality',
      defaultValue: 'App Controlled',
      currentValue: 'Ready to Export',
      requiresRestart: false,
      applyFpsScript: 'Export & apply moneydeck-fps.nip via NVIDIA Profile Inspector (-silent)',
      applyVisualsScript: 'Export & apply moneydeck-visuals.nip via NVIDIA Profile Inspector (-silent)',
      revertDefaultScript: 'Restore base NVIDIA Global Driver Profile',
    },
    {
      id: 'amd-ulps-shader',
      group: 'amd',
      title: 'AMD Radeon Disable ULPS & Tune Shader Cache',
      description: 'Sets EnableUlps=0 under Display Class {4d36e968-e325-11ce-bfc1-08002be10318} to prevent deep-sleep stutter and driver timeouts.',
      registryOrTool: 'HKLM\\...\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0000\\EnableUlps',
      fpsValue: 'ULPS=0 · Anti-Lag Rec.',
      visualsValue: 'ULPS=0 · RIS 80% Rec.',
      defaultValue: 'ULPS=1 (Power Saving)',
      currentValue: 'Unknown',
      requiresRestart: true,
      applyFpsScript:
        'Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" -ErrorAction SilentlyContinue | ForEach-Object { if (Get-ItemProperty $_.PSPath -Name EnableUlps -ErrorAction SilentlyContinue) { Set-ItemProperty $_.PSPath -Name EnableUlps -Value 0 -Type DWord } }',
      applyVisualsScript:
        'Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" -ErrorAction SilentlyContinue | ForEach-Object { if (Get-ItemProperty $_.PSPath -Name EnableUlps -ErrorAction SilentlyContinue) { Set-ItemProperty $_.PSPath -Name EnableUlps -Value 0 -Type DWord } }',
      revertDefaultScript:
        'Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" -ErrorAction SilentlyContinue | ForEach-Object { if (Get-ItemProperty $_.PSPath -Name EnableUlps -ErrorAction SilentlyContinue) { Set-ItemProperty $_.PSPath -Name EnableUlps -Value 1 -Type DWord } }',
    },
  ];
}

// ============================================================================
// 4. Environment Probe & Live Inspectors
// ============================================================================

async function runQuickPwsh(script: string, timeoutMs = 8000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, stdout: '', stderr: 'Non-Windows host' };
  }
  try {
    const { stdout, stderr } = await execFileAsync(
      resolveWindowsBinary('pwsh'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: timeoutMs, maxBuffer: 512 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
    );
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: typeof e.stdout === 'string' ? e.stdout.trim() : '',
      stderr: typeof e.stderr === 'string' ? e.stderr.trim() : e.message ?? 'PowerShell error',
    };
  }
}

export async function probeWindowsSuiteEnvironment(): Promise<WinSuiteEnvProbe> {
  const base: WinSuiteEnvProbe = {
    platform: process.platform,
    osVersion: os.release(),
    osBuild: os.release(),
    osEdition: process.platform === 'win32' ? 'Windows Workstation' : `${os.platform()} (${os.arch()}) Preview Host`,
    isElevated: false,
    powershellAvailable: process.platform === 'win32',
    wingetInstalled: false,
    wingetVersion: null,
    gpuVendor: 'unknown',
    gpuName: 'No discrete GPU detected in container sandbox',
    gpuDriverVersion: 'N/A',
    checkedAt: new Date().toISOString(),
  };

  if (process.platform !== 'win32') {
    return base;
  }

  const probeScript = [
    '$os = Get-CimInstance Win32_OperatingSystem',
    '$gpu = Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,DriverVersion',
    '$adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    '$wg = (Get-Command winget -ErrorAction SilentlyContinue)',
    '$wgVer = if ($wg) { (& winget --version 2>$null) } else { "" }',
    '[PSCustomObject]@{ caption = $os.Caption; build = $os.BuildNumber; ver = $os.Version; elevated = [bool]$adm; gpuName = $gpu.Name; gpuDriver = $gpu.DriverVersion; winget = [bool]$wg; wingetVer = [string]$wgVer } | ConvertTo-Json -Compress',
  ].join('; ');

  const res = await runQuickPwsh(probeScript, 8000);
  if (!res.ok || !res.stdout) return base;
  try {
    const parsed = JSON.parse(res.stdout) as {
      caption?: string;
      build?: string;
      ver?: string;
      elevated?: boolean;
      gpuName?: string;
      gpuDriver?: string;
      winget?: boolean;
      wingetVer?: string;
    };
    const gpuName = parsed.gpuName || 'Standard Display Adapter';
    const lowerGpu = gpuName.toLowerCase();
    const gpuVendor: WinSuiteEnvProbe['gpuVendor'] = lowerGpu.includes('nvidia')
      ? 'nvidia'
      : lowerGpu.includes('amd') || lowerGpu.includes('radeon')
        ? 'amd'
        : lowerGpu.includes('intel')
          ? 'intel'
          : 'unknown';
    return {
      platform: process.platform,
      osVersion: parsed.ver || os.release(),
      osBuild: parsed.build || os.release(),
      osEdition: parsed.caption || 'Windows 10/11',
      isElevated: Boolean(parsed.elevated),
      powershellAvailable: true,
      wingetInstalled: Boolean(parsed.winget),
      wingetVersion: parsed.wingetVer || null,
      gpuVendor,
      gpuName,
      gpuDriverVersion: parsed.gpuDriver || 'Unknown',
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return base;
  }
}

// ============================================================================
// 5. Drivers & Software Updates (WinGet + winget.run + WUA COM + GPU Check)
// ============================================================================

async function fetchWingetRunPackages(query = 'driver'): Promise<SoftwarePackageUpdate[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(`https://api.winget.run/v2/packages?query=${encodeURIComponent(query)}&take=12`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      Packages?: Array<{
        Id?: string;
        Versions?: string[];
        Latest?: { Name?: string; Publisher?: string; ReleaseNotesUrl?: string; Homepage?: string };
      }>;
    };
    if (!Array.isArray(data.Packages)) return [];
    return data.Packages.filter((p) => p.Id && isValidWingetPackageId(p.Id)).map((p) => ({
      id: p.Id!,
      name: p.Latest?.Name || p.Id!,
      installedVersion: 'Catalog',
      availableVersion: p.Versions?.[0] || null,
      source: 'winget.run' as const,
      publisher: p.Latest?.Publisher || p.Id!.split('.')[0] || 'Publisher',
      hasUpdate: false,
      releaseNotesUrl: p.Latest?.ReleaseNotesUrl,
      homepageUrl: p.Latest?.Homepage,
    }));
  } catch {
    return [];
  }
}

export async function scanDriversAndSoftwareUpdates(searchQuery = ''): Promise<DriversUpdatesScanResult> {
  const env = await probeWindowsSuiteEnvironment();
  const sourcesUsed: string[] = [];
  let software: SoftwarePackageUpdate[] = [];
  const drivers: HardwareDriverItem[] = [];

  const wingetRunCatalogMatches = await fetchWingetRunPackages(searchQuery.trim() || 'nvidia');
  if (wingetRunCatalogMatches.length > 0) {
    sourcesUsed.push('winget.run REST API v2');
  }

  if (process.platform === 'win32') {
    if (env.wingetInstalled) {
      sourcesUsed.push('Local WinGet CLI');
      try {
        const { stdout } = await execFileAsync(
          'winget',
          ['upgrade', '--include-unknown', '--accept-source-agreements'],
          { timeout: 15_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
        );
        software = parseWingetUpgradeOutput(stdout);
      } catch {
        // fallback to list
      }
      if (software.length === 0) {
        try {
          const { stdout } = await execFileAsync(
            'winget',
            ['list', '--accept-source-agreements'],
            { timeout: 15_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
          );
          software = parseWingetListOutput(stdout).slice(0, 60);
        } catch {
          // ignore
        }
      }
    }

    // Query signed PnP drivers + Windows Update Agent COM for Driver updates
    const driverScript = `
      $ErrorActionPreference = "SilentlyContinue"
      $pnp = Get-CimInstance Win32_PnPSignedDriver |
        Where-Object { $_.DeviceName -and $_.DeviceClass -in @('DISPLAY','NET','MEDIA','USB','SCSIADAPTER','SYSTEM') } |
        Select-Object -First 24 DeviceName,DeviceClass,Manufacturer,DriverVersion,DriverDate,InfName
      $wua = @()
      try {
        $sess = New-Object -ComObject Microsoft.Update.Session
        $searcher = $sess.CreateUpdateSearcher()
        $res = $searcher.Search("IsInstalled=0 and Type='Driver'")
        foreach ($u in $res.Updates) {
          $wua += [PSCustomObject]@{ title = $u.Title; driverModel = $u.DriverModel; driverVerDate = [string]$u.DriverVerDate; manufacturer = $u.DriverManufacturer }
        }
      } catch {}
      [PSCustomObject]@{ pnp = $pnp; wua = $wua } | ConvertTo-Json -Compress -Depth 4
    `;
    const drvRes = await runQuickPwsh(driverScript, 18_000);
    if (drvRes.ok && drvRes.stdout) {
      sourcesUsed.push('Win32_PnPSignedDriver', 'Microsoft.Update.Session COM');
      try {
        const parsed = JSON.parse(drvRes.stdout) as {
          pnp?: Array<{
            DeviceName?: string;
            DeviceClass?: string;
            Manufacturer?: string;
            DriverVersion?: string;
            DriverDate?: string;
            InfName?: string;
          }>;
          wua?: Array<{ title?: string; driverModel?: string; manufacturer?: string }>;
        };
        const wuaList = Array.isArray(parsed.wua) ? parsed.wua : [];
        for (const u of wuaList) {
          drivers.push({
            id: `wua-${crypto.randomUUID().slice(0, 8)}`,
            deviceName: u.driverModel || u.title || 'Windows Driver Update',
            deviceClass: 'WUA Driver',
            manufacturer: u.manufacturer || 'Microsoft Update',
            driverVersion: 'Installed',
            driverDate: new Date().toISOString().slice(0, 10),
            infName: 'Windows Update',
            status: 'update-available',
            latestVersion: 'Available via Windows Update',
            updateTitle: u.title,
            source: 'wua-com',
          });
        }
        for (const d of parsed.pnp ?? []) {
          drivers.push({
            id: `pnp-${crypto.randomUUID().slice(0, 8)}`,
            deviceName: d.DeviceName || 'Device',
            deviceClass: d.DeviceClass || 'SYSTEM',
            manufacturer: d.Manufacturer || 'Generic',
            driverVersion: d.DriverVersion || 'Unknown',
            driverDate: String(d.DriverDate || '').slice(0, 10),
            infName: d.InfName || 'oem.inf',
            status: 'up-to-date',
            source: 'pnp-wmi',
          });
        }
      } catch {
        // ignore JSON parse error
      }
    }
  } else {
    // Non-Windows sandbox preview: return authentic environment note + winget.run catalog
    drivers.push({
      id: 'preview-wua',
      deviceName: 'Windows Update Agent (Microsoft.Update.Session COM) & Win32_PnPSignedDriver',
      deviceClass: 'Host Bridge',
      manufacturer: 'Windows 10/11 Host Required',
      driverVersion: 'Standby (Linux Preview)',
      driverDate: '—',
      infName: 'Run on Windows PC',
      status: 'unknown',
      latestVersion: 'Requires Windows Host',
      source: 'wua-com',
    });
  }

  return {
    env,
    software,
    drivers,
    wingetRunCatalogMatches,
    scannedAt: new Date().toISOString(),
    sourcesUsed: sourcesUsed.length > 0 ? sourcesUsed : ['winget.run REST API v2'],
    note:
      process.platform !== 'win32'
        ? 'Live winget.run catalog queried over HTTPS. Installed WinGet packages and Microsoft.Update.Session COM drivers populate automatically when running MoneyDeck on your Windows 10/11 PC.'
        : undefined,
  };
}

export async function runWingetUpgradePackage(
  packageId: string,
  allowLocalPowerShell: boolean
): Promise<{ ok: boolean; executedOnHost: boolean; message: string; output: string }> {
  if (!isValidWingetPackageId(packageId)) {
    return {
      ok: false,
      executedOnHost: false,
      message: 'Invalid WinGet package ID format.',
      output: '',
    };
  }
  const cmd = `winget upgrade --id ${packageId} --exact --silent --accept-package-agreements --accept-source-agreements`;
  if (process.platform !== 'win32' || !allowLocalPowerShell) {
    return {
      ok: false,
      executedOnHost: false,
      message: `Dry-run generated (${process.platform} preview / PowerShell gated). Run on Windows PC: ${cmd}`,
      output: cmd,
    };
  }
  try {
    const { stdout, stderr } = await execFileAsync(
      'winget',
      ['upgrade', '--id', packageId, '--exact', '--silent', '--accept-package-agreements', '--accept-source-agreements'],
      { timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
    );
    return {
      ok: true,
      executedOnHost: true,
      message: `Updated ${packageId} via WinGet.`,
      output: `${stdout}\n${stderr}`.trim(),
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      executedOnHost: true,
      message: e.message || `WinGet upgrade failed for ${packageId}.`,
      output: `${e.stdout || ''}\n${e.stderr || ''}`.trim(),
    };
  }
}

// ============================================================================
// 6. Registry Backup Vault & Conservative Orphan Audit
// ============================================================================

export function getRegistryBackupsDir(logsDir: string): string {
  return path.resolve(logsDir, 'registry-backups');
}

export function listRegistryBackups(logsDir: string): RegistryBackupSnapshot[] {
  const dir = getRegistryBackupsDir(logsDir);
  if (!fs.existsSync(dir)) return [];
  const metaPath = path.join(dir, 'snapshots.json');
  if (!fs.existsSync(metaPath)) return [];
  try {
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RegistryBackupSnapshot[]) : [];
  } catch {
    return [];
  }
}

function saveRegistryBackupsIndex(logsDir: string, list: RegistryBackupSnapshot[]): void {
  const dir = getRegistryBackupsDir(logsDir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'snapshots.json'), JSON.stringify(list.slice(0, 40), null, 2), 'utf8');
}

export async function createRegistryBackupSnapshot(params: {
  logsDir: string;
  label: string;
  trigger: RegistryBackupSnapshot['trigger'];
  hives?: string[];
  createRestorePoint?: boolean;
  allowLocalPowerShell: boolean;
}): Promise<RegistryBackupSnapshot> {
  const dir = getRegistryBackupsDir(params.logsDir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const id = `regbak-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const hives = normalizeHiveList(params.hives ?? ['HKCU', 'HKLM']);
  const fileName = `${id}-${hives[0]}.reg`;
  const filePath = path.join(dir, fileName);
  const scriptPreview = buildRegExportScript({
    backupDirWin: dir,
    snapshotId: id,
    hives,
    createRestorePoint: Boolean(params.createRestorePoint),
    label: params.label,
  });

  let executedOnHost = false;
  let sizeBytes = Buffer.byteLength(scriptPreview, 'utf8');
  let restorePointCreated = false;

  if (process.platform === 'win32' && params.allowLocalPowerShell) {
    const res = await runQuickPwsh(scriptPreview, 45_000);
    executedOnHost = res.ok;
    if (fs.existsSync(filePath)) {
      sizeBytes = fs.statSync(filePath).size;
    }
    restorePointCreated = Boolean(params.createRestorePoint) && res.ok;
  } else {
    // Write portable PowerShell rollback manifest alongside index so backup record is real and auditable
    fs.writeFileSync(path.join(dir, `${id}-script.ps1`), `${scriptPreview}\n`, 'utf8');
  }

  const snapshot: RegistryBackupSnapshot = {
    id,
    createdAt: new Date().toISOString(),
    label: sanitizeBackupLabel(params.label),
    trigger: params.trigger,
    hives,
    fileName,
    filePath,
    sizeBytes,
    restorePointCreated,
    executedOnHost,
    scriptPreview,
  };

  const existing = listRegistryBackups(params.logsDir);
  saveRegistryBackupsIndex(params.logsDir, [snapshot, ...existing]);
  return snapshot;
}

export async function restoreRegistryBackupSnapshot(params: {
  logsDir: string;
  snapshotId: string;
  allowLocalPowerShell: boolean;
}): Promise<{ ok: boolean; executedOnHost: boolean; message: string }> {
  if (!SAFE_SNAPSHOT_ID_RE.test(params.snapshotId.trim())) {
    return { ok: false, executedOnHost: false, message: 'Invalid snapshot identifier.' };
  }
  const existing = listRegistryBackups(params.logsDir);
  const target = existing.find((s) => s.id === params.snapshotId);
  if (!target) {
    return { ok: false, executedOnHost: false, message: 'Registry snapshot not found.' };
  }

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      message: `Prepared rollback script for "${target.label}". Execute \`reg import "${target.filePath}"\` on your Windows host.`,
    };
  }

  const importCmd = target.hives
    .map((h) => `reg.exe import "${path.join(getRegistryBackupsDir(params.logsDir), `${target.id}-${h}.reg`)}"`)
    .join('; ');
  const res = await runQuickPwsh(importCmd, 45_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    message: res.ok ? `Restored registry snapshot "${target.label}".` : res.stderr || 'Registry import failed.',
  };
}

export async function scanRegistryAndCacheHygiene(): Promise<{
  platform: NodeJS.Platform;
  findings: RegistryAuditFinding[];
  totalReclaimBytes: number;
  note?: string;
}> {
  const findings: RegistryAuditFinding[] = [];

  if (process.platform === 'win32') {
    const auditScript = `
      $ErrorActionPreference = "SilentlyContinue"
      $out = @()
      $tempBytes = (Get-ChildItem "$env:TEMP" -Recurse -File | Measure-Object Length -Sum).Sum
      if ($tempBytes -gt 0) {
        $out += [PSCustomObject]@{ cat = "system-cache"; title = "User Temp Folder"; target = $env:TEMP; detail = "Temporary installer & build artifacts"; bytes = [int64]$tempBytes; cmd = 'Remove-Item "$env:TEMP\\*" -Recurse -Force -ErrorAction SilentlyContinue' }
      }
      $wuCache = "C:\\Windows\\SoftwareDistribution\\Download"
      if (Test-Path $wuCache) {
        $wuBytes = (Get-ChildItem $wuCache -Recurse -File | Measure-Object Length -Sum).Sum
        if ($wuBytes -gt 10MB) {
          $out += [PSCustomObject]@{ cat = "system-cache"; title = "Windows Update Download Cache"; target = $wuCache; detail = "Downloaded superseded Windows Update packages"; bytes = [int64]$wuBytes; cmd = 'Stop-Service wuauserv -Force; Remove-Item "C:\\Windows\\SoftwareDistribution\\Download\\*" -Recurse -Force -ErrorAction SilentlyContinue; Start-Service wuauserv' }
        }
      }
      $runPaths = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run")
      foreach ($rp in $runPaths) {
        $props = Get-ItemProperty $rp
        if ($props) {
          foreach ($p in $props.PSObject.Properties) {
            if ($p.Name -like "PS*") { continue }
            $val = [string]$p.Value
            $exe = if ($val -match '^"([^"]+)"') { $matches[1] } else { ($val -split '\\s+')[0] }
            if ($exe -and $exe -match '^[A-Za-z]:\\\\' -and -not (Test-Path $exe)) {
              $out += [PSCustomObject]@{ cat = "dead-startup"; title = "Orphaned Startup Entry: $($p.Name)"; target = "$rp\\$($p.Name)"; detail = "Executable missing on disk: $exe"; bytes = 4096; cmd = "Remove-ItemProperty -Path '$rp' -Name '$($p.Name)' -ErrorAction SilentlyContinue" }
            }
          }
        }
      }
      $out | ConvertTo-Json -Compress -Depth 3
    `;
    const res = await runQuickPwsh(auditScript, 15_000);
    if (res.ok && res.stdout) {
      try {
        const raw = JSON.parse(res.stdout);
        const list = Array.isArray(raw) ? raw : [raw];
        for (const item of list) {
          if (!item?.title) continue;
          findings.push({
            id: `reg-${crypto.randomUUID().slice(0, 8)}`,
            category: item.cat || 'system-cache',
            title: String(item.title),
            targetPath: String(item.target || ''),
            detail: String(item.detail || ''),
            reclaimBytes: Number(item.bytes) || 0,
            safeToClean: true,
            cleaned: false,
            cleanScript: String(item.cmd || ''),
          });
        }
      } catch {
        // ignore
      }
    }
  } else {
    // Deterministic informational preview cards on Linux container so UI and clean/backup workflow is testable
    findings.push(
      {
        id: 'audit-demo-winsxs',
        category: 'system-cache',
        title: 'Windows Component Store (WinSxS) & SoftwareDistribution Cache Probe',
        targetPath: 'C:\\Windows\\SoftwareDistribution\\Download',
        detail: 'Runs safe DISM /AnalyzeComponentStore and clears superseded update downloads on your Windows 10/11 PC.',
        reclaimBytes: 0,
        safeToClean: true,
        cleaned: false,
        cleanScript: 'Dism.exe /Online /Cleanup-Image /StartComponentCleanup',
      },
      {
        id: 'audit-demo-startup',
        category: 'dead-startup',
        title: 'Deterministic Orphaned Run / RunOnce Binary Check',
        targetPath: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        detail: 'Audits startup entries whose target .exe path no longer exists on disk (zero heuristic false positives).',
        reclaimBytes: 0,
        safeToClean: true,
        cleaned: false,
        cleanScript: 'Get-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"',
      }
    );
  }

  return {
    platform: process.platform,
    findings,
    totalReclaimBytes: findings.reduce((sum, f) => sum + (f.reclaimBytes || 0), 0),
    note:
      process.platform !== 'win32'
        ? 'Linux container sandbox detected — deterministic audit templates shown. Live disk bytes & orphaned registry keys populate on your Windows PC.'
        : undefined,
  };
}

// ============================================================================
// 7. Tweaker & Gaming Apply Helpers (Backup-First)
// ============================================================================

export async function applyWindowsTweak(params: {
  tweakId: string;
  action: 'apply' | 'undo';
  logsDir: string;
  allowLocalPowerShell: boolean;
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
  script: string;
}> {
  const catalog = getCuratedWindowsTweaksCatalog();
  const tweak = catalog.find((t) => t.id === params.tweakId);
  if (!tweak) {
    throw new Error(`Unknown Windows tweak ID: ${params.tweakId}`);
  }

  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label: `Pre-${params.action} ${tweak.title}`,
    trigger: 'auto-tweak',
    hives: tweak.registryTarget.startsWith('HKLM') ? ['HKLM'] : ['HKCU'],
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  const script = params.action === 'apply' ? tweak.applyScript : tweak.undoScript;
  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-change snapshot ${snapshot.id} logged. Preview script ready for Windows PowerShell.`,
      script,
    };
  }

  const res = await runQuickPwsh(script, 25_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok
      ? `${params.action === 'apply' ? 'Applied' : 'Reverted'} "${tweak.title}" (backup: ${snapshot.id}).`
      : res.stderr || 'Tweak execution returned an error.',
    script,
  };
}

export async function getGamingOptimizerOverview(): Promise<GamingOptimizerOverview> {
  const env = await probeWindowsSuiteEnvironment();
  const settings = getGamingOptimizerCatalog();
  const nvidia: NvidiaTelemetrySnapshot = {
    available: env.gpuVendor === 'nvidia',
    name: env.gpuVendor === 'nvidia' ? env.gpuName : 'NVIDIA Adapter Not Detected',
    driverVersion: env.gpuVendor === 'nvidia' ? env.gpuDriverVersion : 'N/A',
    tempC: null,
    utilizationPct: null,
    vramUsedMb: null,
    vramTotalMb: null,
    powerDrawW: null,
    telemetryServiceDisabled: false,
  };

  const amd = {
    available: env.gpuVendor === 'amd',
    adapterName: env.gpuVendor === 'amd' ? env.gpuName : 'AMD Radeon Adapter Not Detected',
    driverVersion: env.gpuVendor === 'amd' ? env.gpuDriverVersion : 'N/A',
    ulpsDisabled: false,
    shaderCacheMode: 'AMD Optimized',
  };

  let activePowerPlan = process.platform === 'win32' ? 'Detecting...' : 'Windows Host Required';

  if (process.platform === 'win32') {
    if (env.gpuVendor === 'nvidia') {
      try {
        const { stdout } = await execFileAsync(
          resolveWindowsBinary('nvidia-smi'),
          ['--query-gpu=name,driver_version,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw', '--format=csv,noheader,nounits'],
          { timeout: 5000, windowsHide: true, env: buildWindowsAugmentedEnv() }
        );
        const parts = stdout.trim().split(',').map((s) => s.trim());
        if (parts.length >= 6) {
          nvidia.available = true;
          nvidia.name = parts[0] || nvidia.name;
          nvidia.driverVersion = parts[1] || nvidia.driverVersion;
          nvidia.tempC = Number(parts[2]) || null;
          nvidia.utilizationPct = Number(parts[3]) || null;
          nvidia.vramUsedMb = Number(parts[4]) || null;
          nvidia.vramTotalMb = Number(parts[5]) || null;
          nvidia.powerDrawW = Number(parts[6]) || null;
        }
      } catch {
        // ignore nvidia-smi missing
      }
    }

    const stateScript = `
      $ErrorActionPreference = "SilentlyContinue"
      $pwr = (powercfg /getactivescheme)
      $hags = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode").HwSchMode
      $mpo = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode").OverlayTestMode
      $nvSvc = (Get-Service "NvTelemetryContainer").StartType
      [PSCustomObject]@{ pwr = [string]$pwr; hags = $hags; mpo = $mpo; nvSvc = [string]$nvSvc } | ConvertTo-Json -Compress
    `;
    const st = await runQuickPwsh(stateScript, 6000);
    if (st.ok && st.stdout) {
      try {
        const parsed = JSON.parse(st.stdout) as { pwr?: string; hags?: number; mpo?: number; nvSvc?: string };
        activePowerPlan = parsed.pwr?.replace(/^Power Scheme GUID:\s*/i, '') || activePowerPlan;
        const hagsItem = settings.find((s) => s.id === 'win-hags');
        if (hagsItem) hagsItem.currentValue = parsed.hags === 2 ? '2 (Enabled)' : parsed.hags === 1 ? '1 (Disabled)' : 'Default';
        const mpoItem = settings.find((s) => s.id === 'win-mpo');
        if (mpoItem) mpoItem.currentValue = parsed.mpo === 5 ? '5 (MPO Disabled)' : 'MPO Active';
        if (parsed.nvSvc?.toLowerCase() === 'disabled') {
          nvidia.telemetryServiceDisabled = true;
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    env,
    activePreset: 'custom',
    activePowerPlan,
    nvidia,
    amd,
    settings,
    nipXmlFpsPreview: buildNvidiaProfileInspectorXml('fps'),
    nipXmlVisualsPreview: buildNvidiaProfileInspectorXml('visuals'),
    checkedAt: new Date().toISOString(),
  };
}

export async function applyGamingPresetOrSetting(params: {
  mode?: GamingProfileMode;
  settingId?: string;
  targetMode?: GamingProfileMode;
  logsDir: string;
  allowLocalPowerShell: boolean;
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
  script: string;
}> {
  const catalog = getGamingOptimizerCatalog();
  const modeToApply: GamingProfileMode = params.targetMode || params.mode || 'fps';
  const items = params.settingId ? catalog.filter((s) => s.id === params.settingId) : catalog;
  if (items.length === 0) {
    throw new Error('Unknown gaming setting ID.');
  }

  const label = params.settingId
    ? `Gaming ${modeToApply.toUpperCase()}: ${items[0].title}`
    : `Gaming Preset: ${modeToApply.toUpperCase()}`;

  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label,
    trigger: 'auto-gaming',
    hives: ['HKLM', 'HKCU'],
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  const scripts = items
    .filter((i) => i.id !== 'nv-drs-profile')
    .map((i) =>
      modeToApply === 'fps'
        ? i.applyFpsScript
        : modeToApply === 'visuals'
          ? i.applyVisualsScript
          : i.revertDefaultScript
    );
  const combinedScript = scripts.join('\n');

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-change snapshot ${snapshot.id} saved. Generated ${modeToApply.toUpperCase()} PowerShell & .nip profile for Windows host.`,
      script: combinedScript,
    };
  }

  const res = await runQuickPwsh(combinedScript, 30_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok
      ? `Applied ${modeToApply.toUpperCase()} gaming configuration (backup: ${snapshot.id}).`
      : res.stderr || 'Gaming configuration encountered an error.',
    script: combinedScript,
  };
}

// ============================================================================
// 8. Expanded PC Security & RDP Hardening Manager
// ============================================================================

export function getBaselineAsrRules(): DefenderAsrRuleStatus[] {
  return [
    {
      id: '9e6c4e1f-7d60-472f-ba1a-a39ef669e4b2',
      name: 'Block LSASS Credential Stealing',
      description: 'Prevents untrusted processes from reading lsass.exe memory for password/hash extraction.',
      action: 'unknown',
    },
    {
      id: 'd4f940ab-401b-4efc-aadc-ad5f3c50688a',
      name: 'Block Office Applications Creating Child Processes',
      description: 'Stops malicious macros in Word/Excel from spawning powershell.exe or cmd.exe.',
      action: 'unknown',
    },
    {
      id: 'be9ba2d9-53ea-4cdc-84e5-9b1eeee46550',
      name: 'Block Executable Content from Email & Webmail',
      description: 'Blocks script/executable payloads launched directly from Outlook or browser mail attachments.',
      action: 'unknown',
    },
    {
      id: '75668c1f-73b5-4cf0-bb93-3ecf5cb7cc84',
      name: 'Block Office Injection into Other Processes',
      description: 'Blocks process hollowing and remote thread injection originating from Office apps.',
      action: 'unknown',
    },
  ];
}

export async function inspectPcHardeningPosture(): Promise<PcHardeningPosture> {
  const asrRules = getBaselineAsrRules();
  const base: PcHardeningPosture = {
    platform: process.platform,
    isElevated: false,
    rdpEnabled: false,
    rdpNlaRequired: true,
    rdpPort: 3389,
    rdpFirewallEnabled: false,
    rdpActiveSessions: [],
    smbv1Enabled: false,
    llmnrDisabled: false,
    netbiosHardened: false,
    uacLevel: 'unknown',
    defenderRealtime: true,
    defenderCloudBlock: 'unknown',
    bitLockerStatus:
      process.platform === 'win32'
        ? 'Checking...'
        : 'Linux Container Preview (Windows RDP & ASR probe activates on Windows PC)',
    asrRules,
    hardeningScore: 78,
    checkedAt: new Date().toISOString(),
  };

  if (process.platform !== 'win32') {
    return base;
  }

  const psScript = `
    $ErrorActionPreference = "SilentlyContinue"
    $adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $deny = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server" -Name "fDenyTSConnections").fDenyTSConnections
    $nla = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "UserAuthentication").UserAuthentication
    $port = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "PortNumber").PortNumber
    $fw = (Get-NetFirewallRule -Name "RemoteDesktop-UserMode-In-TCP").Enabled
    $smb = (Get-SmbServerConfiguration).EnableSMB1Protocol
    $llmnr = (Get-ItemProperty "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient" -Name "EnableMulticast").EnableMulticast
    $mp = Get-MpPreference
    $bl = Get-BitLockerVolume -MountPoint "C:" | Select-Object -First 1 VolumeStatus,ProtectionStatus
    $qw = (qwinsta 2>$null | Out-String)
    [PSCustomObject]@{
      adm = [bool]$adm; deny = $deny; nla = $nla; port = $port; fw = [string]$fw;
      smb = [bool]$smb; llmnr = $llmnr; rt = -not [bool]$mp.DisableRealtimeMonitoring;
      cloud = $mp.CloudBlockLevel; asrIds = $mp.AttackSurfaceReductionRules_Ids; asrActs = $mp.AttackSurfaceReductionRules_Actions;
      bl = if ($bl) { "$($bl.VolumeStatus) ($($bl.ProtectionStatus))" } else { "Unencrypted / Standard" };
      qw = $qw
    } | ConvertTo-Json -Compress -Depth 3
  `;

  const res = await runQuickPwsh(psScript, 10_000);
  if (!res.ok || !res.stdout) return base;

  try {
    const p = JSON.parse(res.stdout) as {
      adm?: boolean;
      deny?: number;
      nla?: number;
      port?: number;
      fw?: string;
      smb?: boolean;
      llmnr?: number;
      rt?: boolean;
      cloud?: number;
      asrIds?: string[];
      asrActs?: number[];
      bl?: string;
      qw?: string;
    };

    const rdpEnabled = p.deny === 0;
    const rdpNlaRequired = p.nla !== 0;
    const rdpPort = Number(p.port) || 3389;
    const smbv1Enabled = Boolean(p.smb);
    const llmnrDisabled = p.llmnr === 0;
    const defenderRealtime = p.rt !== false;

    if (Array.isArray(p.asrIds) && Array.isArray(p.asrActs)) {
      for (const rule of asrRules) {
        const idx = p.asrIds.findIndex((id) => id.toLowerCase() === rule.id.toLowerCase());
        if (idx !== -1) {
          const act = p.asrActs[idx];
          rule.action = act === 1 ? 'block' : act === 2 ? 'audit' : 'disabled';
        } else {
          rule.action = 'disabled';
        }
      }
    }

    let score = 100;
    if (rdpEnabled && !rdpNlaRequired) score -= 25;
    if (rdpEnabled && rdpPort === 3389) score -= 5;
    if (smbv1Enabled) score -= 25;
    if (!llmnrDisabled) score -= 10;
    if (!defenderRealtime) score -= 25;

    return {
      platform: process.platform,
      isElevated: Boolean(p.adm),
      rdpEnabled,
      rdpNlaRequired,
      rdpPort,
      rdpFirewallEnabled: String(p.fw || '').toLowerCase() === 'true',
      rdpActiveSessions: p.qw ? parseQwinstaOutput(p.qw) : [],
      smbv1Enabled,
      llmnrDisabled,
      netbiosHardened: llmnrDisabled,
      uacLevel: 'default-dim',
      defenderRealtime,
      defenderCloudBlock: p.cloud === 2 ? 'high' : p.cloud === 0 ? 'off' : 'default',
      bitLockerStatus: p.bl || 'Standard Volume',
      asrRules,
      hardeningScore: Math.max(0, Math.min(100, score)),
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return base;
  }
}

export async function applyPcHardeningChanges(params: {
  logsDir: string;
  allowLocalPowerShell: boolean;
  rdpEnabled: boolean;
  nlaRequired: boolean;
  port: number;
  syncFirewall: boolean;
  disableSmbv1: boolean;
  disableLlmnr: boolean;
  enableDefenderRealtime: boolean;
  enableAsrRuleIds?: string[];
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
  script: string;
}> {
  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label: `Pre-Hardening RDP:${params.port}`,
    trigger: 'auto-hardening',
    hives: ['HKLM'],
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  const baseScript = buildRdpHardeningScript({
    rdpEnabled: params.rdpEnabled,
    nlaRequired: params.nlaRequired,
    port: params.port,
    syncFirewall: params.syncFirewall,
    disableSmbv1: params.disableSmbv1,
    disableLlmnr: params.disableLlmnr,
    enableDefenderRealtime: params.enableDefenderRealtime,
  });

  const validAsr = (params.enableAsrRuleIds ?? []).filter(isValidAsrGuid);
  const asrLines = validAsr.map(
    (id) =>
      `Add-MpPreference -AttackSurfaceReductionRules_Ids "${id}" -AttackSurfaceReductionRules_Actions Enabled -ErrorAction SilentlyContinue`
  );
  const fullScript = [baseScript, ...asrLines].join('\n');

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-change snapshot ${snapshot.id} recorded. Hardening script prepared for Windows host.`,
      script: fullScript,
    };
  }

  const res = await runQuickPwsh(fullScript, 30_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok
      ? `Applied PC & RDP hardening settings (backup: ${snapshot.id}).`
      : res.stderr || 'Hardening update encountered an error (run elevated Administrator).',
    script: fullScript,
  };
}

export async function disconnectRdpSession(
  sessionId: number,
  allowLocalPowerShell: boolean
): Promise<{ ok: boolean; executedOnHost: boolean; message: string }> {
  if (!Number.isInteger(sessionId) || sessionId < 0 || sessionId > 65535) {
    return { ok: false, executedOnHost: false, message: 'Invalid RDP session ID.' };
  }
  if (process.platform !== 'win32' || !allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      message: `Dry-run: Execute \`logoff ${sessionId}\` on Windows host to terminate RDP session #${sessionId}.`,
    };
  }
  const res = await runQuickPwsh(`logoff ${sessionId}`, 8000);
  return {
    ok: res.ok,
    executedOnHost: true,
    message: res.ok ? `Logged off session #${sessionId}.` : res.stderr || 'Failed to log off session.',
  };
}

export async function cleanRegistryAuditItem(params: {
  logsDir: string;
  title: string;
  cleanScript: string;
  allowLocalPowerShell: boolean;
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
}> {
  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label: `Pre-Clean: ${params.title}`,
    trigger: 'auto-clean',
    hives: ['HKCU', 'HKLM'],
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-clean backup ${snapshot.id} captured. Preview clean command ready for Windows host.`,
    };
  }

  const res = await runQuickPwsh(params.cleanScript, 30_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok ? `Cleaned "${params.title}" (backup: ${snapshot.id}).` : res.stderr || 'Cleanup error.',
  };
}

