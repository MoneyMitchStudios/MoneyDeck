import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildNvidiaProfileInspectorXml,
  buildPackageInstallCommand,
  buildRdpHardeningScript,
  buildRegExportScript,
  compareVersionSegments,
  createRegistryBackupSnapshot,
  detectGpuVendor,
  extractZipEntryText,
  getBaselineAsrRules,
  getCuratedWindowsTweaksCatalog,
  getGamingOptimizerCatalog,
  isValidAsrGuid,
  isValidChocoPackageId,
  isValidRdpPort,
  isValidScoopAppName,
  isValidWingetPackageId,
  lookupHardwareIdInIndex,
  matchIntelDsaPackages,
  normalizeHiveList,
  normalizeNvidiaDriverVersion,
  parseChocolateyAtomFeed,
  parseChocoOutdatedOutput,
  parseHardwareId,
  parseIdsDatabaseText,
  parseMicrosoftUpdateCatalogHtml,
  parseQwinstaOutput,
  parseScoopStatusOutput,
  parseWingetListOutput,
  parseWingetUpgradeOutput,
  readRegistryBackupRollbackScript,
  restoreRegistryBackupSnapshot,
  selectPreferredGpu,
} from './windowsSuite';
import { createZipBuffer } from './zipBuilder';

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

test('parseChocolateyAtomFeed extracts package metadata and deduplicates versions by ID', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
  <feed>
    <entry>
      <title type="text">git.install</title>
      <summary type="text">Git for Windows &amp; Bash CLI</summary>
      <author><name>The Git Community</name></author>
      <m:properties>
        <d:Version>2.51.0</d:Version>
        <d:Title>Git (Install)</d:Title>
        <d:ProjectUrl>https://gitforwindows.org/</d:ProjectUrl>
        <d:ReleaseNotes>https://github.com/git-for-windows/git/releases</d:ReleaseNotes>
      </m:properties>
    </entry>
    <entry>
      <title type="text">git.install</title>
      <author><name>The Git Community</name></author>
      <m:properties>
        <d:Version>2.49.0</d:Version>
        <d:Title>Git (Install)</d:Title>
      </m:properties>
    </entry>
  </feed>`;

  const parsed = parseChocolateyAtomFeed(xml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'git.install');
  assert.equal(parsed[0].name, 'Git (Install)');
  assert.equal(parsed[0].availableVersion, '2.51.0');
  assert.equal(parsed[0].source, 'choco');
  assert.equal(parsed[0].publisher, 'The Git Community');
  assert.equal(parsed[0].installCommand, 'choco install git.install -y');
  assert.equal(parsed[0].description, 'Git for Windows & Bash CLI');
});

test('parseChocoOutdatedOutput and parseScoopStatusOutput parse host CLI queues', () => {
  const chocoRaw = [
    'git.install|2.49.0|2.51.0|false',
    '7zip|24.08|25.00|false',
    'pinned-pkg|1.0.0|2.0.0|true',
  ].join('\n');
  const choco = parseChocoOutdatedOutput(chocoRaw);
  assert.equal(choco.length, 2);
  assert.equal(choco[0].id, 'git.install');
  assert.equal(choco[0].hasUpdate, true);
  assert.equal(choco[0].installCommand, 'choco upgrade git.install -y');

  const scoopRaw = [
    'Name    Installed Version Latest Version Missing Dependencies Info',
    '----    ----------------- -------------- -------------------- ----',
    'git     2.48.1            2.51.0',
    'nodejs  22.11.0           22.14.0',
  ].join('\n');
  const scoop = parseScoopStatusOutput(scoopRaw);
  assert.equal(scoop.length, 2);
  assert.equal(scoop[0].id, 'git');
  assert.equal(scoop[0].installedVersion, '2.48.1');
  assert.equal(scoop[0].availableVersion, '2.51.0');
  assert.equal(scoop[0].installCommand, 'scoop update git');
});

test('parseMicrosoftUpdateCatalogHtml extracts update GUIDs, versions, sizes, and catalog URLs', () => {
  const html = `
  <table>
    <tr id="33555d19-ae3b-4386-bd21-b1f28eac70d5_R0">
      <td></td>
      <td><a>NVIDIA Display Driver Update (32.0.16.1714)</a></td>
      <td>Windows 11 Client, version 24H2 and later</td>
      <td>Drivers (Video)</td>
      <td>11/22/2026</td>
      <td>32.0.16.1714</td>
      <td>103.2 MB 108220825</td>
      <td></td>
    </tr>
  </table>`;
  const drivers = parseMicrosoftUpdateCatalogHtml(html);
  assert.equal(drivers.length, 1);
  assert.equal(drivers[0].source, 'ms-catalog');
  assert.equal(drivers[0].manufacturer, 'NVIDIA');
  assert.equal(drivers[0].latestVersion, '32.0.16.1714');
  assert.equal(drivers[0].fileSize, '103.2 MB');
  assert.equal(
    drivers[0].downloadUrl,
    'https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=33555d19-ae3b-4386-bd21-b1f28eac70d5'
  );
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

test('validators enforce strict WinGet, Choco, Scoop, RDP port, ASR GUID, and version comparisons', () => {
  assert.equal(isValidWingetPackageId('Microsoft.PowerShell'), true);
  assert.equal(isValidWingetPackageId('Git.Git && calc.exe'), false);
  assert.equal(isValidChocoPackageId('git.install'), true);
  assert.equal(isValidChocoPackageId('git; whoami'), false);
  assert.equal(isValidScoopAppName('extras/vscode'), true);
  assert.equal(isValidScoopAppName('git && del'), false);
  assert.equal(buildPackageInstallCommand('git', 'scoop'), 'scoop install git');
  assert.equal(buildPackageInstallCommand('git', 'choco'), 'choco install git -y');
  assert.equal(compareVersionSegments('621.47', '576.02'), 1);
  assert.equal(compareVersionSegments('576.02', '621.47'), -1);
  assert.equal(compareVersionSegments('621.47', '621.47'), 0);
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
  assert.match(regScript, /reg\.exe export "HKCU"/);
  assert.match(regScript, /reg\.exe export "HKLM\\SOFTWARE/);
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

test('parseHardwareId, parseIdsDatabaseText, and lookupHardwareIdInIndex resolve PCI, USB, and HDAUDIO IDs', () => {
  const pci = parseHardwareId('PCI\\VEN_8086&DEV_2725&SUBSYS_00248086&REV_1A');
  assert.ok(pci);
  assert.equal(pci.bus, 'PCI');
  assert.equal(pci.vendorId, '8086');
  assert.equal(pci.deviceId, '2725');
  assert.equal(pci.normalizedHwid, 'PCI\\VEN_8086&DEV_2725');

  const usb = parseHardwareId('usb\\vid_046d&pid_c548&mi_00');
  assert.ok(usb);
  assert.equal(usb.bus, 'USB');
  assert.equal(usb.normalizedHwid, 'USB\\VID_046D&PID_C548');

  const hda = parseHardwareId('HDAUDIO\\FUNC_01&VEN_10EC&DEV_0897&SUBSYS_1462DC99');
  assert.ok(hda);
  assert.equal(hda.bus, 'HDAUDIO');
  assert.equal(hda.normalizedHwid, 'HDAUDIO\\FUNC_01&VEN_10EC&DEV_0897');

  assert.equal(parseHardwareId('just some keyword'), null);

  const samplePciIds = [
    '# Comment',
    '8086  Intel Corporation',
    '\t2725  Wi-Fi 6E AX210/AX1675*',
    '10de  NVIDIA Corporation',
    '\t2684  AD102 [GeForce RTX 4090]',
  ].join('\n');
  const sampleUsbIds = [
    '046d  Logitech, Inc.',
    '\tc548  Logi Bolt Receiver',
  ].join('\n');
  const pciParsed = parseIdsDatabaseText(samplePciIds);
  const usbParsed = parseIdsDatabaseText(sampleUsbIds);
  const index = {
    pciVendors: pciParsed.vendors,
    pciDevices: pciParsed.devices,
    usbVendors: usbParsed.vendors,
    usbDevices: usbParsed.devices,
  };

  const resolvedPci = lookupHardwareIdInIndex(index, pci);
  assert.equal(resolvedPci.vendorName, 'Intel Corporation');
  assert.equal(resolvedPci.deviceName, 'Wi-Fi 6E AX210/AX1675*');

  const resolvedUsb = lookupHardwareIdInIndex(index, usb);
  assert.equal(resolvedUsb.vendorName, 'Logitech, Inc.');
  assert.equal(resolvedUsb.deviceName, 'Logi Bolt Receiver');
});

test('extractZipEntryText and matchIntelDsaPackages extract Intel DSA payloads and match Hardware IDs', () => {
  const samplePayload = [
    {
      Id: 934500,
      Version: '23.110.0',
      DisplayReleaseDate: '2026-11-15T00:00:00Z',
      Name: 'Intel Wireless Wi-Fi Drivers',
      Details: 'Installs Intel Wi-Fi 6E AX210 drivers',
      Url: 'https://www.intel.com/content/www/us/en/download/19351/',
      Files: [
        {
          Url: 'https://downloadmirror.intel.com/934500/WiFi-23.110.0-Driver64-Win10-Win11.exe',
          Hash: 'abcdef1234567890',
          Size: 45_000_000,
          OperatingSystems: ['windows-11-24h2-64'],
        },
      ],
      Components: [
        {
          Category: 'Wireless',
          DchDriver: true,
          DetectionValues: ['VEN_8086&DEV_2725', 'VEN_8086&DEV_51F0'],
        },
      ],
    },
  ];
  const zip = createZipBuffer([
    { name: 'meta.json', data: Buffer.from('{"ok":true}', 'utf8') },
    { name: 'software-configurations.json', data: Buffer.from(JSON.stringify(samplePayload), 'utf8') },
  ]);
  const extracted = extractZipEntryText(zip, 'software-configurations.json');
  assert.ok(extracted);
  const parsedArr = JSON.parse(extracted);
  const parsedHwid = parseHardwareId('PCI\\VEN_8086&DEV_2725');
  const matches = matchIntelDsaPackages(parsedArr, {
    query: 'PCI\\VEN_8086&DEV_2725',
    hostHardwareIds: [],
    parsedQueryHwid: parsedHwid,
  });
  assert.equal(matches.length, 1);
  assert.equal(matches[0].source, 'intel-dsa');
  assert.equal(matches[0].matchedHardwareId, undefined);
  assert.equal(matches[0].latestVersion, '23.110.0');
  assert.match(matches[0].downloadUrl || '', /downloadmirror\.intel\.com/);
});

test('normalizeNvidiaDriverVersion, detectGpuVendor, and selectPreferredGpu prioritize discrete GPUs', () => {
  assert.equal(normalizeNvidiaDriverVersion('32.0.15.6636'), '566.36');
  assert.equal(normalizeNvidiaDriverVersion('566.14'), '566.14');
  assert.equal(detectGpuVendor('NVIDIA GeForce RTX 4090'), 'nvidia');
  assert.equal(detectGpuVendor('Intel(R) UHD Graphics 770'), 'intel');
  assert.equal(detectGpuVendor('AMD Radeon RX 7900 XTX'), 'amd');

  const preferred = selectPreferredGpu([
    { name: 'Intel(R) UHD Graphics 770', vendor: 'intel', driverVersion: '31.0.101.5333', isDiscrete: false },
    { name: 'NVIDIA GeForce RTX 4090', vendor: 'nvidia', driverVersion: '566.36', isDiscrete: true },
  ]);
  assert.ok(preferred);
  assert.equal(preferred.vendor, 'nvidia');
  assert.equal(preferred.name, 'NVIDIA GeForce RTX 4090');
});

test('matchIntelDsaPackages checks installed version strictly when host device matches', () => {
  const pkg = [
    {
      Id: 9001,
      Version: '23.100.0',
      Name: 'Intel Wireless Bluetooth',
      Url: 'https://www.intel.com/download/9001',
      Files: [{ Url: 'https://downloadmirror.intel.com/9001/bt.exe', Size: 1000 }],
      Components: [{ Category: 'Bluetooth', DetectionValues: ['VEN_8086&DEV_2725'] }],
    },
  ];
  const newerMatches = matchIntelDsaPackages(pkg, {
    query: '',
    hostHardwareIds: ['PCI\\VEN_8086&DEV_2725'],
    hostDevices: [
      {
        pnpDeviceId: 'PCI\\VEN_8086&DEV_2725',
        hardwareId: 'PCI\\VEN_8086&DEV_2725',
        hardwareIds: ['PCI\\VEN_8086&DEV_2725'],
        deviceName: 'Intel Wi-Fi 6E',
        deviceClass: 'NET',
        manufacturer: 'Intel Corporation',
        driverVersion: '23.50.0',
      },
    ],
    parsedQueryHwid: null,
  });
  assert.equal(newerMatches.length, 1);
  assert.equal(newerMatches[0].status, 'update-available');
  assert.equal(newerMatches[0].matchedDeviceName, 'Intel Wi-Fi 6E');

  const sameVerMatches = matchIntelDsaPackages(pkg, {
    query: '',
    hostHardwareIds: ['PCI\\VEN_8086&DEV_2725'],
    hostDevices: [
      {
        pnpDeviceId: 'PCI\\VEN_8086&DEV_2725',
        hardwareId: 'PCI\\VEN_8086&DEV_2725',
        hardwareIds: ['PCI\\VEN_8086&DEV_2725'],
        deviceName: 'Intel Wi-Fi 6E',
        deviceClass: 'NET',
        manufacturer: 'Intel Corporation',
        driverVersion: '23.100.0',
      },
    ],
    parsedQueryHwid: null,
  });
  assert.equal(sameVerMatches.length, 1);
  assert.equal(sameVerMatches[0].status, 'up-to-date');
});

test('createRegistryBackupSnapshot, readRegistryBackupRollbackScript, and restoreRegistryBackupSnapshot work end-to-end', async () => {
  const tmpLogs = fs.mkdtempSync(path.join(os.tmpdir(), 'moneydeck-reg-'));
  try {
    const snap = await createRegistryBackupSnapshot({
      logsDir: tmpLogs,
      label: 'Gaming FPS Pre-Mode',
      trigger: 'auto-gaming',
      allowLocalPowerShell: false,
    });
    assert.ok(snap.id.startsWith('regbak-'));
    assert.equal(snap.trigger, 'auto-gaming');

    const dl = readRegistryBackupRollbackScript(tmpLogs, snap.id);
    assert.equal(dl.ok, true);
    assert.ok(dl.filename.endsWith('-restore.ps1'));
    assert.ok(dl.content.includes('reg.exe import'));

    const restored = await restoreRegistryBackupSnapshot({
      logsDir: tmpLogs,
      snapshotId: snap.id,
      allowLocalPowerShell: false,
    });
    assert.equal(restored.ok, true);
    assert.match(restored.message, /Gaming FPS Pre-Mode/);
  } finally {
    fs.rmSync(tmpLogs, { recursive: true, force: true });
  }
});



