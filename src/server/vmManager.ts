import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import path from 'node:path';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';
import type {
  HyperVHostStatus,
  HyperVSetupPayload,
  HyperVSetupResult,
  LocalVmInfo,
  SandboxExecutionResult,
  VmOverview,
  VmProvisionPayload,
  VmProvisionResult,
  WslConfigSettings,
  WslDistroInfo,
  WslInstallResult,
  WslOverview,
} from '../types/moneydeck.ts';

const execFileAsync = promisify(execFile);
const EXEC_OPTS = { timeout: 12_000, maxBuffer: 1024 * 1024 * 2, windowsHide: true };

const SAFE_WSL_DISTRO_REGEX = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/;
const SAFE_VM_OR_SNAP_REGEX = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/;

export function isSafeWslDistroName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..')) return false;
  return SAFE_WSL_DISTRO_REGEX.test(trimmed);
}

export function isSafeVmOrSnapshotName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..')) return false;
  return SAFE_VM_OR_SNAP_REGEX.test(trimmed);
}

const SAFE_ISO_PATH_REGEX = /^[A-Za-z0-9_./:\\ -]{3,240}\.iso$/i;

export function isSafeIsoFilePath(isoPath?: string): boolean {
  if (!isoPath || !isoPath.trim()) return true;
  const trimmed = isoPath.trim();
  if (trimmed.includes('..') || /[;&|`$<>"]/.test(trimmed)) return false;
  return SAFE_ISO_PATH_REGEX.test(trimmed);
}

export function validateVmProvisionPayload(input: VmProvisionPayload): string | null {
  if (input.hypervisor !== 'hyper-v' && input.hypervisor !== 'virtualbox') {
    return 'Hypervisor must be hyper-v or virtualbox.';
  }
  if (!isSafeVmOrSnapshotName(input.name || '')) {
    return 'VM name must be 1–80 characters (letters, numbers, spaces, dots, dashes, underscores).';
  }
  if (!['ubuntu-24.04', 'debian-12', 'windows-11', 'kali-linux'].includes(input.osPreset)) {
    return 'Unsupported OS preset.';
  }
  const cpu = Number(input.cpuCount);
  if (!Number.isInteger(cpu) || cpu < 1 || cpu > 16) {
    return 'vCPU count must be between 1 and 16.';
  }
  const mem = Number(input.memoryMb);
  if (!Number.isInteger(mem) || mem < 512 || mem > 65536) {
    return 'RAM must be between 512 MB and 65536 MB.';
  }
  const disk = Number(input.diskGb);
  if (!Number.isInteger(disk) || disk < 10 || disk > 500) {
    return 'Disk size must be between 10 GB and 500 GB.';
  }
  if (input.switchName && input.switchName.trim() && !isSafeVmOrSnapshotName(input.switchName)) {
    return 'Invalid virtual switch name.';
  }
  if (!isSafeIsoFilePath(input.isoPath)) {
    return 'ISO path must be a valid local .iso file path without shell metacharacters.';
  }
  return null;
}

export function decodeWslOutput(raw: Buffer | string): string {
  if (typeof raw === 'string') {
    return raw.replace(/\u0000/g, '');
  }
  // Windows wsl.exe outputs UTF-16LE frequently; detect NUL bytes
  const hasNulls = raw.includes(0);
  const text = hasNulls ? raw.toString('utf16le') : raw.toString('utf8');
  return text.replace(/^\uFEFF/, '').replace(/\u0000/g, '');
}

export function parseWslListVerbose(raw: Buffer | string): WslDistroInfo[] {
  const text = decodeWslOutput(raw);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length <= 1) return [];

  const distros: WslDistroInfo[] = [];
  for (const line of lines.slice(1)) {
    const isDefault = line.trimStart().startsWith('*');
    const clean = line.replace(/^\s*\*?\s*/, '').trim();
    const parts = clean.split(/\s{2,}/);
    if (parts.length < 3) continue;
    const name = parts[0].trim();
    const stateRaw = parts[1].trim().toLowerCase();
    const version = parts[2].trim();
    if (!name) continue;
    const state: WslDistroInfo['state'] =
      stateRaw === 'running' ? 'Running' : stateRaw === 'stopped' ? 'Stopped' : 'Unknown';
    distros.push({
      name,
      state,
      version,
      isDefault,
    });
  }
  return distros;
}

export async function listWslDistros(): Promise<WslOverview> {
  if (process.platform !== 'win32') {
    return {
      available: false,
      platform: process.platform,
      distros: [],
      note: 'WSL2 management runs natively on your local Windows PC (wsl.exe --list --verbose). Preview container runs Linux directly.',
    };
  }

  try {
    const { stdout } = await execFileAsync(resolveWindowsBinary('wsl'), ['--list', '--verbose'], {
      ...EXEC_OPTS,
      env: buildWindowsAugmentedEnv(),
      encoding: 'buffer' as unknown as BufferEncoding,
    });
    const distros = parseWslListVerbose(stdout as unknown as Buffer);
    const winUser = (process.env.USERNAME || '').toUpperCase();
    const isSystemSession = winUser === 'SYSTEM' || winUser.endsWith('$');
    return {
      available: true,
      platform: process.platform,
      distros,
      note:
        distros.length === 0
          ? isSystemSession
            ? 'MoneyDeck is running under Windows LocalSystem (Session 0), where per-user WSL2 distros are hidden. Configure NSSM ObjectName to your Windows user account or launch via start-moneydeck.ps1 to manage your WSL2 distros.'
            : 'WSL2 is installed but no Linux distributions were found. Run `wsl --install -d Ubuntu` to install one.'
          : undefined,
    };
  } catch {
    return {
      available: false,
      platform: process.platform,
      distros: [],
      note: 'wsl.exe was not detected on PATH. Enable Windows Subsystem for Linux on your PC to manage distros here.',
    };
  }
}

export async function controlWslDistro(
  distro: string,
  action: 'start' | 'terminate' | 'shutdown-all'
): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      message: 'WSL2 controls are available when running MoneyDeck locally on your Windows PC.',
    };
  }

  const wslBin = resolveWindowsBinary('wsl');
  if (action === 'shutdown-all') {
    try {
      await execFileAsync(wslBin, ['--shutdown'], { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() });
      return { ok: true, message: 'Shut down all running WSL2 distros cleanly.' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to shut down WSL2.',
      };
    }
  }

  if (!isSafeWslDistroName(distro)) {
    return { ok: false, message: 'Invalid WSL distribution name.' };
  }

  try {
    if (action === 'terminate') {
      await execFileAsync(wslBin, ['--terminate', distro.trim()], {
        ...EXEC_OPTS,
        env: buildWindowsAugmentedEnv(),
      });
      return { ok: true, message: `Terminated WSL2 distro "${distro}".` };
    }
    // Start/wake distro with a harmless no-op check
    await execFileAsync(wslBin, ['-d', distro.trim(), '--', 'true'], {
      ...EXEC_OPTS,
      env: buildWindowsAugmentedEnv(),
    });
    return { ok: true, message: `Started WSL2 distro "${distro}".` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Failed to ${action} WSL2 distro "${distro}".`,
    };
  }
}

export function parseHyperVVmJson(stdout: string): LocalVmInfo[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    const stateMap: Record<number, LocalVmInfo['state']> = {
      2: 'Running',
      3: 'Off',
      6: 'Saved',
      9: 'Paused',
    };
    return arr
      .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && typeof (v as { Name?: unknown }).Name === 'string'))
      .map((v) => {
        const rawState = v.State;
        const state: LocalVmInfo['state'] =
          typeof rawState === 'number'
            ? stateMap[rawState] ?? 'Unknown'
            : String(rawState) === 'Running'
              ? 'Running'
              : String(rawState) === 'Off'
                ? 'Off'
                : String(rawState) === 'Paused'
                  ? 'Paused'
                  : String(rawState) === 'Saved'
                    ? 'Saved'
                    : 'Unknown';
        const ips = Array.isArray(v.IPAddresses)
          ? v.IPAddresses.map(String).filter(Boolean)
          : [];
        const snaps = Array.isArray(v.Snapshots)
          ? v.Snapshots.map((s: Record<string, unknown>, idx: number) => ({
              id: String(s.Id ?? `snap-${idx}`),
              name: String(s.Name ?? `Checkpoint ${idx + 1}`),
              createdAt: String(s.CreationTime ?? ''),
            }))
          : [];
        return {
          id: String(v.Id ?? v.Name),
          name: String(v.Name),
          hypervisor: 'hyper-v',
          state,
          cpuCount: Number(v.ProcessorCount ?? 2),
          memoryMb: Math.round(Number(v.MemoryAssigned ?? v.MemoryStartup ?? 0) / (1024 * 1024)),
          ipAddresses: ips,
          snapshots: snaps,
        };
      });
  } catch {
    return [];
  }
}

export function parseVBoxVmList(allVmsStdout: string, runningVmsStdout: string): LocalVmInfo[] {
  const runningIds = new Set<string>();
  const lineRegex = /^"([^"]+)"\s+\{([^}]+)\}/;
  for (const line of runningVmsStdout.split(/\r?\n/)) {
    const m = line.trim().match(lineRegex);
    if (m) runningIds.add(m[2]);
  }
  const vms: LocalVmInfo[] = [];
  for (const line of allVmsStdout.split(/\r?\n/)) {
    const m = line.trim().match(lineRegex);
    if (!m) continue;
    const [, name, id] = m;
    vms.push({
      id,
      name,
      hypervisor: 'virtualbox',
      state: runningIds.has(id) ? 'Running' : 'Off',
      cpuCount: 2,
      memoryMb: 2048,
      ipAddresses: [],
      snapshots: [],
    });
  }
  return vms;
}

function getWindowsPsBin(): string {
  // Windows PowerShell 5.1 has native Hyper-V & DISM module support without PS7 compatibility overhead
  return resolveWindowsBinary('powershell');
}

export async function listLocalVms(workspaceRoot = 'X:\\MD-Workspace'): Promise<VmOverview> {
  const hyperVStatus = await inspectHyperVHostStatus(workspaceRoot);
  if (process.platform !== 'win32') {
    return {
      platform: process.platform,
      detectedHypervisors: [],
      canControl: false,
      vms: [],
      hyperVStatus,
      note: 'Hyper-V & VirtualBox VM controls run natively on your Windows PC. Preview container does not expose host hypervisors.',
    };
  }

  const detectedHypervisors: VmOverview['detectedHypervisors'] = [];
  const vms: LocalVmInfo[] = [];

  // Probe Hyper-V
  try {
    const psCmd =
      'Get-VM | ForEach-Object { $snaps = @(Get-VMSnapshot -VMName $_.Name -ErrorAction SilentlyContinue | Select-Object Id,Name,CreationTime); $ips = @($_.NetworkAdapters | ForEach-Object { $_.IPAddresses } | Where-Object { $_ }); [PSCustomObject]@{ Id=$_.Id; Name=$_.Name; State=[int]$_.State; ProcessorCount=$_.ProcessorCount; MemoryAssigned=$_.MemoryAssigned; MemoryStartup=$_.MemoryStartup; IPAddresses=$ips; Snapshots=$snaps } } | ConvertTo-Json -Depth 4 -Compress';
    const { stdout } = await execFileAsync(
      getWindowsPsBin(),
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() }
    );
    detectedHypervisors.push('hyper-v');
    vms.push(...parseHyperVVmJson(stdout));
  } catch {
    // Hyper-V not installed or requires elevated Hyper-V Administrators group
  }

  // Probe VirtualBox
  const vboxBin = resolveWindowsBinary('vboxmanage');
  try {
    const [allRes, runRes] = await Promise.all([
      execFileAsync(vboxBin, ['list', 'vms'], { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() }),
      execFileAsync(vboxBin, ['list', 'runningvms'], { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() }),
    ]);
    detectedHypervisors.push('virtualbox');
    vms.push(...parseVBoxVmList(allRes.stdout, runRes.stdout));
  } catch {
    // VirtualBox not installed
  }

  const winUser = (process.env.USERNAME || '').toUpperCase();
  const isSystemSession = winUser === 'SYSTEM' || winUser.endsWith('$');
  return {
    platform: process.platform,
    detectedHypervisors,
    canControl: detectedHypervisors.length > 0,
    vms,
    hyperVStatus,
    note:
      detectedHypervisors.length === 0
        ? 'No Hyper-V or VirtualBox hypervisor detected (or Hyper-V vmms service is not installed/running yet — use the 1-Click Hyper-V Auto-Installer above).'
        : isSystemSession && detectedHypervisors.includes('virtualbox') && vms.filter((v) => v.hypervisor === 'virtualbox').length === 0
          ? 'Running under Windows LocalSystem (Session 0): VirtualBox VMs belong to your user profile. Configure NSSM ObjectName to your Windows user account to see per-user VirtualBox VMs.'
          : undefined,
  };
}

export async function controlLocalVm(opts: {
  hypervisor: 'hyper-v' | 'virtualbox' | 'vmware';
  name: string;
  action: 'start' | 'stop' | 'pause' | 'save' | 'reset';
}): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'VM power controls run natively on your local Windows PC.' };
  }
  const vmName = opts.name.trim();
  if (!isSafeVmOrSnapshotName(vmName)) {
    return { ok: false, message: 'Invalid VM name.' };
  }

  try {
    if (opts.hypervisor === 'hyper-v') {
      const cmdMap: Record<typeof opts.action, string> = {
        start: 'Start-VM',
        stop: 'Stop-VM',
        pause: 'Suspend-VM',
        save: 'Save-VM',
        reset: 'Restart-VM',
      };
      const cmdlet = cmdMap[opts.action];
      // Pass VM name strictly as a PowerShell scriptblock parameter via env var (zero interpolation injection)
      await execFileAsync(
        getWindowsPsBin(),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `${cmdlet} -Name $env:MD_VM_NAME -ErrorAction Stop`,
        ],
        { ...EXEC_OPTS, env: { ...buildWindowsAugmentedEnv(), MD_VM_NAME: vmName } }
      );
      return { ok: true, message: `Hyper-V ${cmdlet} executed on "${vmName}".` };
    }

    if (opts.hypervisor === 'virtualbox') {
      const vboxBin = resolveWindowsBinary('vboxmanage');
      if (opts.action === 'start') {
        await execFileAsync(vboxBin, ['startvm', vmName, '--type', 'headless'], {
          ...EXEC_OPTS,
          env: buildWindowsAugmentedEnv(),
        });
      } else {
        const subMap: Record<Exclude<typeof opts.action, 'start'>, string> = {
          stop: 'acpipowerbutton',
          pause: 'pause',
          save: 'savestate',
          reset: 'reset',
        };
        await execFileAsync(vboxBin, ['controlvm', vmName, subMap[opts.action]], {
          ...EXEC_OPTS,
          env: buildWindowsAugmentedEnv(),
        });
      }
      return { ok: true, message: `VirtualBox action "${opts.action}" sent to "${vmName}".` };
    }

    return { ok: false, message: 'VMware control requires vmrun CLI integration.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `VM action "${opts.action}" failed.`,
    };
  }
}

export async function manageVmSnapshot(opts: {
  hypervisor: 'hyper-v' | 'virtualbox' | 'vmware';
  vmName: string;
  action: 'create' | 'restore';
  snapshotName: string;
}): Promise<{ ok: boolean; message: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'VM snapshots run natively on your local Windows PC.' };
  }
  const vmName = opts.vmName.trim();
  const snapName = opts.snapshotName.trim();
  if (!isSafeVmOrSnapshotName(vmName) || !isSafeVmOrSnapshotName(snapName)) {
    return { ok: false, message: 'Invalid VM or snapshot name.' };
  }

  try {
    if (opts.hypervisor === 'hyper-v') {
      const cmd =
        opts.action === 'create'
          ? 'Checkpoint-VM -Name $env:MD_VM_NAME -SnapshotName $env:MD_SNAP_NAME -ErrorAction Stop'
          : 'Restore-VMSnapshot -VMName $env:MD_VM_NAME -Name $env:MD_SNAP_NAME -Confirm:$false -ErrorAction Stop';
      await execFileAsync(
        getWindowsPsBin(),
        ['-NoProfile', '-NonInteractive', '-Command', cmd],
        {
          ...EXEC_OPTS,
          env: { ...buildWindowsAugmentedEnv(), MD_VM_NAME: vmName, MD_SNAP_NAME: snapName },
        }
      );
      return {
        ok: true,
        message:
          opts.action === 'create'
            ? `Created Hyper-V checkpoint "${snapName}" for "${vmName}".`
            : `Restored Hyper-V checkpoint "${snapName}" on "${vmName}".`,
      };
    }

    if (opts.hypervisor === 'virtualbox') {
      const vboxBin = resolveWindowsBinary('vboxmanage');
      const args =
        opts.action === 'create'
          ? ['snapshot', vmName, 'take', snapName]
          : ['snapshot', vmName, 'restore', snapName];
      await execFileAsync(vboxBin, args, { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() });
      return {
        ok: true,
        message: `VirtualBox snapshot "${opts.action}" completed for "${vmName}" (${snapName}).`,
      };
    }

    return { ok: false, message: 'Unsupported hypervisor for snapshots.' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Snapshot operation failed.',
    };
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildWindowsSandboxWsb(opts: {
  mappedHostFolder: string;
  readOnly: boolean;
  networking: boolean;
  vGpu: boolean;
  startupCommand?: string;
}): string {
  const folder = escapeXml(opts.mappedHostFolder.trim() || 'X:\\MD-Workspace');
  const lines = [
    '<Configuration>',
    `  <VGpu>${opts.vGpu ? 'Enable' : 'Disable'}</VGpu>`,
    `  <Networking>${opts.networking ? 'Enable' : 'Disable'}</Networking>`,
    '  <MappedFolders>',
    '    <MappedFolder>',
    `      <HostFolder>${folder}</HostFolder>`,
    '      <SandboxFolder>C:\\Users\\WDAGUtilityAccount\\Desktop\\MD-Workspace</SandboxFolder>',
    `      <ReadOnly>${opts.readOnly ? 'true' : 'false'}</ReadOnly>`,
    '    </MappedFolder>',
    '  </MappedFolders>',
  ];
  if (opts.startupCommand && opts.startupCommand.trim()) {
    lines.push('  <LogonCommand>');
    lines.push(`    <Command>${escapeXml(opts.startupCommand.trim())}</Command>`);
    lines.push('  </LogonCommand>');
  }
  lines.push('</Configuration>');
  return lines.join('\n') + '\n';
}

export async function runIsolatedSandbox(opts: {
  runtime: 'docker-pwsh' | 'docker-bash' | 'windows-sandbox-wsb';
  script: string;
  workspaceRoot: string;
  readOnlyMount: boolean;
  networking: boolean;
  vGpu?: boolean;
}): Promise<SandboxExecutionResult> {
  const started = Date.now();
  const cleanScript = opts.script.trim();

  if (opts.runtime === 'windows-sandbox-wsb') {
    const startupCmd = cleanScript
      ? `powershell.exe -NoExit -Command "${cleanScript.replace(/"/g, '\\"')}"`
      : undefined;
    const wsbXml = buildWindowsSandboxWsb({
      mappedHostFolder: opts.workspaceRoot,
      readOnly: opts.readOnlyMount,
      networking: opts.networking,
      vGpu: Boolean(opts.vGpu),
      startupCommand: startupCmd,
    });
    return {
      engine: 'windows-sandbox-wsb',
      ok: true,
      exitCode: 0,
      durationMs: Date.now() - started,
      stdout: 'Generated Windows Sandbox (.wsb) isolation profile. Save as moneydeck-sandbox.wsb on your Windows PC and double-click to boot a disposable VM.',
      stderr: '',
      wsbXml,
    };
  }

  // Ephemeral Docker container execution (auto-removed via --rm, memory/cpu capped)
  const image =
    opts.runtime === 'docker-pwsh' ? 'mcr.microsoft.com/powershell:lts-alpine-3.20' : 'alpine:3.20';
  const shellArgs =
    opts.runtime === 'docker-pwsh' ? ['pwsh', '-NoProfile', '-Command', cleanScript] : ['sh', '-c', cleanScript];
  const mountSpec = `${opts.workspaceRoot}:/workspace:${opts.readOnlyMount ? 'ro' : 'rw'}`;

  try {
    const { stdout, stderr } = await execFileAsync(
      resolveWindowsBinary('docker'),
      [
        'run',
        '--rm',
        '--memory=512m',
        '--cpus=1',
        '--pids-limit=64',
        ...(opts.networking ? [] : ['--network=none']),
        '-v',
        mountSpec,
        '-w',
        '/workspace',
        image,
        ...shellArgs,
      ],
      {
        timeout: 30_000,
        maxBuffer: 1024 * 1024 * 2,
        windowsHide: true,
        env: buildWindowsAugmentedEnv(),
      }
    );
    return {
      engine: 'docker-ephemeral',
      ok: true,
      exitCode: 0,
      durationMs: Date.now() - started,
      stdout,
      stderr,
    };
  } catch (err) {
    const e = err as { code?: string | number; stdout?: string; stderr?: string; message?: string };
    const missingDocker =
      e.code === 'ENOENT' || (e.message ?? '').toLowerCase().includes('enoent');
    if (missingDocker) {
      return {
        engine: 'preview-dry-run',
        ok: false,
        exitCode: 127,
        durationMs: Date.now() - started,
        stdout: '',
        stderr:
          'Docker CLI is not available in this preview host. On your local Windows PC with Docker Desktop running, MoneyDeck executes your script inside an ephemeral --rm container (--memory=512m, --network=none).',
        note: 'Switch runtime to "Windows Sandbox (.wsb)" to generate an isolated Windows Sandbox profile right now.',
      };
    }
    return {
      engine: 'docker-ephemeral',
      ok: false,
      exitCode: typeof e.code === 'number' ? e.code : 1,
      durationMs: Date.now() - started,
      stdout: e.stdout ?? '',
      stderr: e.stderr || e.message || 'Ephemeral sandbox execution failed.',
    };
  }
}

export async function installWslDistro(
  distro: string,
  webDownload = true
): Promise<WslInstallResult> {
  const cleanDistro = distro.trim();
  if (!isSafeWslDistroName(cleanDistro)) {
    return {
      ok: false,
      executedOnHost: false,
      distro: cleanDistro,
      command: '',
      message: 'Invalid WSL2 distribution name.',
    };
  }

  const args = ['--install', '-d', cleanDistro, ...(webDownload ? ['--web-download'] : [])];
  const command = `wsl.exe ${args.join(' ')}`;

  if (process.platform !== 'win32') {
    return {
      ok: true,
      executedOnHost: false,
      distro: cleanDistro,
      command,
      message: `Prepared automated WSL2 installer command (${command}). On your local Windows PC, MoneyDeck executes wsl.exe directly to download and register ${cleanDistro}.`,
    };
  }

  try {
    await execFileAsync(resolveWindowsBinary('wsl'), args, {
      ...EXEC_OPTS,
      timeout: 180_000,
      env: buildWindowsAugmentedEnv(),
    });
    return {
      ok: true,
      executedOnHost: true,
      distro: cleanDistro,
      command,
      message: `WSL2 distribution "${cleanDistro}" installation initiated via ${command}.`,
    };
  } catch (err) {
    return {
      ok: false,
      executedOnHost: true,
      distro: cleanDistro,
      command,
      message:
        err instanceof Error
          ? `WSL2 install notice: ${err.message}`
          : `Failed to install WSL2 distro "${cleanDistro}".`,
    };
  }
}

export function buildVmProvisionScript(
  payload: VmProvisionPayload,
  workspaceRoot = 'X:\\MD-Workspace'
): string {
  const err = validateVmProvisionPayload(payload);
  if (err) {
    throw new Error(err);
  }

  const vmName = payload.name.trim();
  const cpu = Math.round(payload.cpuCount);
  const memMb = Math.round(payload.memoryMb);
  const diskGb = Math.round(payload.diskGb);
  const switchName = payload.switchName?.trim() || '';
  const isoPath = payload.isoPath?.trim() || '';
  const baseDir = `${workspaceRoot.replace(/\/+$/, '')}\\VMs\\${vmName}`;

  if (payload.hypervisor === 'hyper-v') {
    const secureBootTemplate =
      payload.osPreset === 'windows-11' ? 'MicrosoftWindows' : 'MicrosoftUEFICertificateAuthority';
    const lines = [
      `# MoneyDeck Automated Hyper-V VM Provisioner (${payload.osPreset})`,
      '$ErrorActionPreference = "Stop"',
      `$VmName = "${vmName}"`,
      `$VmDir = "${baseDir}"`,
      '$VhdxPath = Join-Path $VmDir "$VmName.vhdx"',
      switchName
        ? `$SwitchName = "${switchName}"`
        : '$SwitchName = (Get-VMSwitch | Select-Object -First 1).Name',
      'New-Item -ItemType Directory -Force -Path $VmDir | Out-Null',
      `if ($SwitchName) { New-VM -Name $VmName -MemoryStartupBytes (${memMb}MB) -Generation 2 -NewVHDPath $VhdxPath -NewVHDSizeBytes (${diskGb}GB) -SwitchName $SwitchName } else { New-VM -Name $VmName -MemoryStartupBytes (${memMb}MB) -Generation 2 -NewVHDPath $VhdxPath -NewVHDSizeBytes (${diskGb}GB) }`,
      `Set-VMProcessor -VMName $VmName -Count ${cpu}`,
      `Set-VMFirmware -VMName $VmName -EnableSecureBoot On -SecureBootTemplate "${secureBootTemplate}"`,
    ];
    if (isoPath) {
      lines.push(`Add-VMDvdDrive -VMName $VmName -Path "${isoPath}"`);
    }
    lines.push('Checkpoint-VM -Name $VmName -SnapshotName "Clean-Provisioned"');
    if (payload.autoStart) {
      lines.push('Start-VM -Name $VmName');
    }
    return lines.join('\n') + '\n';
  }

  // VirtualBox automated provisioning script
  const vboxOsMap: Record<VmProvisionPayload['osPreset'], string> = {
    'ubuntu-24.04': 'Ubuntu_64',
    'debian-12': 'Debian_64',
    'windows-11': 'Windows11_64',
    'kali-linux': 'Debian_64',
  };
  const osType = vboxOsMap[payload.osPreset] || 'Ubuntu_64';
  const vdiPath = `${baseDir}\\${vmName}.vdi`;
  const lines = [
    `# MoneyDeck Automated VirtualBox VM Provisioner (${payload.osPreset})`,
    '$ErrorActionPreference = "Stop"',
    '$VBox = if (Test-Path "C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe") { "C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe" } else { "VBoxManage.exe" }',
    `New-Item -ItemType Directory -Force -Path "${baseDir}" | Out-Null`,
    `& $VBox createvm --name "${vmName}" --ostype "${osType}" --register`,
    `& $VBox modifyvm "${vmName}" --cpus ${cpu} --memory ${memMb} --vram 32 --nic1 nat --graphicscontroller vmsvga`,
    `& $VBox createmedium disk --filename "${vdiPath}" --size ${diskGb * 1024} --format VDI`,
    `& $VBox storagectl "${vmName}" --name "SATA" --add sata --controller IntelAhci`,
    `& $VBox storageattach "${vmName}" --storagectl "SATA" --port 0 --device 0 --type hdd --medium "${vdiPath}"`,
  ];
  if (isoPath) {
    lines.push(
      `& $VBox storageattach "${vmName}" --storagectl "SATA" --port 1 --device 0 --type dvddrive --medium "${isoPath}"`
    );
  }
  lines.push(`& $VBox snapshot "${vmName}" take "Clean-Provisioned"`);
  if (payload.autoStart) {
    lines.push(`& $VBox startvm "${vmName}" --type headless`);
  }
  return lines.join('\n') + '\n';
}

export async function provisionLocalVm(
  payload: VmProvisionPayload,
  workspaceRoot: string
): Promise<VmProvisionResult> {
  const err = validateVmProvisionPayload(payload);
  if (err) {
    return {
      ok: false,
      executedOnHost: false,
      message: err,
      powerShellScript: '',
    };
  }

  const powerShellScript = buildVmProvisionScript(payload, workspaceRoot);

  if (process.platform !== 'win32') {
    return {
      ok: true,
      executedOnHost: false,
      message: `Generated automated ${payload.hypervisor.toUpperCase()} provisioning script for "${payload.name}" (${payload.cpuCount} vCPU, ${payload.memoryMb} MB RAM, ${payload.diskGb} GB disk). On your local Windows PC, MoneyDeck provisions the VM, virtual disk, and initial checkpoint directly.`,
      powerShellScript,
    };
  }

  const vmName = payload.name.trim();
  const vmDir = path.join(workspaceRoot, 'VMs', vmName);

  try {
    fs.mkdirSync(vmDir, { recursive: true });

    if (payload.hypervisor === 'hyper-v') {
      const vhdxPath = path.join(vmDir, `${vmName}.vhdx`);
      const secureBootTemplate =
        payload.osPreset === 'windows-11'
          ? 'MicrosoftWindows'
          : 'MicrosoftUEFICertificateAuthority';
      const psCmd = [
        '$ErrorActionPreference = "Stop"',
        '$sw = if ($env:MD_VM_SWITCH) { $env:MD_VM_SWITCH } else { (Get-VMSwitch | Select-Object -First 1).Name }',
        'if ($sw) { New-VM -Name $env:MD_VM_NAME -MemoryStartupBytes ([int64]$env:MD_VM_MEM_BYTES) -Generation 2 -NewVHDPath $env:MD_VM_VHD_PATH -NewVHDSizeBytes ([int64]$env:MD_VM_DISK_BYTES) -SwitchName $sw | Out-Null } else { New-VM -Name $env:MD_VM_NAME -MemoryStartupBytes ([int64]$env:MD_VM_MEM_BYTES) -Generation 2 -NewVHDPath $env:MD_VM_VHD_PATH -NewVHDSizeBytes ([int64]$env:MD_VM_DISK_BYTES) | Out-Null }',
        'Set-VMProcessor -VMName $env:MD_VM_NAME -Count ([int]$env:MD_VM_CPU)',
        'Set-VMFirmware -VMName $env:MD_VM_NAME -EnableSecureBoot On -SecureBootTemplate $env:MD_VM_SB_TPL',
        'if ($env:MD_VM_ISO) { Add-VMDvdDrive -VMName $env:MD_VM_NAME -Path $env:MD_VM_ISO | Out-Null }',
        'Checkpoint-VM -Name $env:MD_VM_NAME -SnapshotName "Clean-Provisioned" | Out-Null',
        'if ($env:MD_VM_AUTOSTART -eq "1") { Start-VM -Name $env:MD_VM_NAME | Out-Null }',
      ].join('; ');

      await execFileAsync(
        getWindowsPsBin(),
        ['-NoProfile', '-NonInteractive', '-Command', psCmd],
        {
          ...EXEC_OPTS,
          timeout: 60_000,
          env: {
            ...buildWindowsAugmentedEnv(),
            MD_VM_NAME: vmName,
            MD_VM_MEM_BYTES: String(payload.memoryMb * 1024 * 1024),
            MD_VM_DISK_BYTES: String(payload.diskGb * 1024 * 1024 * 1024),
            MD_VM_VHD_PATH: vhdxPath,
            MD_VM_SWITCH: payload.switchName?.trim() || '',
            MD_VM_CPU: String(payload.cpuCount),
            MD_VM_SB_TPL: secureBootTemplate,
            MD_VM_ISO: payload.isoPath?.trim() || '',
            MD_VM_AUTOSTART: payload.autoStart ? '1' : '0',
          },
        }
      );

      return {
        ok: true,
        executedOnHost: true,
        message: `Provisioned Hyper-V VM "${vmName}" (${payload.cpuCount} vCPU, ${payload.memoryMb} MB RAM, ${payload.diskGb} GB VHDX) with initial checkpoint "Clean-Provisioned".`,
        powerShellScript,
      };
    }

    // VirtualBox execution via VBoxManage argument arrays (zero shell interpolation)
    const vboxBin = resolveWindowsBinary('vboxmanage');
    const vboxOsMap: Record<VmProvisionPayload['osPreset'], string> = {
      'ubuntu-24.04': 'Ubuntu_64',
      'debian-12': 'Debian_64',
      'windows-11': 'Windows11_64',
      'kali-linux': 'Debian_64',
    };
    const vdiPath = path.join(vmDir, `${vmName}.vdi`);

    const vboxOpts = { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() };
    await execFileAsync(
      vboxBin,
      ['createvm', '--name', vmName, '--ostype', vboxOsMap[payload.osPreset], '--register'],
      vboxOpts
    );
    await execFileAsync(
      vboxBin,
      [
        'modifyvm',
        vmName,
        '--cpus',
        String(payload.cpuCount),
        '--memory',
        String(payload.memoryMb),
        '--vram',
        '32',
        '--nic1',
        'nat',
      ],
      vboxOpts
    );
    await execFileAsync(
      vboxBin,
      [
        'createmedium',
        'disk',
        '--filename',
        vdiPath,
        '--size',
        String(payload.diskGb * 1024),
        '--format',
        'VDI',
      ],
      { ...vboxOpts, timeout: 45_000 }
    );
    await execFileAsync(
      vboxBin,
      ['storagectl', vmName, '--name', 'SATA', '--add', 'sata', '--controller', 'IntelAhci'],
      vboxOpts
    );
    await execFileAsync(
      vboxBin,
      [
        'storageattach',
        vmName,
        '--storagectl',
        'SATA',
        '--port',
        '0',
        '--device',
        '0',
        '--type',
        'hdd',
        '--medium',
        vdiPath,
      ],
      vboxOpts
    );
    if (payload.isoPath?.trim()) {
      await execFileAsync(
        vboxBin,
        [
          'storageattach',
          vmName,
          '--storagectl',
          'SATA',
          '--port',
          '1',
          '--device',
          '0',
          '--type',
          'dvddrive',
          '--medium',
          payload.isoPath.trim(),
        ],
        vboxOpts
      );
    }
    await execFileAsync(vboxBin, ['snapshot', vmName, 'take', 'Clean-Provisioned'], vboxOpts);
    if (payload.autoStart) {
      await execFileAsync(vboxBin, ['startvm', vmName, '--type', 'headless'], vboxOpts);
    }

    return {
      ok: true,
      executedOnHost: true,
      message: `Provisioned VirtualBox VM "${vmName}" (${payload.cpuCount} vCPU, ${payload.memoryMb} MB RAM, ${payload.diskGb} GB VDI) with initial snapshot "Clean-Provisioned".`,
      powerShellScript,
    };
  } catch (err) {
    return {
      ok: false,
      executedOnHost: true,
      message:
        err instanceof Error
          ? `Host hypervisor notice: ${err.message}. You can also run the generated PowerShell provisioning script below.`
          : 'Automated VM provisioning failed.',
      powerShellScript,
    };
  }
}

const SAFE_CIDR_SUBNET_REGEX =
  /^(?:\d{1,3}\.){3}\d{1,3}\/(?:8|16|24)$/;

export function validateHyperVSetupPayload(payload: HyperVSetupPayload): string | null {
  if (payload.createNatSwitch) {
    const sw = (payload.natSwitchName || '').trim();
    if (!isSafeVmOrSnapshotName(sw)) {
      return 'Invalid NAT Virtual Switch name (use letters, numbers, dashes, spaces, or underscores).';
    }
    const cidr = (payload.natSubnetCidr || '').trim();
    if (!SAFE_CIDR_SUBNET_REGEX.test(cidr)) {
      return 'NAT Subnet CIDR must be a valid IPv4 prefix such as 10.88.0.0/24 or 192.168.88.0/24.';
    }
    const ipPart = cidr.split('/')[0];
    const octets = ipPart.split('.').map(Number);
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return 'Invalid IPv4 octets in NAT Subnet CIDR.';
    }
  }
  return null;
}

export function parseHyperVHostStatusJson(
  stdout: string,
  workspaceRoot = 'X:\\MD-Workspace'
): HyperVHostStatus {
  const defaultRoot = workspaceRoot.replace(/\/+$/, '');
  const fallback: HyperVHostStatus = {
    platform: process.platform,
    windowsEdition:
      process.platform === 'win32'
        ? 'Windows Host'
        : `Host OS: ${process.platform} (Hyper-V requires Windows)`,
    cpuVirtualizationEnabled: false,
    featureState: process.platform === 'win32' ? 'Disabled' : 'NotSupported',
    vmmsServiceState: 'NotInstalled',
    vmcomputeServiceState: 'NotInstalled',
    hyperVAdminMember: false,
    enhancedSessionMode: false,
    virtualSwitches: [],
    defaultVhdPath: `${defaultRoot}\\VMs\\VHDs`,
    defaultVmPath: `${defaultRoot}\\VMs`,
    rebootPending: false,
    checkedAt: new Date().toISOString(),
  };

  const trimmed = stdout.trim();
  if (!trimmed) return fallback;

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const rawSwitches = Array.isArray(parsed.VirtualSwitches) ? parsed.VirtualSwitches : [];
    const virtualSwitches = rawSwitches
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s) => ({
        name: String(s.Name ?? 'Default Switch'),
        switchType: String(s.SwitchType ?? 'Internal'),
      }));

    const mapSvc = (v: unknown): 'Running' | 'Stopped' | 'NotInstalled' => {
      const s = String(v ?? '').toLowerCase();
      if (s === 'running' || s === '4') return 'Running';
      if (s === 'stopped' || s === '1') return 'Stopped';
      return 'NotInstalled';
    };

    const mapFeat = (v: unknown): HyperVHostStatus['featureState'] => {
      const s = String(v ?? '').toLowerCase();
      if (s === 'enabled') return 'Enabled';
      if (s === 'disabled') return 'Disabled';
      if (s === 'notsupported') return 'NotSupported';
      return 'Unknown';
    };

    return {
      platform: process.platform,
      windowsEdition: String(parsed.WindowsEdition || fallback.windowsEdition),
      cpuVirtualizationEnabled:
        typeof parsed.CpuVirtualizationEnabled === 'boolean'
          ? parsed.CpuVirtualizationEnabled
          : true,
      featureState: mapFeat(parsed.FeatureState),
      vmmsServiceState: mapSvc(parsed.VmmsServiceState),
      vmcomputeServiceState: mapSvc(parsed.VmcomputeServiceState),
      hyperVAdminMember: Boolean(parsed.HyperVAdminMember),
      enhancedSessionMode: Boolean(parsed.EnhancedSessionMode),
      virtualSwitches,
      defaultVhdPath: String(parsed.DefaultVhdPath || fallback.defaultVhdPath),
      defaultVmPath: String(parsed.DefaultVmPath || fallback.defaultVmPath),
      rebootPending: Boolean(parsed.RebootPending),
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}

export async function inspectHyperVHostStatus(
  workspaceRoot = 'X:\\MD-Workspace'
): Promise<HyperVHostStatus> {
  if (process.platform !== 'win32') {
    return parseHyperVHostStatusJson('', workspaceRoot);
  }

  try {
    const psCmd = [
      '$ErrorActionPreference = "SilentlyContinue"',
      '$os = Get-CimInstance Win32_OperatingSystem',
      '$cs = Get-CimInstance Win32_ComputerSystem',
      '$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1',
      '$feat = Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All',
      '$vmms = Get-Service -Name vmms',
      '$vmcomp = Get-Service -Name vmcompute',
      '$groupsOut = whoami /groups',
      '$isAdminMember = [bool](($groupsOut | Select-String -SimpleMatch "S-1-5-32-578") -or ($groupsOut | Select-String -SimpleMatch "S-1-5-32-544") -or ($groupsOut | Select-String -SimpleMatch "S-1-5-18"))',
      '$vmHost = Get-VMHost',
      '$switches = @(Get-VMSwitch | ForEach-Object { [PSCustomObject]@{ Name=[string]$_.Name; SwitchType=[string]$_.SwitchType } })',
      '[PSCustomObject]@{',
      '  WindowsEdition = [string]$os.Caption;',
      '  CpuVirtualizationEnabled = [bool]($cpu.VirtualizationFirmwareEnabled -or $cs.HypervisorPresent);',
      '  FeatureState = if ($feat) { [string]$feat.State } else { "Disabled" };',
      '  VmmsServiceState = if ($vmms) { [string]$vmms.Status } else { "NotInstalled" };',
      '  VmcomputeServiceState = if ($vmcomp) { [string]$vmcomp.Status } else { "NotInstalled" };',
      '  HyperVAdminMember = $isAdminMember;',
      '  EnhancedSessionMode = if ($vmHost) { [bool]$vmHost.EnableEnhancedSessionMode } else { $false };',
      '  VirtualSwitches = $switches;',
      '  DefaultVhdPath = if ($vmHost) { [string]$vmHost.VirtualHardDiskPath } else { "" };',
      '  DefaultVmPath = if ($vmHost) { [string]$vmHost.VirtualMachinePath } else { "" };',
      '  RebootPending = [bool]($feat -and $feat.RestartNeeded)',
      '} | ConvertTo-Json -Depth 4 -Compress',
    ].join('; ');

    const { stdout } = await execFileAsync(
      getWindowsPsBin(),
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { ...EXEC_OPTS, env: buildWindowsAugmentedEnv() }
    );
    return parseHyperVHostStatusJson(stdout, workspaceRoot);
  } catch {
    return parseHyperVHostStatusJson('', workspaceRoot);
  }
}

export function buildHyperVSetupScript(
  payload: HyperVSetupPayload,
  workspaceRoot = 'X:\\MD-Workspace'
): string {
  const err = validateHyperVSetupPayload(payload);
  if (err) {
    throw new Error(err);
  }

  const cleanRoot = workspaceRoot.replace(/\/+$/, '');
  const vmPath = `${cleanRoot}\\VMs`;
  const vhdPath = `${cleanRoot}\\VMs\\VHDs`;
  const switchName = (payload.natSwitchName || 'MoneyDeck-NAT-Switch').trim();
  const subnetCidr = (payload.natSubnetCidr || '10.88.0.0/24').trim();
  const [subnetIp, prefixLenStr] = subnetCidr.split('/');
  const octets = subnetIp.split('.');
  const gatewayIp = `${octets[0]}.${octets[1]}.${octets[2]}.1`;
  const prefixLen = Number(prefixLenStr || 24);

  const lines: string[] = [
    '# ============================================================================',
    '# MoneyDeck Automated Hyper-V Service Installer & Host Configurator',
    '# Safely checks if Hyper-V (vmms) is installed, enables missing Windows features,',
    '# starts services, grants Hyper-V Administrators access, and configures storage/NAT.',
    '# ============================================================================',
    '$ErrorActionPreference = "Stop"',
    '$RebootNeeded = $false',
    '',
    '# 0. Verify Administrator elevation',
    '$CurrentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())',
    'if (-not $CurrentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {',
    '  Write-Warning "Please run this script in an Elevated PowerShell (Run as Administrator)."',
    '}',
  ];

  if (payload.includeWindowsHomeDism) {
    lines.push(
      '',
      '# 1A. Windows Home Edition Support: Inject Hyper-V servicing MUM packages if needed',
      '$OsCaption = (Get-CimInstance Win32_OperatingSystem).Caption',
      'if ($OsCaption -match "Home") {',
      '  Write-Host "[MoneyDeck] Windows Home detected — registering Hyper-V MUM servicing packages via DISM..." -ForegroundColor Cyan',
      '  $Packages = Get-ChildItem "$env:SystemRoot\\servicing\\Packages\\*Hyper-V*.mum" -ErrorAction SilentlyContinue',
      '  foreach ($Pkg in $Packages) {',
      '    dism.exe /Online /NoRestart /Add-Package:"$($Pkg.FullName)" | Out-Null',
      '  }',
      '}'
    );
  }

  if (payload.enableHyperVFeature) {
    lines.push(
      '',
      '# 1. Check and install Microsoft-Hyper-V-All if vmms service is missing or feature is disabled',
      '$VmmsSvc = Get-Service -Name vmms -ErrorAction SilentlyContinue',
      '$HyperVFeature = Get-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -ErrorAction SilentlyContinue',
      'if ((-not $VmmsSvc) -or ($HyperVFeature -and $HyperVFeature.State -ne "Enabled")) {',
      '  Write-Host "[MoneyDeck] Hyper-V service (vmms) is not installed — enabling Microsoft-Hyper-V-All..." -ForegroundColor Green',
      '  $FeatRes = Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -All -NoRestart',
      '  if ($FeatRes.RestartNeeded) {',
      '    $RebootNeeded = $true',
      '    Write-Warning "[MoneyDeck] Hyper-V hypervisor binaries installed. A system reboot is required to complete hypervisor initialization."',
      '  }',
      '} else {',
      '  Write-Host "[MoneyDeck] Microsoft-Hyper-V-All feature is already installed." -ForegroundColor Green',
      '}'
    );
  }

  if (payload.ensureVmmsServiceRunning) {
    lines.push(
      '',
      '# 2. Ensure Hyper-V Virtual Machine Management (vmms) & Host Compute (vmcompute) services are Automatic & Running',
      'foreach ($SvcName in @("vmms", "vmcompute")) {',
      '  $Svc = Get-Service -Name $SvcName -ErrorAction SilentlyContinue',
      '  if ($Svc) {',
      '    try {',
      '      Set-Service -Name $SvcName -StartupType Automatic -ErrorAction Stop',
      '      if ($Svc.Status -ne "Running") {',
      '        Start-Service -Name $SvcName -ErrorAction Stop',
      '        Write-Host "[MoneyDeck] Started service: $SvcName" -ForegroundColor Green',
      '      }',
      '    } catch {',
      '      Write-Warning "[MoneyDeck] Could not start $SvcName yet (reboot may be required first): $($_.Exception.Message)"',
      '    }',
      '  }',
      '}'
    );
  }

  if (payload.addCurrentUserToHyperVAdmins) {
    lines.push(
      '',
      '# 3. Add active Windows user to Hyper-V Administrators group (language-independent SID S-1-5-32-578)',
      '$TargetUser = "$env:USERDOMAIN\\$env:USERNAME"',
      'if (($env:USERNAME -like "*$") -or ($env:USERNAME -eq "SYSTEM")) {',
      '  $InteractiveUser = (Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue).UserName',
      '  if ($InteractiveUser) { $TargetUser = $InteractiveUser } else { $TargetUser = "" }',
      '}',
      'if ($TargetUser) {',
      '  try {',
      '    $HvGroup = Get-LocalGroup -SID "S-1-5-32-578" -ErrorAction SilentlyContinue',
      '    if ($HvGroup) {',
      '      Add-LocalGroupMember -Group $HvGroup.Name -Member $TargetUser -ErrorAction SilentlyContinue',
      '      Write-Host "[MoneyDeck] Verified $TargetUser in $($HvGroup.Name) (S-1-5-32-578)." -ForegroundColor Green',
      '    }',
      '  } catch {}',
      '}'
    );
  }

  if (payload.configureWorkspaceStoragePaths || payload.enableEnhancedSessionMode) {
    lines.push(
      '',
      '# 4. Configure Hyper-V Host default VM/VHDX paths and Enhanced Session Mode',
      'if (Get-Command Set-VMHost -ErrorAction SilentlyContinue) {'
    );
    if (payload.configureWorkspaceStoragePaths) {
      lines.push(
        `  New-Item -ItemType Directory -Force -Path "${vmPath}" | Out-Null`,
        `  New-Item -ItemType Directory -Force -Path "${vhdPath}" | Out-Null`,
        `  Set-VMHost -VirtualMachinePath "${vmPath}" -VirtualHardDiskPath "${vhdPath}"`,
        `  Write-Host "[MoneyDeck] Configured Hyper-V storage paths in ${vmPath}" -ForegroundColor Green`
      );
    }
    if (payload.enableEnhancedSessionMode) {
      lines.push(
        '  Set-VMHost -EnableEnhancedSessionMode $true',
        '  Write-Host "[MoneyDeck] Enabled Hyper-V Enhanced Session Mode (clipboard & drive redirection)." -ForegroundColor Green'
      );
    }
    lines.push('}');
  }

  if (payload.createNatSwitch) {
    lines.push(
      '',
      `# 5. Provision dedicated Internal NAT Virtual Switch ("${switchName}" -> ${subnetCidr})`,
      'if (Get-Command Get-VMSwitch -ErrorAction SilentlyContinue) {',
      `  $ExistingSwitch = Get-VMSwitch -Name "${switchName}" -ErrorAction SilentlyContinue`,
      '  if (-not $ExistingSwitch) {',
      `    New-VMSwitch -SwitchName "${switchName}" -SwitchType Internal | Out-Null`,
      `    $Adapter = Get-NetAdapter | Where-Object { $_.Name -like "*${switchName}*" } | Select-Object -First 1`,
      '    if ($Adapter) {',
      `      New-NetIPAddress -IPAddress "${gatewayIp}" -PrefixLength ${prefixLen} -InterfaceIndex $Adapter.ifIndex -ErrorAction SilentlyContinue | Out-Null`,
      '    }',
      `    if (-not (Get-NetNat -Name "${switchName}-NAT" -ErrorAction SilentlyContinue)) {`,
      `      New-NetNat -Name "${switchName}-NAT" -InternalIPInterfaceAddressPrefix "${subnetCidr}" | Out-Null`,
      '    }',
      `    Write-Host "[MoneyDeck] Created Internal NAT Switch '${switchName}' (${gatewayIp}/${prefixLen})." -ForegroundColor Green`,
      '  } else {',
      `    Write-Host "[MoneyDeck] Virtual Switch '${switchName}' already exists." -ForegroundColor Green`,
      '  }',
      '}'
    );
  }

  lines.push(
    '',
    'Write-Host "[MoneyDeck] Hyper-V installation & host configuration complete!" -ForegroundColor Green'
  );

  return lines.join('\n') + '\n';
}

export async function installAndConfigureHyperV(
  payload: HyperVSetupPayload,
  workspaceRoot = 'X:\\MD-Workspace'
): Promise<HyperVSetupResult> {
  const err = validateHyperVSetupPayload(payload);
  if (err) {
    return {
      ok: false,
      executedOnHost: false,
      rebootRequired: false,
      message: err,
      powerShellScript: '',
    };
  }

  const powerShellScript = buildHyperVSetupScript(payload, workspaceRoot);

  if (process.platform !== 'win32') {
    const realStatus = await inspectHyperVHostStatus(workspaceRoot);
    return {
      ok: true,
      executedOnHost: false,
      rebootRequired: false,
      message: `Wygenerowano skrypt install-configure-hyperv.ps1. Na hoście ${process.platform} PowerShell nie został uruchomiony — uruchom skrypt lokalnie na Windows PC.`,
      powerShellScript,
      status: realStatus,
    };
  }

  const tempScriptPath = path.join(
    os.tmpdir(),
    `moneydeck-hyperv-${crypto.randomBytes(6).toString('hex')}.ps1`
  );
  try {
    fs.writeFileSync(tempScriptPath, `\uFEFF${powerShellScript}`, 'utf8');
    await execFileAsync(
      getWindowsPsBin(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tempScriptPath],
      {
        ...EXEC_OPTS,
        timeout: 180_000,
        env: buildWindowsAugmentedEnv(),
      }
    );
    const updatedStatus = await inspectHyperVHostStatus(workspaceRoot);
    return {
      ok: true,
      executedOnHost: true,
      rebootRequired: updatedStatus.rebootPending,
      message: updatedStatus.rebootPending
        ? 'Hyper-V został zainstalowany i skonfigurowany. Wymagany jest restart systemu Windows, aby aktywować hypervisor.'
        : 'Usługa Hyper-V (vmms) została sprawdzona, uruchomiona i skonfigurowana pomyślnie.',
      powerShellScript,
      status: updatedStatus,
    };
  } catch (e) {
    const updatedStatus = await inspectHyperVHostStatus(workspaceRoot);
    return {
      ok: false,
      executedOnHost: true,
      rebootRequired: updatedStatus.rebootPending,
      message:
        e instanceof Error
          ? `Instalacja Hyper-V wymaga uprawnień Administratora (Elevated PowerShell): ${e.message}. Pobierz lub załaduj wygenerowany skrypt poniżej.`
          : 'Nie udało się automatycznie skonfigurować Hyper-V.',
      powerShellScript,
      status: updatedStatus,
    };
  } finally {
    try {
      fs.unlinkSync(tempScriptPath);
    } catch {
      // Ignore temp cleanup errors
    }
  }
}

export function parseWslConfigText(raw: string, configPath: string): WslConfigSettings {
  let memory = '8GB';
  let processors = Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)));
  let swap = '2GB';
  let localhostForwarding = true;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';') || trimmed.startsWith('[')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim().toLowerCase();
    const v = trimmed.slice(eq + 1).trim();
    if (k === 'memory' && v) memory = v;
    else if (k === 'processors' && Number.isFinite(Number(v))) processors = Math.max(1, Math.min(32, Math.round(Number(v))));
    else if (k === 'swap' && v) swap = v;
    else if (k === 'localhostforwarding') localhostForwarding = v.toLowerCase() !== 'false';
  }

  return { memory, processors, swap, localhostForwarding, rawContent: raw, configPath };
}

export function buildWslConfigText(settings: {
  memory: string;
  processors: number;
  swap: string;
  localhostForwarding: boolean;
}): string {
  const mem = /^\d+(?:GB|MB)$/i.test(settings.memory.trim()) ? settings.memory.trim().toUpperCase() : '8GB';
  const swap = /^\d+(?:GB|MB)$/i.test(settings.swap.trim()) ? settings.swap.trim().toUpperCase() : '2GB';
  const procs = Math.max(1, Math.min(32, Math.round(Number(settings.processors) || 4)));
  return [
    '# Managed by MoneyDeck — Restart WSL2 (`wsl --shutdown`) to apply changes',
    '[wsl2]',
    `memory=${mem}`,
    `processors=${procs}`,
    `swap=${swap}`,
    `localhostForwarding=${settings.localhostForwarding ? 'true' : 'false'}`,
    '',
  ].join('\n');
}

export function readWslConfig(workspaceRoot: string): WslConfigSettings {
  const configPath =
    process.platform === 'win32'
      ? path.join(os.homedir(), '.wslconfig')
      : path.join(workspaceRoot, '.wslconfig.preview');
  let raw = '';
  try {
    if (fs.existsSync(configPath)) {
      raw = fs.readFileSync(configPath, 'utf8');
    }
  } catch {
    raw = '';
  }
  if (!raw) {
    raw = buildWslConfigText({
      memory: '8GB',
      processors: Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2))),
      swap: '2GB',
      localhostForwarding: true,
    });
  }
  return parseWslConfigText(raw, configPath);
}

export function writeWslConfig(
  workspaceRoot: string,
  payload: { memory: string; processors: number; swap: string; localhostForwarding: boolean }
): { ok: boolean; config: WslConfigSettings; message: string } {
  const configPath =
    process.platform === 'win32'
      ? path.join(os.homedir(), '.wslconfig')
      : path.join(workspaceRoot, '.wslconfig.preview');
  const content = buildWslConfigText(payload);
  try {
    fs.writeFileSync(configPath, content, 'utf8');
    return {
      ok: true,
      config: parseWslConfigText(content, configPath),
      message:
        process.platform === 'win32'
          ? `Saved ${configPath}. Run "Shutdown All WSL" to apply new RAM/CPU limits.`
          : `Saved preview .wslconfig (${configPath}). On Windows, this writes directly to %USERPROFILE%\\.wslconfig.`,
    };
  } catch (err) {
    return {
      ok: false,
      config: readWslConfig(workspaceRoot),
      message: err instanceof Error ? err.message : 'Failed to write .wslconfig.',
    };
  }
}

