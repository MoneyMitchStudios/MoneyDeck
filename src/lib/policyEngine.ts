import type {
  AppPermission,
  ExecutionMode,
  PolicyDecision,
  PolicyEvaluation,
  RiskTier,
} from '../types/moneydeck.ts';

const READ_ONLY_HEADS = new Set([
  'get-date',
  'get-location',
  'get-childitem',
  'get-process',
  'get-service',
  'get-computerinfo',
  'get-volume',
  'get-disk',
  'get-nettcpconnection',
  'get-netipaddress',
  'get-content',
  'get-history',
  'get-host',
  'get-module',
  'get-command',
  'get-help',
  'get-variable',
  'test-path',
  'test-connection',
  'pwd',
  'ls',
  'dir',
  'whoami',
  'hostname',
  'uname',
  'uptime',
  'df',
  'ps',
  'cat',
  'echo',
  'write-output',
  'select-object',
]);

const DESTRUCTIVE_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  { regex: /\bformat-volume\b/i, reason: 'Formats storage volumes and destroys disk data.' },
  { regex: /\bclear-disk\b/i, reason: 'Wipes disk partition tables.' },
  { regex: /\bremove-item\b[^\n]*-recurse[^\n]*-force/i, reason: 'Recursive forced file deletion.' },
  { regex: /\brm\s+(-rf|-fr)\s+(\/|~|\*|\.\.)/i, reason: 'Recursive deletion targeting broad paths.' },
  { regex: /\b(shutdown|restart-computer|stop-computer)\b/i, reason: 'Shuts down or restarts the host machine.' },
  { regex: /\b(invoke-expression|iex)\b/i, reason: 'Dynamic script execution (Invoke-Expression) can run arbitrary uninspected code.' },
  { regex: /\b(reg\s+delete|remove-itemproperty)\b/i, reason: 'Modifies or deletes Windows Registry keys.' },
  { regex: /\bset-executionpolicy\s+bypass\b/i, reason: 'Bypasses PowerShell script execution policy globally.' },
  { regex: /\b(mkfs|dd\s+if=|wipefs)\b/i, reason: 'Low-level disk overwrite operation.' },
  { regex: /\bnet\s+user\b[^\n]*\/(add|delete)/i, reason: 'Creates or deletes OS user accounts.' },
  {
    regex: /\b(fastboot\s+(flash|erase|oem\s+unlock|flashing\s+unlock)|adb\s+[^\n]*\b(recovery\s+--wipe_data|shell\s+rm\s+-rf))\b/i,
    reason: 'Flashes or wipes Android partitions or recursively deletes device storage.',
  },
];

const ELEVATED_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  { regex: /\b(stop-process|kill|taskkill)\b/i, reason: 'Terminates active system or application processes.' },
  { regex: /\b(start-service|stop-service|restart-service|set-service)\b/i, reason: 'Modifies running Windows services.' },
  { regex: /\b(new-netfirewallrule|set-netfirewallprofile|remove-netfirewallrule)\b/i, reason: 'Alters system firewall rules.' },
  { regex: /\b(winget\s+(install|uninstall|upgrade)|choco\s+(install|uninstall))\b/i, reason: 'Installs or removes host software packages.' },
  { regex: /\b(remove-item|del|erase|rmdir|rm)\b/i, reason: 'Deletes files or directories.' },
  { regex: /\b(set-content|out-file|add-content|move-item|rename-item)\b/i, reason: 'Writes or relocates files on disk.' },
  { regex: /\b(docker\s+(rm|rmi|stop|kill|system\s+prune|compose\s+down))\b/i, reason: 'Stops or removes Docker containers or images.' },
  { regex: /\b(git\s+(push|reset|clean|rebase|checkout\s+--))\b/i, reason: 'Mutates Git history, remote branches, or discards local work.' },
  { regex: /\b(npm\s+(install|uninstall|publish)|npx)\b/i, reason: 'Installs or executes third-party npm packages.' },
  { regex: /\b(start-process|code|cursor|explorer)\b/i, reason: 'Launches an external desktop application.' },
  {
    regex: /\b(adb\s+([^\n]*\b(install|uninstall|push|remount|root|reboot|tcpip|pair|connect|shell\s+(pm\s+(clear|uninstall|grant|revoke)|am\s+(force-stop|start)|input\s+|settings\s+put))))\b/i,
    reason: 'Modifies Android device packages, permissions, system settings, or power state over ADB.',
  },
];

const READ_ONLY_SUBCOMMAND_REGEX: RegExp[] = [
  /^git\s+(status|log|diff|branch|show|rev-parse|remote\s+-v)\b/i,
  /^node\s+(-v|--version)\s*$/i,
  /^npm\s+(-v|--version|list|ls|outdated|audit)\b/i,
  /^python3?\s+(--version|-V)\s*$/i,
  /^docker\s+(ps|images|info|version|stats\s+--no-stream)\b/i,
  /^winget\s+(list|search|show|--version)\b/i,
  /^code\s+(--version|--list-extensions)\b/i,
  /^dotnet\s+(--info|--version|--list-sdks)\b/i,
  /^adb\s+(-s\s+[\w.:-]+\s+)?(devices|version|get-state|get-serialno|logcat\s+-d|shell\s+(getprop|dumpsys|pm\s+list|top\s+-n\s+1|df|ip\s+|cat\s+\/proc|uname|uptime|id|whoami))\b/i,
  /^fastboot\s+(devices|--version|getvar\s+all)\b/i,
];

const SHELL_CHAINING_REGEX = /(?:;|&&|\|\||\$\(|`|\|\s*(?:iex|invoke-expression|sh|bash|cmd|powershell|pwsh))/i;

export function extractCommandHead(rawCommand: string): string {
  const trimmed = rawCommand.trim();
  if (!trimmed) return '';
  const withoutPrefix = trimmed.replace(/^&\s+/, '').trim();
  const firstToken = withoutPrefix.split(/\s+/)[0] ?? '';
  return firstToken.replace(/^['"]|['"]$/g, '').toLowerCase();
}

export function matchAppPermission(
  rawCommand: string,
  apps: AppPermission[]
): AppPermission | null {
  const head = extractCommandHead(rawCommand);
  const lowerCmd = rawCommand.trim().toLowerCase();
  if (!head) return null;

  for (const app of apps) {
    const exe = app.executable.toLowerCase();
    if (head === exe || head === `${exe}.exe`) {
      return app;
    }
    for (const alias of app.aliases) {
      const normalizedAlias = alias.toLowerCase();
      if (
        head === normalizedAlias ||
        head === `${normalizedAlias}.exe` ||
        lowerCmd.startsWith(`${normalizedAlias} `)
      ) {
        return app;
      }
    }
  }
  return null;
}

export interface CustomPolicyRules {
  customDenylist?: string[];
  customAllowlist?: string[];
}

export function evaluateCommandPolicy(
  rawCommand: string,
  executionMode: ExecutionMode,
  apps: AppPermission[],
  customRules?: CustomPolicyRules
): PolicyEvaluation {
  const command = rawCommand.trim();
  const normalizedHead = extractCommandHead(command);
  const reasons: string[] = [];

  if (!command) {
    return {
      command: '',
      normalizedHead: '',
      riskTier: 'read-only',
      decision: 'block',
      matchedAppId: null,
      matchedAppName: null,
      reasons: ['Command cannot be empty.'],
      hasShellChaining: false,
      isDestructive: false,
    };
  }

  const lowerCommand = command.toLowerCase();
  const customDenylist = (customRules?.customDenylist ?? [])
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  for (const denied of customDenylist) {
    if (normalizedHead === denied || lowerCommand.startsWith(`${denied} `) || lowerCommand.includes(denied)) {
      return {
        command,
        normalizedHead,
        riskTier: 'destructive',
        decision: 'block',
        matchedAppId: null,
        matchedAppName: null,
        reasons: [`Blocked by custom Settings denylist rule: "${denied}".`],
        hasShellChaining: SHELL_CHAINING_REGEX.test(command),
        isDestructive: true,
      };
    }
  }

  const matchedApp = matchAppPermission(command, apps);
  const hasShellChaining = SHELL_CHAINING_REGEX.test(command);

  let isDestructive = false;
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.regex.test(command)) {
      isDestructive = true;
      reasons.push(rule.reason);
    }
  }

  let riskTier: RiskTier = 'standard';

  if (isDestructive) {
    riskTier = 'destructive';
  } else if (
    !hasShellChaining &&
    READ_ONLY_SUBCOMMAND_REGEX.some((r) => r.test(command))
  ) {
    riskTier = 'read-only';
    reasons.push('Read-only diagnostic or inspection subcommand.');
  } else {
    const matchedElevated = ELEVATED_PATTERNS.filter((rule) => rule.regex.test(command));
    if (matchedElevated.length > 0) {
      riskTier = 'elevated';
      matchedElevated.forEach((m) => reasons.push(m.reason));
    } else if (!hasShellChaining && READ_ONLY_HEADS.has(normalizedHead)) {
      riskTier = 'read-only';
      reasons.push('Read-only diagnostic or inspection command.');
    } else {
      riskTier = 'standard';
      reasons.push('Standard workspace command with potential local state changes.');
    }
  }

  if (hasShellChaining) {
    reasons.push('Contains shell chaining, subexpression, or piped execution operators.');
    if (riskTier === 'read-only') {
      riskTier = 'elevated';
    }
  }

  // Evaluate App-specific permission gates first
  if (matchedApp) {
    if (matchedApp.accessLevel === 'blocked') {
      return {
        command,
        normalizedHead,
        riskTier,
        decision: 'block',
        matchedAppId: matchedApp.id,
        matchedAppName: matchedApp.name,
        reasons: [
          `Access to ${matchedApp.name} is currently set to Blocked in App Access.`,
          ...reasons,
        ],
        hasShellChaining,
        isDestructive,
      };
    }

    if (matchedApp.accessLevel === 'read-only' && riskTier !== 'read-only') {
      return {
        command,
        normalizedHead,
        riskTier,
        decision: 'block',
        matchedAppId: matchedApp.id,
        matchedAppName: matchedApp.name,
        reasons: [
          `${matchedApp.name} is restricted to Read-Only access; state-changing commands are blocked.`,
          ...reasons,
        ],
        hasShellChaining,
        isDestructive,
      };
    }
  }

  // Destructive commands always require explicit approval even in Full Access, and are blocked in Safe Allowlist
  if (isDestructive) {
    const decision: PolicyDecision =
      executionMode === 'safe-allowlist' ? 'block' : 'require-approval';
    if (executionMode === 'safe-allowlist') {
      reasons.unshift('Destructive operations are blocked in Safe Allowlist mode.');
    } else {
      reasons.unshift('Destructive operation requires explicit manual approval before running.');
    }
    return {
      command,
      normalizedHead,
      riskTier,
      decision,
      matchedAppId: matchedApp?.id ?? null,
      matchedAppName: matchedApp?.name ?? null,
      reasons,
      hasShellChaining,
      isDestructive,
    };
  }

  const customAllowlist = (customRules?.customAllowlist ?? [])
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);
  const matchesCustomAllow =
    !hasShellChaining &&
    customAllowlist.some((prefix) => normalizedHead === prefix || lowerCommand.startsWith(`${prefix} `));

  // Evaluate Global Execution Mode
  let decision: PolicyDecision = 'require-approval';

  if (executionMode === 'safe-allowlist') {
    if ((riskTier === 'read-only' || matchesCustomAllow) && !hasShellChaining) {
      decision = 'allow';
      if (matchesCustomAllow && riskTier !== 'read-only') {
        reasons.unshift('Permitted by custom Settings allowlist rule.');
      }
    } else {
      decision = 'block';
      reasons.unshift(
        'Safe Allowlist mode only permits verified read-only inspection commands without chaining.'
      );
    }
  } else if (executionMode === 'approval-required') {
    if ((riskTier === 'read-only' || matchesCustomAllow) && !hasShellChaining) {
      decision = 'allow';
      if (matchesCustomAllow && riskTier !== 'read-only') {
        reasons.unshift('Permitted by custom Settings allowlist rule.');
      }
    } else if (matchedApp?.accessLevel === 'full-access' && riskTier === 'standard' && !hasShellChaining) {
      decision = 'allow';
      reasons.unshift(`${matchedApp.name} has Full Access granted; standard command permitted.`);
    } else {
      decision = 'require-approval';
      reasons.unshift('Approval Gate mode requires reviewing this command before execution.');
    }
  } else {
    // full-access mode
    if (hasShellChaining) {
      decision = 'require-approval';
      reasons.unshift('Shell chaining detected; confirm command before running.');
    } else {
      decision = 'allow';
    }
  }

  return {
    command,
    normalizedHead,
    riskTier,
    decision,
    matchedAppId: matchedApp?.id ?? null,
    matchedAppName: matchedApp?.name ?? null,
    reasons,
    hasShellChaining,
    isDestructive,
  };
}

export function buildWindowsLauncherScript(
  port = 3000,
  workspaceRoot = 'X:\\MD-Workspace'
): string {
  return `# MoneyDeck — Local Windows PowerShell Launcher
# Run this script from your local MoneyDeck project directory on Windows.
# It enables local PowerShell execution, binds exclusively to 127.0.0.1, and uses ${workspaceRoot}.

$ErrorActionPreference = "Stop"

Write-Host "Starting MoneyDeck Local Workbench on http://127.0.0.1:${port} ..." -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  if (Test-Path "C:\\Program Files\\nodejs\\node.exe") {
    $env:PATH = "C:\\Program Files\\nodejs;$env:PATH"
  } else {
    Write-Error "Node.js 20+ is required. Download the official MSI installer from https://nodejs.org/ (or run winget install OpenJS.NodeJS.LTS)."
    exit 1
  }
}

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env from .env.example. Add your GEMINI_API_KEY in .env before starting." -ForegroundColor Yellow
}

$env:ALLOW_LOCAL_POWERSHELL = "true"
$env:HOST = "127.0.0.1"
$env:PORT = "${port}"
$env:WORKSPACE_ROOT = "${workspaceRoot}"

if (-not (Test-Path $env:WORKSPACE_ROOT)) {
  New-Item -ItemType Directory -Force -Path $env:WORKSPACE_ROOT | Out-Null
}

if (-not (Test-Path "node_modules")) {
  Write-Host "Installing dependencies..." -ForegroundColor Cyan
  npm install
}

Start-Job -ScriptBlock {
  param($url)
  Start-Sleep -Seconds 2
  Start-Process $url
} -ArgumentList "http://127.0.0.1:${port}" | Out-Null

npm run dev
`;
}
