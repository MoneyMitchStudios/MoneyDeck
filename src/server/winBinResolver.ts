import fs from 'node:fs';
import path from 'node:path';

export type WindowsToolName =
  | 'pwsh'
  | 'powershell'
  | 'git'
  | 'docker'
  | 'wsl'
  | 'vboxmanage'
  | 'nvidia-smi'
  | 'netsh'
  | 'arp'
  | 'adb'
  | 'fastboot'
  | 'scrcpy'
  | 'node'
  | 'npm'
  | 'ollama'
  | 'lms'
  | 'cmd'
  | 'taskkill'
  | 'choco';

/**
 * Discovers common Windows user-profile tool folders so services running under
 * NSSM LocalSystem still locate user-installed CLI tools (Android SDK, Ollama,
 * VS Code, Python, WinGet portable packages, WindowsApps).
 */
function discoverUserProfileToolDirs(onlySubpaths?: string[]): string[] {
  if (process.platform !== 'win32') return [];
  const dirs: string[] = [];
  const subpaths = onlySubpaths ?? [
    'AppData\\Local\\Android\\Sdk\\platform-tools',
    'AppData\\Local\\Microsoft\\WindowsApps',
    'AppData\\Local\\Programs\\Ollama',
    'AppData\\Local\\Programs\\LM Studio\\resources\\app\\.webpack',
    '.lmstudio\\bin',
    '.cache\\lm-studio\\bin',
    'AppData\\Local\\Programs\\Git\\cmd',
    'AppData\\Local\\Programs\\Microsoft VS Code\\bin',
  ];

  try {
    const usersRoot = 'C:\\Users';
    if (!fs.existsSync(usersRoot)) return dirs;
    for (const entry of fs.readdirSync(usersRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (/^(Public|Default|Default User|All Users)$/i.test(entry.name)) continue;
      const userDir = path.join(usersRoot, entry.name);
      for (const rel of subpaths) {
        dirs.push(path.join(userDir, rel));
      }
    }
  } catch {
    // Ignore permission errors scanning C:\Users
  }
  return dirs;
}

/**
 * Resolves standard Windows executable paths even when MoneyDeck runs inside
 * an NSSM LocalSystem Windows Service with a minimal inherited PATH.
 */
export function resolveWindowsBinary(
  tool: WindowsToolName,
  platform: NodeJS.Platform = process.platform,
  existsFn: (p: string) => boolean = fs.existsSync
): string {
  if (platform !== 'win32') {
    if (tool === 'vboxmanage') return 'VBoxManage';
    return tool;
  }

  const winJoin = path.win32.join;
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const sys32 = winJoin(sysRoot, 'System32');
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const candidates: string[] = [];

  switch (tool) {
    case 'pwsh':
      candidates.push(
        winJoin(programFiles, 'PowerShell', '7', 'pwsh.exe'),
        winJoin(programFiles, 'PowerShell', '7-preview', 'pwsh.exe'),
        winJoin(sys32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      );
      break;
    case 'powershell':
      candidates.push(winJoin(sys32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
      break;
    case 'git':
      candidates.push(
        winJoin(programFiles, 'Git', 'cmd', 'git.exe'),
        winJoin(programFiles, 'Git', 'bin', 'git.exe'),
        winJoin(programFilesX86, 'Git', 'cmd', 'git.exe'),
        ...discoverUserProfileToolDirs(['AppData\\Local\\Programs\\Git\\cmd']).map((d) =>
          winJoin(d, 'git.exe')
        )
      );
      break;
    case 'docker':
      candidates.push(
        winJoin(programFiles, 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'),
        'C:\\ProgramData\\chocolatey\\bin\\docker.exe'
      );
      break;
    case 'wsl':
      candidates.push(
        winJoin(programFiles, 'WSL', 'wsl.exe'),
        winJoin(sys32, 'wsl.exe')
      );
      break;
    case 'vboxmanage':
      candidates.push(
        winJoin(programFiles, 'Oracle', 'VirtualBox', 'VBoxManage.exe'),
        winJoin(programFilesX86, 'Oracle', 'VirtualBox', 'VBoxManage.exe')
      );
      break;
    case 'nvidia-smi':
      candidates.push(
        winJoin(sys32, 'nvidia-smi.exe'),
        winJoin(programFiles, 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')
      );
      // Modern NVIDIA DCH drivers may place nvidia-smi.exe inside DriverStore\FileRepository\nv*
      try {
        const repoDir = winJoin(sys32, 'DriverStore', 'FileRepository');
        if (existsFn(repoDir)) {
          for (const entry of fs.readdirSync(repoDir, { withFileTypes: true })) {
            if (entry.isDirectory() && /^nv/i.test(entry.name)) {
              candidates.push(winJoin(repoDir, entry.name, 'nvidia-smi.exe'));
            }
          }
        }
      } catch {
        // ignore DriverStore scan errors
      }
      break;
    case 'netsh':
      candidates.push(winJoin(sys32, 'netsh.exe'));
      break;
    case 'arp':
      candidates.push(winJoin(sys32, 'arp.exe'));
      break;
    case 'node':
      candidates.push(
        winJoin(programFiles, 'nodejs', 'node.exe'),
        winJoin(programFilesX86, 'nodejs', 'node.exe')
      );
      break;
    case 'npm':
      candidates.push(
        winJoin(programFiles, 'nodejs', 'npm.cmd'),
        winJoin(programFilesX86, 'nodejs', 'npm.cmd')
      );
      break;
    case 'cmd':
      candidates.push(winJoin(sys32, 'cmd.exe'));
      break;
    case 'taskkill':
      candidates.push(winJoin(sys32, 'taskkill.exe'));
      break;
    case 'choco':
      candidates.push(
        'C:\\ProgramData\\chocolatey\\bin\\choco.exe',
        'C:\\ProgramData\\chocolatey\\choco.exe'
      );
      break;
    case 'ollama':
      candidates.push(
        winJoin(programFiles, 'Ollama', 'ollama.exe'),
        ...discoverUserProfileToolDirs(['AppData\\Local\\Programs\\Ollama']).map((d) =>
          winJoin(d, 'ollama.exe')
        )
      );
      break;
    case 'lms':
      candidates.push(
        winJoin(programFiles, 'LM Studio', 'resources', 'app', '.webpack', 'lms.exe'),
        ...discoverUserProfileToolDirs([
          'AppData\\Local\\Programs\\LM Studio\\resources\\app\\.webpack',
          '.lmstudio\\bin',
          '.cache\\lm-studio\\bin',
        ]).map((d) => winJoin(d, 'lms.exe'))
      );
      break;
    case 'adb':
    case 'fastboot':
    case 'scrcpy': {
      const exeName = `${tool}.exe`;
      candidates.push(
        winJoin('C:\\platform-tools', exeName),
        winJoin('C:\\MoneyDeck\\tools\\platform-tools', exeName),
        path.resolve(process.cwd(), 'tools', 'platform-tools', exeName),
        winJoin('C:\\ProgramData\\chocolatey\\bin', exeName),
        ...discoverUserProfileToolDirs(['AppData\\Local\\Android\\Sdk\\platform-tools']).map((d) =>
          winJoin(d, exeName)
        )
      );
      if (process.env.LOCALAPPDATA) {
        candidates.push(winJoin(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', exeName));
      }
      // Scan WinGet portable packages under C:\Users\<user> for ADB / scrcpy
      try {
        const usersRoot = 'C:\\Users';
        if (existsFn(usersRoot)) {
          for (const entry of fs.readdirSync(usersRoot, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const wingetPkgs = winJoin(
              usersRoot,
              entry.name,
              'AppData',
              'Local',
              'Microsoft',
              'WinGet',
              'Packages'
            );
            if (!existsFn(wingetPkgs)) continue;
            try {
              for (const pkg of fs.readdirSync(wingetPkgs, { withFileTypes: true })) {
                if (!pkg.isDirectory()) continue;
                if (pkg.name.startsWith('Google.PlatformTools')) {
                  candidates.push(winJoin(wingetPkgs, pkg.name, 'platform-tools', exeName));
                }
                if (tool === 'scrcpy' && pkg.name.startsWith('Genymobile.scrcpy')) {
                  const pkgRoot = winJoin(wingetPkgs, pkg.name);
                  candidates.push(winJoin(pkgRoot, exeName));
                  try {
                    for (const sub of fs.readdirSync(pkgRoot, { withFileTypes: true })) {
                      if (sub.isDirectory()) {
                        candidates.push(winJoin(pkgRoot, sub.name, exeName));
                      }
                    }
                  } catch {
                    // ignore
                  }
                }
              }
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // ignore
      }
      break;
    }
  }

  for (const candidate of candidates) {
    try {
      if (existsFn(candidate)) {
        return candidate;
      }
    } catch {
      // ignore
    }
  }

  return tool === 'vboxmanage' ? 'VBoxManage.exe' : `${tool}.exe`;
}

/**
 * Returns a child process environment whose PATH includes standard Windows
 * system, developer, and local tool directories so commands launched from
 * an NSSM LocalSystem Windows Service find adb, git, docker, node, pwsh,
 * VBoxManage, nvidia-smi, and ollama reliably.
 */
export function buildWindowsAugmentedEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  existsFn: (p: string) => boolean = fs.existsSync
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  if (platform !== 'win32') return env;

  const winJoin = path.win32.join;
  const sysRoot = env.SystemRoot || 'C:\\Windows';
  const programFiles = env.ProgramFiles || 'C:\\Program Files';

  const extraDirs: string[] = [
    'C:\\platform-tools',
    'C:\\MoneyDeck\\tools\\platform-tools',
    'C:\\MoneyDeck\\tools\\nssm',
    path.resolve(process.cwd(), 'tools', 'platform-tools'),
    winJoin(programFiles, 'PowerShell', '7'),
    winJoin(programFiles, 'nodejs'),
    winJoin(programFiles, 'Git', 'cmd'),
    winJoin(programFiles, 'Git', 'bin'),
    winJoin(programFiles, 'Docker', 'Docker', 'resources', 'bin'),
    winJoin(programFiles, 'Oracle', 'VirtualBox'),
    winJoin(programFiles, 'WSL'),
    winJoin(programFiles, 'NVIDIA Corporation', 'NVSMI'),
    winJoin(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0'),
    'C:\\ProgramData\\chocolatey\\bin',
    ...discoverUserProfileToolDirs([
      'scoop\\shims',
      'AppData\\Local\\Android\\Sdk\\platform-tools',
      'AppData\\Local\\Microsoft\\WindowsApps',
      'AppData\\Local\\Programs\\Ollama',
      'AppData\\Local\\Programs\\LM Studio\\resources\\app\\.webpack',
      '.lmstudio\\bin',
      '.cache\\lm-studio\\bin',
      'AppData\\Local\\Programs\\Git\\cmd',
      'AppData\\Local\\Programs\\Microsoft VS Code\\bin',
    ]),
  ];

  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path';
  const currentPath = env[pathKey] ?? '';
  const existingSet = new Set(
    currentPath
      .split(';')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean)
  );

  const additions = extraDirs.filter((dir) => {
    try {
      return existsFn(dir) && !existingSet.has(dir.toLowerCase());
    } catch {
      return false;
    }
  });

  if (additions.length > 0) {
    env[pathKey] = currentPath ? `${currentPath};${additions.join(';')}` : additions.join(';');
  }
  return env;
}

/**
 * Determines whether a PowerShell command should be executed via a temporary
 * UTF-8 BOM .ps1 file (-File) instead of inline -Command to avoid Windows
 * CreateProcess quoting, newline, and command-line length corruption.
 */
export function shouldRunAsTempPs1Script(command: string): boolean {
  const trimmed = command.trim();
  return trimmed.includes('\n') || trimmed.includes('\r') || trimmed.length > 1200;
}
