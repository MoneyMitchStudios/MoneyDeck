import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWindowsLauncherScript,
  evaluateCommandPolicy,
  extractCommandHead,
  matchAppPermission,
} from './policyEngine';
import {
  LOCAL_IIS_SETUP_SECTIONS,
  LOCAL_PC_REQUIREMENTS,
  buildIisWebConfig,
  buildLocalIisSetupScript,
  buildLocalPcIisSetupMarkdown,
  buildNssmNodeServiceScript,
} from './advancedSetupDoc';
import type { AppPermission } from '../types/moneydeck';

const SAMPLE_APPS: AppPermission[] = [
  {
    id: 'git',
    name: 'Git',
    category: 'Development',
    executable: 'git',
    aliases: ['git'],
    accessLevel: 'scoped',
    allowedPaths: 'X:\\MD-Workspace',
    description: 'Version control',
  },
  {
    id: 'docker',
    name: 'Docker Desktop',
    category: 'Containers',
    executable: 'docker',
    aliases: ['docker', 'docker-compose'],
    accessLevel: 'blocked',
    allowedPaths: 'Daemon',
    description: 'Container engine',
  },
  {
    id: 'vscode',
    name: 'Visual Studio Code',
    category: 'Development',
    executable: 'code',
    aliases: ['code'],
    accessLevel: 'read-only',
    allowedPaths: 'X:\\MD-Workspace',
    description: 'Code editor',
  },
  {
    id: 'node',
    name: 'Node.js & npm',
    category: 'Runtime',
    executable: 'node',
    aliases: ['node', 'npm', 'npx'],
    accessLevel: 'full-access',
    allowedPaths: 'X:\\MD-Workspace',
    description: 'JavaScript runtime',
  },
];

test('extractCommandHead normalizes quotes and call operators', () => {
  assert.equal(extractCommandHead('  Get-Process -Name node '), 'get-process');
  assert.equal(extractCommandHead('& "git" status'), 'git');
  assert.equal(extractCommandHead(''), '');
});

test('allows safe read-only PowerShell cmdlets in safe-allowlist mode', () => {
  const res = evaluateCommandPolicy('Get-Process', 'safe-allowlist', SAMPLE_APPS);
  assert.equal(res.riskTier, 'read-only');
  assert.equal(res.decision, 'allow');
  assert.equal(res.isDestructive, false);
});

test('blocks shell chaining in safe-allowlist mode even when starting with read-only command', () => {
  const res = evaluateCommandPolicy('Get-Process; Remove-Item ./foo', 'safe-allowlist', SAMPLE_APPS);
  assert.equal(res.hasShellChaining, true);
  assert.equal(res.decision, 'block');
});

test('enforces blocked app permissions regardless of full-access mode', () => {
  const res = evaluateCommandPolicy('docker ps', 'full-access', SAMPLE_APPS);
  assert.equal(res.matchedAppId, 'docker');
  assert.equal(res.decision, 'block');
});

test('enforces read-only app permissions by allowing inspection and blocking launch', () => {
  const readRes = evaluateCommandPolicy('code --version', 'approval-required', SAMPLE_APPS);
  assert.equal(readRes.matchedAppId, 'vscode');
  assert.equal(readRes.decision, 'allow');

  const launchRes = evaluateCommandPolicy('code .', 'approval-required', SAMPLE_APPS);
  assert.equal(launchRes.matchedAppId, 'vscode');
  assert.equal(launchRes.decision, 'block');
});

test('requires approval for destructive commands in full-access mode and blocks in safe-allowlist', () => {
  const safeRes = evaluateCommandPolicy('Format-Volume -DriveLetter D', 'safe-allowlist', SAMPLE_APPS);
  assert.equal(safeRes.riskTier, 'destructive');
  assert.equal(safeRes.decision, 'block');

  const fullRes = evaluateCommandPolicy('Format-Volume -DriveLetter D', 'full-access', SAMPLE_APPS);
  assert.equal(fullRes.riskTier, 'destructive');
  assert.equal(fullRes.decision, 'require-approval');
});

test('allows standard command in approval-required mode when app has full-access', () => {
  const res = evaluateCommandPolicy('node script.js', 'approval-required', SAMPLE_APPS);
  assert.equal(res.matchedAppId, 'node');
  assert.equal(res.riskTier, 'standard');
  assert.equal(res.decision, 'allow');
});

test('matches app aliases accurately', () => {
  const app = matchAppPermission('npm run build', SAMPLE_APPS);
  assert.equal(app?.id, 'node');
});

test('buildWindowsLauncherScript binds to localhost, enables PowerShell, and uses X:\\MD-Workspace', () => {
  const script = buildWindowsLauncherScript(3000);
  assert.match(script, /ALLOW_LOCAL_POWERSHELL = "true"/);
  assert.match(script, /HOST = "127\.0\.0\.1"/);
  assert.match(script, /WORKSPACE_ROOT = "X:\\MD-Workspace"/);
  assert.match(script, /http:\/\/127\.0\.0\.1:3000/);
});

test('buildIisWebConfig proxies local HTTPS to loopback Node.js with security headers', () => {
  const xml = buildIisWebConfig(3000);
  assert.match(xml, /http:\/\/127\.0\.0\.1:3000\/\{R:1\}/);
  assert.match(xml, /HTTP_X_FORWARDED_PROTO/);
  assert.match(xml, /Strict-Transport-Security/);
  assert.match(xml, /MoneyDeck-Force-HTTPS/);
});

test('buildLocalIisSetupScript binds IIS strictly to 127.0.0.1 and trusts local HTTPS cert', () => {
  const ps = buildLocalIisSetupScript('C:\\inetpub\\moneydeck', 'moneydeck.local');
  assert.match(ps, /-IPAddress "127\.0\.0\.1"/);
  assert.match(ps, /Cert:\\LocalMachine\\Root/);
  assert.match(ps, /moneydeck\.local/);
  assert.match(ps, /HTTP_X_FORWARDED_PROTO/);
  assert.match(ps, /UseWindowsPowerShell/);
});

test('buildNssmNodeServiceScript runs Node.js backend on loopback 127.0.0.1 with X:\\MD-Workspace', () => {
  const ps = buildNssmNodeServiceScript('C:\\MoneyDeck', 'X:\\MD-Workspace');
  assert.match(ps, /node\.exe/);
  assert.match(ps, /NODE_ENV=production/);
  assert.match(ps, /HOST=127\.0\.0\.1/);
  assert.match(ps, /\$WorkspaceDir = "X:\\MD-Workspace"/);
  assert.match(ps, /WORKSPACE_ROOT=\$WorkspaceDir/);
  assert.match(ps, /icacls \$EnvFile \/inheritance:r/);
  assert.match(ps, /\*S-1-5-18:\(F\)/);
  assert.match(ps, /\*S-1-5-32-544:\(F\)/);
  assert.match(ps, /nssm-2\.24\.zip/);
  assert.doesNotMatch(ps, /moneydeck\.exe|cargo/i);
});

test('buildLocalPcIisSetupMarkdown covers local PC, IIS, and X:\\MD-Workspace without Rust or LAN exposure', () => {
  const md = buildLocalPcIisSetupMarkdown();
  assert.equal(LOCAL_PC_REQUIREMENTS.length, 6);
  assert.equal(LOCAL_IIS_SETUP_SECTIONS.length, 5);
  assert.match(md, /MoneyDeck — Full Local Windows PC & Microsoft IIS Setup Guide/);
  assert.match(md, /WORKSPACE_ROOT=X:\\MD-Workspace/);
  assert.match(md, /Application Request Routing \(ARR\) 3\.0/);
  assert.match(md, /https:\/\/moneydeck\.local\/api\/health/);
  assert.match(md, /HTTP 502\.3 Bad Gateway/);
  assert.match(md, /HTTP 500\.52 URL Rewrite Error/);
  assert.match(md, /upgrade-moneydeck\.ps1/);
  assert.doesNotMatch(md, /C:\\Workspace/i);
  assert.doesNotMatch(md, /\brust\b|\bcargo\b|tailscale|second-pc/i);
});

test('custom denylist blocks matching commands even in full-access mode', () => {
  const res = evaluateCommandPolicy(
    'Get-Process | Out-File secret.txt',
    'full-access',
    SAMPLE_APPS,
    { customDenylist: ['out-file', 'reg delete'] }
  );
  assert.equal(res.decision, 'block');
  assert.equal(res.riskTier, 'destructive');
});

test('custom allowlist permits safe command head in safe-allowlist mode', () => {
  const res = evaluateCommandPolicy(
    'my-safe-tool --check',
    'safe-allowlist',
    SAMPLE_APPS,
    { customAllowlist: ['my-safe-tool'] }
  );
  assert.equal(res.decision, 'allow');
  assert.equal(res.riskTier, 'standard');
  assert.ok(res.reasons.some((r) => r.toLowerCase().includes('allowlist')));
});




