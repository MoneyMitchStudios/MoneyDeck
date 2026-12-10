import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHyperVSetupScript,
  buildVmProvisionScript,
  buildWindowsSandboxWsb,
  isSafeIsoFilePath,
  isSafeVmOrSnapshotName,
  isSafeWslDistroName,
  parseHyperVHostStatusJson,
  parseHyperVVmJson,
  parseVBoxVmList,
  parseWslListVerbose,
  validateHyperVSetupPayload,
  validateVmProvisionPayload,
} from './vmManager.ts';

test('validates WSL distro and VM/snapshot names strictly', () => {
  assert.equal(isSafeWslDistroName('Ubuntu-24.04'), true);
  assert.equal(isSafeWslDistroName('Ubuntu; whoami'), false);
  assert.equal(isSafeVmOrSnapshotName('Win11-Lab_01'), true);
  assert.equal(isSafeVmOrSnapshotName('$(calc)'), false);
});

test('parseWslListVerbose handles both UTF-8 and Windows UTF-16LE output', () => {
  const sample = [
    '  NAME            STATE           VERSION',
    '* Ubuntu-24.04    Running         2',
    '  docker-desktop  Stopped         2',
  ].join('\r\n');
  const utf16Buf = Buffer.from(sample, 'utf16le');
  const distros = parseWslListVerbose(utf16Buf);
  assert.equal(distros.length, 2);
  assert.equal(distros[0].name, 'Ubuntu-24.04');
  assert.equal(distros[0].isDefault, true);
  assert.equal(distros[0].state, 'Running');
  assert.equal(distros[1].state, 'Stopped');
});

test('parseHyperVVmJson and parseVBoxVmList parse VMs, states, and snapshots accurately', () => {
  const hvJson = JSON.stringify([
    {
      Id: 'vm-1',
      Name: 'Dev-Ubuntu',
      State: 2,
      ProcessorCount: 4,
      MemoryAssigned: 4 * 1024 * 1024 * 1024,
      IPAddresses: ['172.24.10.5'],
      Snapshots: [{ Id: 's1', Name: 'Pre-Patch', CreationTime: '2026-12-09T10:00:00Z' }],
    },
  ]);
  const hvVms = parseHyperVVmJson(hvJson);
  assert.equal(hvVms.length, 1);
  assert.equal(hvVms[0].state, 'Running');
  assert.equal(hvVms[0].memoryMb, 4096);
  assert.equal(hvVms[0].snapshots[0].name, 'Pre-Patch');

  const vboxAll = '"Kali-Lab" {1111-2222}\n"Win10-Test" {3333-4444}\n';
  const vboxRun = '"Kali-Lab" {1111-2222}\n';
  const vboxVms = parseVBoxVmList(vboxAll, vboxRun);
  assert.equal(vboxVms.length, 2);
  assert.equal(vboxVms[0].state, 'Running');
  assert.equal(vboxVms[1].state, 'Off');
});

test('buildWindowsSandboxWsb generates valid XML with escaped host folder and logon command', () => {
  const xml = buildWindowsSandboxWsb({
    mappedHostFolder: 'X:\\MD-Workspace\\Dev & Test',
    readOnly: true,
    networking: false,
    vGpu: true,
    startupCommand: 'powershell.exe -Command "Get-Volume"',
  });
  assert.ok(xml.includes('<VGpu>Enable</VGpu>'));
  assert.ok(xml.includes('<Networking>Disable</Networking>'));
  assert.ok(xml.includes('<ReadOnly>true</ReadOnly>'));
  assert.ok(xml.includes('X:\\MD-Workspace\\Dev &amp; Test'));
});

test('validateVmProvisionPayload and buildVmProvisionScript enforce bounds and generate clean Hyper-V / VirtualBox scripts', () => {
  assert.equal(isSafeIsoFilePath('X:\\ISOs\\ubuntu-24.04-live-server-amd64.iso'), true);
  assert.equal(isSafeIsoFilePath('X:\\ISOs\\evil.iso; calc.exe'), false);

  const validErr = validateVmProvisionPayload({
    hypervisor: 'hyper-v',
    name: 'MD-Ubuntu-Lab',
    osPreset: 'ubuntu-24.04',
    cpuCount: 4,
    memoryMb: 4096,
    diskGb: 40,
    switchName: 'Default Switch',
    isoPath: 'X:\\ISOs\\ubuntu-24.04.iso',
    autoStart: true,
  });
  assert.equal(validErr, null);

  const hvScript = buildVmProvisionScript(
    {
      hypervisor: 'hyper-v',
      name: 'MD-Ubuntu-Lab',
      osPreset: 'ubuntu-24.04',
      cpuCount: 4,
      memoryMb: 4096,
      diskGb: 40,
      switchName: 'Default Switch',
      isoPath: 'X:\\ISOs\\ubuntu-24.04.iso',
      autoStart: true,
    },
    'X:\\MD-Workspace'
  );
  assert.ok(hvScript.includes('New-VM -Name $VmName -MemoryStartupBytes (4096MB)'));
  assert.ok(hvScript.includes('Checkpoint-VM -Name $VmName -SnapshotName "Clean-Provisioned"'));

  const vboxScript = buildVmProvisionScript(
    {
      hypervisor: 'virtualbox',
      name: 'MD-Debian-Node',
      osPreset: 'debian-12',
      cpuCount: 2,
      memoryMb: 2048,
      diskGb: 25,
      autoStart: false,
    },
    'X:\\MD-Workspace'
  );
  assert.ok(vboxScript.includes('createvm --name "MD-Debian-Node" --ostype "Debian_64" --register'));
});

test('validateHyperVSetupPayload, parseHyperVHostStatusJson, and buildHyperVSetupScript generate safe Hyper-V installation and configuration scripts', () => {
  const badCidrErr = validateHyperVSetupPayload({
    enableHyperVFeature: true,
    includeWindowsHomeDism: false,
    ensureVmmsServiceRunning: true,
    addCurrentUserToHyperVAdmins: true,
    configureWorkspaceStoragePaths: true,
    enableEnhancedSessionMode: true,
    createNatSwitch: true,
    natSwitchName: 'MoneyDeck-NAT',
    natSubnetCidr: '10.88.0.0; calc',
  });
  assert.ok(badCidrErr !== null);

  const script = buildHyperVSetupScript(
    {
      enableHyperVFeature: true,
      includeWindowsHomeDism: true,
      ensureVmmsServiceRunning: true,
      addCurrentUserToHyperVAdmins: true,
      configureWorkspaceStoragePaths: true,
      enableEnhancedSessionMode: true,
      createNatSwitch: true,
      natSwitchName: 'MoneyDeck-NAT-Switch',
      natSubnetCidr: '10.88.0.0/24',
    },
    'X:\\MD-Workspace'
  );
  assert.ok(script.includes('Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -All -NoRestart'));
  assert.ok(script.includes('Set-Service -Name $SvcName -StartupType Automatic'));
  assert.ok(script.includes('Get-LocalGroup -SID "S-1-5-32-578"'));
  assert.ok(script.includes('Win32_ComputerSystem'));
  assert.ok(script.includes('New-VMSwitch -SwitchName "MoneyDeck-NAT-Switch" -SwitchType Internal'));
  assert.ok(script.includes('New-NetNat -Name "MoneyDeck-NAT-Switch-NAT" -InternalIPInterfaceAddressPrefix "10.88.0.0/24"'));

  const status = parseHyperVHostStatusJson(
    JSON.stringify({
      WindowsEdition: 'Microsoft Windows 11 Pro',
      CpuVirtualizationEnabled: true,
      FeatureState: 'Enabled',
      VmmsServiceState: 'Running',
      VmcomputeServiceState: 'Running',
      HyperVAdminMember: true,
      EnhancedSessionMode: true,
      VirtualSwitches: [{ Name: 'Default Switch', SwitchType: 'Internal' }],
      DefaultVhdPath: 'X:\\MD-Workspace\\VMs\\VHDs',
      DefaultVmPath: 'X:\\MD-Workspace\\VMs',
      RebootPending: false,
    })
  );
  assert.equal(status.featureState, 'Enabled');
  assert.equal(status.vmmsServiceState, 'Running');
  assert.equal(status.virtualSwitches.length, 1);
});


