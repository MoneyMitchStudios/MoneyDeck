import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWindowsAugmentedEnv,
  resolveWindowsBinary,
  shouldRunAsTempPs1Script,
} from './winBinResolver.ts';

test('resolveWindowsBinary resolves standard Windows paths when running under NSSM LocalSystem', () => {
  const existing = new Set([
    'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    'C:\\Program Files\\Git\\cmd\\git.exe',
    'C:\\platform-tools\\adb.exe',
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  ]);
  const exists = (p: string) => existing.has(p.replace(/\//g, '\\'));

  assert.equal(resolveWindowsBinary('pwsh', 'win32', exists), 'C:\\Program Files\\PowerShell\\7\\pwsh.exe');
  assert.equal(resolveWindowsBinary('git', 'win32', exists), 'C:\\Program Files\\Git\\cmd\\git.exe');
  assert.equal(resolveWindowsBinary('adb', 'win32', exists), 'C:\\platform-tools\\adb.exe');
  assert.equal(
    resolveWindowsBinary('powershell', 'win32', exists),
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  );
  // Falls back to executable name if none found
  assert.equal(resolveWindowsBinary('vboxmanage', 'win32', () => false), 'VBoxManage.exe');
  // Non-Windows platforms return bare command name
  assert.equal(resolveWindowsBinary('git', 'linux', () => true), 'git');
  assert.equal(resolveWindowsBinary('vboxmanage', 'linux', () => true), 'VBoxManage');
});

test('buildWindowsAugmentedEnv appends existing Windows tool directories without duplicates', () => {
  const existing = new Set(['C:\\platform-tools', 'C:\\Program Files\\Git\\cmd']);
  const exists = (p: string) => existing.has(p.replace(/\//g, '\\'));

  const env = buildWindowsAugmentedEnv(
    { Path: 'C:\\Windows\\System32;C:\\platform-tools' },
    'win32',
    exists
  );
  assert.ok(env.Path?.includes('C:\\Program Files\\Git\\cmd'));
  // Ensure C:\platform-tools is not duplicated
  const count = (env.Path ?? '')
    .split(';')
    .filter((entry) => entry.toLowerCase() === 'c:\\platform-tools').length;
  assert.equal(count, 1);
});

test('shouldRunAsTempPs1Script triggers for multi-line or long PowerShell scripts', () => {
  assert.equal(shouldRunAsTempPs1Script('Get-Process'), false);
  assert.equal(shouldRunAsTempPs1Script('$a = 1\nWrite-Output $a'), true);
  assert.equal(shouldRunAsTempPs1Script('$a = 1\r\nWrite-Output $a'), true);
  assert.equal(shouldRunAsTempPs1Script('Write-Output "' + 'a'.repeat(1300) + '"'), true);
});
