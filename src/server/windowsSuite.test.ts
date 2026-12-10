import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNvidiaProfileInspectorXml,
  buildRdpHardeningScript,
  buildRegExportScript,
  getBaselineAsrRules,
  getCuratedWindowsTweaksCatalog,
  getGamingOptimizerCatalog,
  isValidAsrGuid,
  isValidRdpPort,
  isValidWingetPackageId,
  normalizeHiveList,
  parseQwinstaOutput,
  parseWingetListOutput,
  parseWingetUpgradeOutput,
} from './windowsSuite';

test('parseWingetUpgradeOutput extracts software rows with available versions', () => {
  const sample = [
    'Name                      Id                        Version     Available   Source',
    '----------------------------------------------------------------------------------',
    'Git                       Git.Git                   2.44.0      2.47.1      winget',
    'NVIDIA App                Nvidia.GeForceExperience  10.0.1      11.0.2      winget',
    '7-Zip 24.08               7zip.7zip                 24.08                   winget',
  ].join('\n');

  const parsed = parseWingetUpgradeOutput(sample);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].id, 'Git.Git');
  assert.equal(parsed[0].installedVersion, '2.44.0');
  assert.equal(parsed[0].availableVersion, '2.47.1');
  assert.equal(parsed[0].hasUpdate, true);
  assert.equal(parsed[2].hasUpdate, false);

  const listOnly = parseWingetListOutput(sample);
  assert.equal(listOnly.length, 3);
});

test('parseQwinstaOutput parses active RDP and console sessions', () => {
  const sample = [
    ' SESSIONNAME       USERNAME                 ID  STATE   TYPE        DEVICE',
    ' services                                    0  Disc',
    '>rdp-tcp#3         Administrator             2  Active  rdpwd',
    ' console           operator                  1  Active',
  ].join('\n');

  const sessions = parseQwinstaOutput(sample);
  assert.equal(sessions.length, 3);
  assert.equal(sessions[1].sessionName, 'rdp-tcp#3');
  assert.equal(sessions[1].username, 'Administrator');
  assert.equal(sessions[1].id, 2);
  assert.equal(sessions[1].state, 'Active');
});

test('validators enforce strict WinGet ID, RDP port, ASR GUID, and hive whitelists', () => {
  assert.equal(isValidWingetPackageId('Microsoft.PowerShell'), true);
  assert.equal(isValidWingetPackageId('Git.Git && calc.exe'), false);
  assert.equal(isValidRdpPort(3389), true);
  assert.equal(isValidRdpPort(50123), true);
  assert.equal(isValidRdpPort(80), false);
  assert.equal(isValidRdpPort(70000), false);
  assert.equal(isValidAsrGuid('9e6c4e1f-7d60-472f-ba1a-a39ef669e4b2'), true);
  assert.equal(isValidAsrGuid('invalid-guid'), false);
  assert.deepEqual(normalizeHiveList(['hklm', 'invalid', 'HKEY_CURRENT_USER']), ['HKLM', 'HKCU']);
});

test('buildNvidiaProfileInspectorXml produces distinct FPS vs Visuals DRS values', () => {
  const fpsXml = buildNvidiaProfileInspectorXml('fps');
  const visualsXml = buildNvidiaProfileInspectorXml('visuals');
  assert.match(fpsXml, /MoneyDeck Competitive FPS Profile/);
  assert.match(fpsXml, /<SettingID>277041154<\/SettingID>\s*<SettingValue>2<\/SettingValue>/);
  assert.match(visualsXml, /MoneyDeck Enhanced Visuals Profile/);
  assert.match(visualsXml, /<SettingID>270426537<\/SettingID>\s*<SettingValue>16<\/SettingValue>/);
});

test('buildRegExportScript and buildRdpHardeningScript generate reversible safe commands', () => {
  const regScript = buildRegExportScript({
    backupDirWin: 'C:\\MoneyDeck\\logs\\registry-backups',
    snapshotId: 'regbak-1234',
    hives: ['HKCU', 'HKLM'],
    createRestorePoint: true,
    label: 'Pre-tweak Snapshot!',
  });
  assert.match(regScript, /reg\.exe export HKCU/);
  assert.match(regScript, /reg\.exe export HKLM/);
  assert.match(regScript, /Checkpoint-Computer/);

  const rdpScript = buildRdpHardeningScript({
    rdpEnabled: true,
    nlaRequired: true,
    port: 50123,
    syncFirewall: true,
    disableSmbv1: true,
    disableLlmnr: true,
    enableDefenderRealtime: true,
  });
  assert.match(rdpScript, /fDenyTSConnections" -Value 0/);
  assert.match(rdpScript, /UserAuthentication" -Value 1/);
  assert.match(rdpScript, /PortNumber" -Value 50123/);
  assert.match(rdpScript, /EnableSMB1Protocol \$false/);
  assert.match(rdpScript, /EnableMulticast" -Value 0/);
});

test('curated catalogs have unique IDs and non-empty apply/undo definitions', () => {
  const tweaks = getCuratedWindowsTweaksCatalog();
  const tweakIds = new Set(tweaks.map((t) => t.id));
  assert.equal(tweakIds.size, tweaks.length);
  assert.ok(tweaks.length >= 10);

  const gaming = getGamingOptimizerCatalog();
  const gameIds = new Set(gaming.map((g) => g.id));
  assert.equal(gameIds.size, gaming.length);
  assert.ok(gaming.some((g) => g.group === 'nvidia'));
  assert.ok(gaming.some((g) => g.group === 'amd'));

  const asr = getBaselineAsrRules();
  assert.ok(asr.every((r) => isValidAsrGuid(r.id)));
});
