import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AdbCommandResult,
  AdbDeviceFileEntry,
  AdbDeviceInfo,
  AdbLogcatEntry,
  AdbOverview,
  AdbPackageInfo,
} from '../types/moneydeck.ts';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';
import { resolveConfinedWorkspacePath } from './workspaceFs.ts';

const execFileAsync = promisify(execFile);

function adbExecOpts(timeout: number) {
  return {
    timeout,
    windowsHide: true,
    env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
  };
}

/**
 * Resolves adb / fastboot / scrcpy even when MoneyDeck runs inside an NSSM SYSTEM
 * service whose inherited PATH has not been refreshed after installation.
 */
export function resolveAdbToolBinary(executable: 'adb' | 'fastboot' | 'scrcpy'): string {
  return resolveWindowsBinary(executable);
}

const SERIAL_REGEX = /^[A-Za-z0-9._:-]{2,64}$/;
const HOST_PORT_REGEX = /^[A-Za-z0-9.-]+:\d{2,5}$/;
const PAIRING_CODE_REGEX = /^\d{6}$/;
const PACKAGE_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;

export function validateAdbSerial(serial: string): boolean {
  return SERIAL_REGEX.test(serial.trim());
}

export function validateAdbHostPort(hostPort: string): boolean {
  return HOST_PORT_REGEX.test(hostPort.trim());
}

export function validateAndroidPackageName(pkg: string): boolean {
  return PACKAGE_NAME_REGEX.test(pkg.trim());
}

export function parseAdbDevicesOutput(raw: string): AdbDeviceInfo[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('List of devices') && !line.startsWith('*'));

  const devices: AdbDeviceInfo[] = [];
  for (const line of lines) {
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const rawState = parts[1];
    const state: AdbDeviceInfo['state'] =
      rawState === 'device'
        ? serial.startsWith('emulator-')
          ? 'emulator'
          : 'device'
        : rawState === 'unauthorized'
          ? 'unauthorized'
          : 'offline';

    const modelMatch = line.match(/\bmodel:([^\s]+)/);
    const productMatch = line.match(/\bproduct:([^\s]+)/);
    const transport: AdbDeviceInfo['transport'] = serial.startsWith('emulator-')
      ? 'emulator'
      : serial.includes(':')
        ? 'wifi'
        : 'usb';

    devices.push({
      serial,
      state,
      model: modelMatch ? modelMatch[1] : 'Android_Device',
      product: productMatch ? productMatch[1] : 'android',
      androidVersion: '—',
      sdkLevel: 0,
      batteryPct: 0,
      ipAddress: serial.includes(':') ? serial.split(':')[0] : 'USB',
      transport,
    });
  }
  return devices;
}

export function parseLogcatOutput(raw: string): AdbLogcatEntry[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const entries: AdbLogcatEntry[] = [];
  const logcatRegex = /^(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+\d+\s+([VDIWEF])\s+([^:]+):\s*(.*)$/;

  lines.forEach((line, idx) => {
    const m = line.match(logcatRegex);
    if (m) {
      entries.push({
        id: `lc-${idx + 1}`,
        timestamp: m[1],
        pid: Number(m[2]) || 0,
        level: m[3] as AdbLogcatEntry['level'],
        tag: m[4].trim(),
        message: m[5],
      });
    } else if (entries.length > 0) {
      entries[entries.length - 1].message += `\n${line}`;
    } else {
      entries.push({
        id: `lc-${idx + 1}`,
        timestamp: new Date().toISOString().slice(11, 23),
        pid: 0,
        level: 'I',
        tag: 'adb',
        message: line,
      });
    }
  });

  return entries;
}

export function tokenizeAdbCommand(rawCommand: string, defaultSerial?: string): {
  executable: 'adb' | 'fastboot' | 'scrcpy';
  args: string[];
  normalizedCommand: string;
} {
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    throw new Error('ADB command cannot be empty.');
  }
  if (/[;&|`$><\r\n]/.test(trimmed)) {
    throw new Error('Shell metacharacters (;, &, |, `, $) are not allowed in direct ADB execution.');
  }

  const tokens: string[] = [];
  const tokenRegex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(trimmed)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }

  if (tokens.length === 0) {
    throw new Error('ADB command cannot be empty.');
  }

  const head = tokens[0].toLowerCase().replace(/\.exe$/, '');
  let executable: 'adb' | 'fastboot' | 'scrcpy' = 'adb';
  let rest = tokens;

  if (head === 'adb' || head === 'fastboot' || head === 'scrcpy') {
    executable = head;
    rest = tokens.slice(1);
  } else {
    const topLevelAdbVerbs = new Set([
      'devices',
      'version',
      'connect',
      'disconnect',
      'pair',
      'tcpip',
      'usb',
      'install',
      'uninstall',
      'push',
      'pull',
      'forward',
      'reverse',
      'logcat',
      'bugreport',
      'reboot',
      'shell',
      'get-state',
      'get-serialno',
      'start-server',
      'kill-server',
      '-s',
    ]);
    if (!topLevelAdbVerbs.has(head)) {
      rest = ['shell', ...tokens];
    }
  }

  const globalVerbs = new Set(['devices', 'version', 'connect', 'disconnect', 'pair', 'start-server', 'kill-server']);
  if (
    executable === 'adb' &&
    defaultSerial &&
    validateAdbSerial(defaultSerial) &&
    rest[0] !== '-s' &&
    !globalVerbs.has((rest[0] ?? '').toLowerCase())
  ) {
    rest = ['-s', defaultSerial.trim(), ...rest];
  }

  return {
    executable,
    args: rest,
    normalizedCommand: `${executable} ${rest.join(' ')}`.trim(),
  };
}

async function enrichRealDeviceDetails(dev: AdbDeviceInfo, adbBin: string): Promise<AdbDeviceInfo> {
  if (dev.state !== 'device' && dev.state !== 'emulator') return dev;
  try {
    const [verRes, sdkRes, batRes] = await Promise.all([
      execFileAsync(adbBin, ['-s', dev.serial, 'shell', 'getprop', 'ro.build.version.release'], adbExecOpts(2500)).catch(() => ({ stdout: '' })),
      execFileAsync(adbBin, ['-s', dev.serial, 'shell', 'getprop', 'ro.build.version.sdk'], adbExecOpts(2500)).catch(() => ({ stdout: '' })),
      execFileAsync(adbBin, ['-s', dev.serial, 'shell', 'dumpsys', 'battery'], adbExecOpts(2500)).catch(() => ({ stdout: '' })),
    ]);
    const androidVersion = verRes.stdout.trim() || dev.androidVersion;
    const sdkLevel = Number(sdkRes.stdout.trim()) || dev.sdkLevel;
    const batMatch = batRes.stdout.match(/level:\s*(\d+)/i);
    const batteryPct = batMatch ? Number(batMatch[1]) : dev.batteryPct;
    return { ...dev, androidVersion, sdkLevel, batteryPct };
  } catch {
    return dev;
  }
}

export async function getAdbOverview(): Promise<AdbOverview> {
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const versionRes = await execFileAsync(adbBin, ['version'], adbExecOpts(3500));
    const firstLine = (versionRes.stdout || '').split(/\r?\n/)[0]?.trim() || 'Android Debug Bridge';
    const devicesRes = await execFileAsync(adbBin, ['devices', '-l'], adbExecOpts(3500));
    const parsedDevices = parseAdbDevicesOutput(devicesRes.stdout || '');
    const enrichedDevices = await Promise.all(
      parsedDevices.map((dev) => enrichRealDeviceDetails(dev, adbBin))
    );
    return {
      adbInstalled: true,
      adbVersion: firstLine,
      platform: process.platform,
      devices: enrichedDevices,
      note:
        enrichedDevices.length === 0
          ? 'ADB is installed, but no physical USB or Wireless Android devices are currently attached.'
          : undefined,
    };
  } catch {
    return {
      adbInstalled: false,
      adbVersion: 'adb executable not found in host PATH or C:\\platform-tools',
      platform: process.platform,
      devices: [],
      note:
        'Android Debug Bridge (adb) is not installed on this host. Click "1-Click Install ADB (Platform-Tools)" on Windows (installs directly to C:\\platform-tools without needing winget) or add adb to PATH.',
    };
  }
}

export async function connectWirelessAdbDevice(
  hostPort: string,
  pairingCode?: string,
  pairHostPort?: string
): Promise<{ ok: boolean; executedOnHost: boolean; serial: string; message: string }> {
  const cleanHostPort = hostPort.trim();
  if (!validateAdbHostPort(cleanHostPort)) {
    throw new Error('Connect target must be a valid IP/hostname and port (e.g., 192.168.1.42:37891).');
  }

  const cleanPairPort = (pairHostPort ?? '').trim();
  const hasPairingCode = Boolean(pairingCode && pairingCode.trim().length > 0);
  if (hasPairingCode) {
    const cleanCode = pairingCode!.trim();
    if (!PAIRING_CODE_REGEX.test(cleanCode)) {
      throw new Error('Wireless ADB pairing code must be a 6-digit number.');
    }
    if (cleanPairPort && !validateAdbHostPort(cleanPairPort)) {
      throw new Error('Pairing target must be a valid IP/hostname and port (e.g., 192.168.1.42:41235).');
    }
  }

  const adbBin = resolveAdbToolBinary('adb');
  try {
    let pairNote = '';
    if (hasPairingCode) {
      const pairTarget = cleanPairPort || cleanHostPort;
      const pairRes = await execFileAsync(
        adbBin,
        ['pair', pairTarget, pairingCode!.trim()],
        adbExecOpts(8000)
      );
      const pairOut = `${pairRes.stdout || ''} ${pairRes.stderr || ''}`.trim();
      if (/failed|error|invalid/i.test(pairOut)) {
        return {
          ok: false,
          executedOnHost: true,
          serial: cleanHostPort,
          message: `Wireless ADB pairing failed on ${pairTarget}: ${pairOut}`,
        };
      }
      pairNote = `Paired ${pairTarget} -> `;
    }
    const res = await execFileAsync(adbBin, ['connect', cleanHostPort], adbExecOpts(6000));
    const out = `${res.stdout || ''} ${res.stderr || ''}`.trim();
    const failed = /cannot connect|failed to connect|unable to connect|refused/i.test(out);
    return {
      ok: !failed,
      executedOnHost: true,
      serial: cleanHostPort,
      message: `${pairNote}${out || `Connected to Wireless ADB device at ${cleanHostPort}.`}`,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'adb executable unavailable or connection failed.';
    return {
      ok: false,
      executedOnHost: false,
      serial: cleanHostPort,
      message: `Wireless ADB connect failed (${msg}). Ensure adb is installed and Wireless Debugging is active on your phone.`,
    };
  }
}

export async function discoverAdbMdnsEndpoints(): Promise<{
  ok: boolean;
  endpoints: Array<{ name: string; serviceType: string; hostPort: string }>;
}> {
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const res = await execFileAsync(adbBin, ['mdns', 'services'], adbExecOpts(3500));
    const endpoints: Array<{ name: string; serviceType: string; hostPort: string }> = [];
    for (const line of (res.stdout || '').split(/\r?\n/)) {
      const m = line.trim().match(/^(\S+)\s+(_adb[^\s]+)\s+([^\s]+:\d+)$/);
      if (m) {
        endpoints.push({ name: m[1], serviceType: m[2], hostPort: m[3] });
      }
    }
    return { ok: true, endpoints };
  } catch {
    return { ok: false, endpoints: [] };
  }
}

export async function disconnectWirelessAdbDevice(
  serial: string
): Promise<{ ok: boolean; message: string }> {
  const clean = serial.trim();
  if (!validateAdbSerial(clean) && !validateAdbHostPort(clean)) {
    return { ok: false, message: 'Invalid ADB device serial or host:port.' };
  }
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const res = await execFileAsync(adbBin, ['disconnect', clean], adbExecOpts(4000));
    return {
      ok: true,
      message: (res.stdout || '').trim() || `Disconnected wireless ADB endpoint ${clean}.`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to disconnect ${clean}.`,
    };
  }
}

export async function runAdbCommand(
  rawCommand: string,
  serial?: string
): Promise<AdbCommandResult> {
  const started = Date.now();
  const tokenized = tokenizeAdbCommand(rawCommand, serial);
  const resolvedBin = resolveAdbToolBinary(tokenized.executable);

  try {
    const res = await execFileAsync(resolvedBin, tokenized.args, adbExecOpts(12000));
    return {
      ok: true,
      executedOnHost: true,
      command: tokenized.normalizedCommand,
      exitCode: 0,
      durationMs: Date.now() - started,
      stdout: (res.stdout || '').trim() || '(Completed with no stdout output)',
      stderr: (res.stderr || '').trim(),
      riskTier: 'standard',
    };
  } catch (err: unknown) {
    const anyErr = err as { code?: string | number; stdout?: string; stderr?: string };
    const missingBin = anyErr?.code === 'ENOENT';
    return {
      ok: false,
      executedOnHost: !missingBin,
      command: tokenized.normalizedCommand,
      exitCode: typeof anyErr?.code === 'number' ? anyErr.code : missingBin ? 127 : 1,
      durationMs: Date.now() - started,
      stdout: (anyErr?.stdout || '').trim(),
      stderr: missingBin
        ? `${tokenized.executable} binary not found in host PATH or C:\\platform-tools. Click "1-Click Install ADB (Platform-Tools)" to install directly.`
        : (anyErr?.stderr || (err instanceof Error ? err.message : 'ADB execution failed')).trim(),
      riskTier: 'standard',
    };
  }
}

export async function getDeviceLogcatSnapshot(
  serial: string,
  filterLevel: 'ALL' | 'W' | 'E' = 'ALL',
  maxLines = 80
): Promise<{ executedOnHost: boolean; entries: AdbLogcatEntry[]; rawText: string }> {
  if (!serial.trim()) {
    return { executedOnHost: false, entries: [], rawText: '' };
  }
  if (!validateAdbSerial(serial)) {
    throw new Error('Invalid ADB device serial.');
  }

  const clampedLines = Math.max(10, Math.min(300, maxLines));
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const args = ['-s', serial.trim(), 'logcat', '-d', '-t', String(clampedLines)];
    if (filterLevel === 'E') {
      args.push('*:E');
    } else if (filterLevel === 'W') {
      args.push('*:W');
    }
    const res = await execFileAsync(adbBin, args, adbExecOpts(6000));
    const raw = (res.stdout || '').trim();
    const entries = parseLogcatOutput(raw);
    return { executedOnHost: true, entries, rawText: raw };
  } catch {
    return {
      executedOnHost: false,
      entries: [],
      rawText: '',
    };
  }
}

export async function listDevicePackages(
  serial: string,
  includeSystem = false
): Promise<{ executedOnHost: boolean; packages: AdbPackageInfo[] }> {
  if (!serial.trim()) {
    return { executedOnHost: false, packages: [] };
  }
  if (!validateAdbSerial(serial)) {
    throw new Error('Invalid ADB device serial.');
  }

  const adbBin = resolveAdbToolBinary('adb');
  try {
    const thirdPartyRes = await execFileAsync(
      adbBin,
      ['-s', serial.trim(), 'shell', 'pm', 'list', 'packages', '-3'],
      adbExecOpts(6000)
    );
    const thirdPartySet = new Set(
      (thirdPartyRes.stdout || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('package:'))
        .map((l) => l.replace(/^package:/, '').trim())
    );

    let allNames = Array.from(thirdPartySet);
    if (includeSystem) {
      const allRes = await execFileAsync(
        adbBin,
        ['-s', serial.trim(), 'shell', 'pm', 'list', 'packages'],
        adbExecOpts(6000)
      );
      allNames = (allRes.stdout || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.startsWith('package:'))
        .map((l) => l.replace(/^package:/, '').trim());
    }

    const packages: AdbPackageInfo[] = allNames.map((pkgName) => ({
      packageName: pkgName,
      versionName: 'installed',
      isSystem: includeSystem ? !thirdPartySet.has(pkgName) : false,
      installer: 'adb',
    }));
    return { executedOnHost: true, packages };
  } catch {
    return {
      executedOnHost: false,
      packages: [],
    };
  }
}

export function buildWindowsAdbInstallerScript(): string {
  return [
    '# MoneyDeck — Direct Android SDK Platform-Tools (adb + fastboot) Installer',
    '# Installs directly from Google without requiring winget (works under NSSM SYSTEM service & PowerShell).',
    '$ErrorActionPreference = "Stop"',
    '$ProgressPreference = "SilentlyContinue"',
    '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
    '$InstallDir = "C:\\platform-tools"',
    '$AdbExe = Join-Path $InstallDir "adb.exe"',
    '',
    'if (-not (Test-Path $AdbExe)) {',
    '  Write-Host "[1/3] Downloading official Google Android SDK Platform-Tools ZIP..." -ForegroundColor Green',
    '  $ZipPath = Join-Path $env:TEMP "platform-tools-latest-windows.zip"',
    '  Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $ZipPath -UseBasicParsing',
    '  Expand-Archive -Path $ZipPath -DestinationPath "C:\\" -Force',
    '  Remove-Item $ZipPath -Force -ErrorAction SilentlyContinue',
    '} else {',
    '  Write-Host "[1/3] Android SDK Platform-Tools already present at $InstallDir" -ForegroundColor Cyan',
    '}',
    '',
    '$machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")',
    'if ($machinePath -and ($machinePath -split ";" | Where-Object { $_.TrimEnd("\\") -ieq $InstallDir }).Count -eq 0) {',
    '  [Environment]::SetEnvironmentVariable("Path", "$machinePath;$InstallDir", "Machine")',
    '}',
    'if (($env:Path -split ";" | Where-Object { $_.TrimEnd("\\") -ieq $InstallDir }).Count -eq 0) {',
    '  $env:Path = "$env:Path;$InstallDir"',
    '}',
    '',
    'Write-Host "[2/3] Checking optional winget for scrcpy..." -ForegroundColor Cyan',
    '$wingetCmd = Get-Command winget -ErrorAction SilentlyContinue',
    'if ($wingetCmd) {',
    '  & $wingetCmd.Source install --id Genymobile.scrcpy --exact --accept-source-agreements --accept-package-agreements',
    '} else {',
    '  Write-Host "Skipping optional scrcpy (winget is unavailable in this service/session; adb & fastboot installed cleanly)." -ForegroundColor Yellow',
    '}',
    '',
    'Write-Host "[3/3] Starting local ADB server and listing connected devices..." -ForegroundColor Green',
    '& $AdbExe version',
    '& $AdbExe start-server',
    '& $AdbExe devices -l',
  ].join('\n');
}

export function spawnAdbLogcatStream(
  serial: string,
  filterLevel: 'ALL' | 'W' | 'E',
  onEntry: (entry: AdbLogcatEntry) => void,
  onClose: () => void
): { stop: () => void } | { error: string } {
  if (!validateAdbSerial(serial)) {
    return { error: 'Invalid ADB device serial.' };
  }
  const adbBin = resolveAdbToolBinary('adb');
  const args = ['-s', serial.trim(), 'logcat', '-T', '30'];
  if (filterLevel === 'E') args.push('*:E');
  else if (filterLevel === 'W') args.push('*:W');

  const child = spawn(adbBin, args, {
    windowsHide: true,
    env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
  });

  let seq = 0;
  let buf = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    let nl = buf.indexOf('\n');
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      nl = buf.indexOf('\n');
      if (!line) continue;
      const parsed = parseLogcatOutput(line);
      if (parsed[0]) {
        seq++;
        onEntry({ ...parsed[0], id: `stream-${Date.now()}-${seq}` });
      }
    }
  });
  child.on('error', () => onClose());
  child.on('close', onClose);
  return {
    stop: () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    },
  };
}

export async function runAdbPackageAction(opts: {
  serial: string;
  packageName: string;
  action: 'force-stop' | 'clear-cache' | 'uninstall' | 'pull-apk';
  workspaceRoot: string;
}): Promise<{ ok: boolean; message: string; savedPath?: string }> {
  if (!validateAdbSerial(opts.serial)) {
    return { ok: false, message: 'Invalid ADB device serial.' };
  }
  if (!validateAndroidPackageName(opts.packageName)) {
    return { ok: false, message: 'Invalid Android package name.' };
  }
  const adbBin = resolveAdbToolBinary('adb');
  const serial = opts.serial.trim();
  const pkg = opts.packageName.trim();

  try {
    if (opts.action === 'force-stop') {
      await execFileAsync(adbBin, ['-s', serial, 'shell', 'am', 'force-stop', pkg], adbExecOpts(6000));
      return { ok: true, message: `Force-stopped ${pkg} on ${serial}.` };
    }
    if (opts.action === 'clear-cache') {
      await execFileAsync(adbBin, ['-s', serial, 'shell', 'pm', 'clear', pkg], adbExecOpts(8000));
      return { ok: true, message: `Cleared app data/cache for ${pkg}.` };
    }
    if (opts.action === 'uninstall') {
      const res = await execFileAsync(adbBin, ['-s', serial, 'uninstall', pkg], adbExecOpts(15_000));
      return { ok: true, message: (res.stdout || '').trim() || `Uninstalled ${pkg}.` };
    }
    // pull-apk into workspace/adb-pulled/<pkg>.apk
    const pathRes = await execFileAsync(adbBin, ['-s', serial, 'shell', 'pm', 'path', pkg], adbExecOpts(6000));
    const apkLine = (pathRes.stdout || '').split(/\r?\n/).find((l) => l.startsWith('package:'));
    if (!apkLine) {
      return { ok: false, message: `Could not locate APK path for ${pkg}.` };
    }
    const remoteApk = apkLine.replace(/^package:/, '').trim();
    const targetRel = `adb-pulled/${pkg}.apk`;
    const { fullPath } = resolveConfinedWorkspacePath(opts.workspaceRoot, targetRel);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    await execFileAsync(adbBin, ['-s', serial, 'pull', remoteApk, fullPath], adbExecOpts(30_000));
    return { ok: true, message: `Pulled APK to workspace: ${targetRel}`, savedPath: targetRel };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `ADB package action "${opts.action}" failed.`,
    };
  }
}

export async function captureAdbScreenshot(serial: string): Promise<{ ok: boolean; dataUrl?: string; message?: string }> {
  if (!validateAdbSerial(serial)) {
    return { ok: false, message: 'Invalid ADB device serial.' };
  }
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const { stdout } = await execFileAsync(adbBin, ['-s', serial.trim(), 'exec-out', 'screencap', '-p'], {
      ...adbExecOpts(10_000),
      maxBuffer: 12 * 1024 * 1024,
      encoding: 'buffer' as unknown as BufferEncoding,
    });
    const buf = stdout as unknown as Buffer;
    if (!buf || buf.length < 32) {
      return { ok: false, message: 'Device returned an empty screenshot buffer.' };
    }
    return { ok: true, dataUrl: `data:image/png;base64,${buf.toString('base64')}` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Unable to capture screenshot from ADB device.',
    };
  }
}

export async function launchAdbScrcpy(serial: string): Promise<{ ok: boolean; message: string }> {
  if (!validateAdbSerial(serial)) {
    return { ok: false, message: 'Invalid ADB device serial.' };
  }
  const winUser = (process.env.USERNAME || '').toUpperCase();
  const isSessionZeroSystem =
    process.platform === 'win32' && (winUser === 'SYSTEM' || winUser.endsWith('$'));
  if (isSessionZeroSystem) {
    return {
      ok: false,
      message:
        'MoneyDeck is running under Windows SYSTEM (Session 0), which cannot open interactive desktop GUI windows like scrcpy. Run scrcpy from your interactive desktop terminal or run MoneyDeck via start-moneydeck.ps1 in your user session.',
    };
  }
  const scrcpyBin = resolveAdbToolBinary('scrcpy');
  try {
    const child = spawn(scrcpyBin, ['-s', serial.trim()], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
    });
    child.unref();
    return { ok: true, message: `Launched scrcpy mirror window for ${serial}.` };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `scrcpy unavailable: ${err.message}. Install via "winget install Genymobile.scrcpy" on Windows.`
          : 'scrcpy binary not found on host.',
    };
  }
}

export async function installAdbApkFromWorkspace(
  serial: string,
  workspaceRoot: string,
  relativeApkPath: string
): Promise<{ ok: boolean; message: string }> {
  if (!validateAdbSerial(serial)) {
    return { ok: false, message: 'Invalid ADB device serial.' };
  }
  if (!relativeApkPath.trim().toLowerCase().endsWith('.apk')) {
    return { ok: false, message: 'Only .apk files inside the active workspace can be installed.' };
  }
  const { fullPath } = resolveConfinedWorkspacePath(workspaceRoot, relativeApkPath);
  if (!fs.existsSync(fullPath)) {
    return { ok: false, message: `APK file not found in workspace: ${relativeApkPath}` };
  }
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const res = await execFileAsync(adbBin, ['-s', serial.trim(), 'install', '-r', fullPath], adbExecOpts(45_000));
    return { ok: true, message: (res.stdout || '').trim() || `Installed ${relativeApkPath} on ${serial}.` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'APK install failed.' };
  }
}

const SAFE_DEVICE_PATH_REGEX = /^\/[A-Za-z0-9._/@ -]{0,240}$/;

export function isSafeAdbDevicePath(p: string): boolean {
  const clean = p.trim();
  return SAFE_DEVICE_PATH_REGEX.test(clean) && !clean.includes('..');
}

export async function listAdbDeviceFiles(
  serial: string,
  devicePath = '/sdcard'
): Promise<{ path: string; entries: AdbDeviceFileEntry[]; note?: string }> {
  if (!validateAdbSerial(serial)) {
    return { path: devicePath, entries: [], note: 'Invalid ADB serial.' };
  }
  const cleanPath = devicePath.trim() || '/sdcard';
  if (!isSafeAdbDevicePath(cleanPath)) {
    return { path: cleanPath, entries: [], note: 'Invalid Android filesystem path.' };
  }
  const adbBin = resolveAdbToolBinary('adb');
  try {
    const quotedShellArg = `ls -p "${cleanPath.replace(/"/g, '\\"')}"`;
    const res = await execFileAsync(adbBin, ['-s', serial.trim(), 'shell', quotedShellArg], adbExecOpts(6000));
    const entries: AdbDeviceFileEntry[] = (res.stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 150)
      .map((name) => {
        const isDir = name.endsWith('/');
        const cleanName = isDir ? name.slice(0, -1) : name;
        const joined = cleanPath.endsWith('/') ? `${cleanPath}${cleanName}` : `${cleanPath}/${cleanName}`;
        return {
          name: cleanName,
          path: joined,
          type: isDir ? 'directory' : 'file',
        };
      });
    entries.sort((a, b) => (a.type !== b.type ? (a.type === 'directory' ? -1 : 1) : a.name.localeCompare(b.name)));
    return { path: cleanPath, entries };
  } catch {
    return { path: cleanPath, entries: [], note: `Unable to list ${cleanPath} on ${serial}.` };
  }
}

export async function transferAdbFile(opts: {
  serial: string;
  direction: 'push' | 'pull';
  localRelPath: string;
  devicePath: string;
  workspaceRoot: string;
}): Promise<{ ok: boolean; message: string }> {
  if (!validateAdbSerial(opts.serial)) {
    return { ok: false, message: 'Invalid ADB serial.' };
  }
  if (!isSafeAdbDevicePath(opts.devicePath)) {
    return { ok: false, message: 'Invalid Android device path.' };
  }
  const { fullPath, relativePath } = resolveConfinedWorkspacePath(opts.workspaceRoot, opts.localRelPath);
  const adbBin = resolveAdbToolBinary('adb');
  try {
    if (opts.direction === 'push') {
      if (!fs.existsSync(fullPath)) {
        return { ok: false, message: `Local file not found in workspace: ${relativePath}` };
      }
      await execFileAsync(adbBin, ['-s', opts.serial.trim(), 'push', fullPath, opts.devicePath.trim()], adbExecOpts(30_000));
      return { ok: true, message: `Pushed ${relativePath} -> ${opts.devicePath}` };
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    await execFileAsync(adbBin, ['-s', opts.serial.trim(), 'pull', opts.devicePath.trim(), fullPath], adbExecOpts(30_000));
    return { ok: true, message: `Pulled ${opts.devicePath} -> ${relativePath}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : `ADB ${opts.direction} failed.` };
  }
}

export async function rebootAdbDevice(
  serial: string,
  mode: 'system' | 'recovery' | 'bootloader'
): Promise<{ ok: boolean; message: string }> {
  if (!validateAdbSerial(serial)) {
    return { ok: false, message: 'Invalid ADB serial.' };
  }
  const adbBin = resolveAdbToolBinary('adb');
  const args = mode === 'system' ? ['-s', serial.trim(), 'reboot'] : ['-s', serial.trim(), 'reboot', mode];
  try {
    await execFileAsync(adbBin, args, adbExecOpts(8000));
    return { ok: true, message: `Sent reboot (${mode}) to ${serial}.` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'ADB reboot failed.' };
  }
}
