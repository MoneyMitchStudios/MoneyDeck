import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWindowsAdbInstallerScript,
  connectWirelessAdbDevice,
  disconnectWirelessAdbDevice,
  getDeviceLogcatSnapshot,
  listDevicePackages,
  parseAdbDevicesOutput,
  parseLogcatOutput,
  resolveAdbToolBinary,
  tokenizeAdbCommand,
  validateAdbHostPort,
  validateAdbSerial,
  validateAndroidPackageName,
} from './adbManager.ts';

test('parseAdbDevicesOutput parses USB, wireless TCP/IP, and emulator lines', () => {
  const sample = `List of devices attached
TESTSERIAL01           device usb:1-2 product:caiman model:Test_Device_USB device:caiman transport_id:1
192.168.1.42:5555      device product:e3qxxx model:SM_S928B device:e3q transport_id:2
emulator-5554          device product:sdk_gphone64 model:sdk_gphone64_x86_64 transport_id:3
`;
  const parsed = parseAdbDevicesOutput(sample);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].serial, 'TESTSERIAL01');
  assert.equal(parsed[0].model, 'Test_Device_USB');
  assert.equal(parsed[0].transport, 'usb');
  assert.equal(parsed[1].transport, 'wifi');
  assert.equal(parsed[1].ipAddress, '192.168.1.42');
  assert.equal(parsed[2].state, 'emulator');
});

test('tokenizeAdbCommand injects -s <serial> for device commands and rejects shell metacharacters', () => {
  const tok1 = tokenizeAdbCommand('adb shell dumpsys battery', 'TESTSERIAL01');
  assert.equal(tok1.executable, 'adb');
  assert.deepEqual(tok1.args, ['-s', 'TESTSERIAL01', 'shell', 'dumpsys', 'battery']);

  const tok2 = tokenizeAdbCommand('getprop ro.build.version.release', '192.168.1.42:5555');
  assert.equal(tok2.executable, 'adb');
  assert.deepEqual(tok2.args, ['-s', '192.168.1.42:5555', 'shell', 'getprop', 'ro.build.version.release']);

  const tokGlobal = tokenizeAdbCommand('adb devices -l', 'TESTSERIAL01');
  assert.deepEqual(tokGlobal.args, ['devices', '-l']);

  assert.throws(() => tokenizeAdbCommand('adb shell ls ; rm -rf /sdcard'), /metacharacters/i);
});

test('validateAdbSerial, validateAdbHostPort, and validateAndroidPackageName enforce strict patterns', () => {
  assert.equal(validateAdbSerial('TESTSERIAL01'), true);
  assert.equal(validateAdbSerial('192.168.1.42:5555'), true);
  assert.equal(validateAdbSerial('bad serial;rm'), false);

  assert.equal(validateAdbHostPort('192.168.1.42:5555'), true);
  assert.equal(validateAdbHostPort('192.168.1.42'), false);

  assert.equal(validateAndroidPackageName('com.example.androidapp'), true);
  assert.equal(validateAndroidPackageName('invalid_pkg'), false);
});

test('parseLogcatOutput parses crashes and getDeviceLogcatSnapshot returns empty without mocking on empty serial', async () => {
  const sample = `12-09 16:31:06.890 18421 18445 E AndroidRuntime: FATAL EXCEPTION: main
\tat com.example.androidapp.MainActivity.onCreate(MainActivity.kt:42)`;
  const entries = parseLogcatOutput(sample);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].level, 'E');
  assert.equal(entries[0].tag, 'AndroidRuntime');
  assert.ok(entries[0].message.includes('MainActivity.kt:42'));

  const snapshot = await getDeviceLogcatSnapshot('', 'E', 50);
  assert.equal(snapshot.executedOnHost, false);
  assert.deepEqual(snapshot.entries, []);
});

test('connectWirelessAdbDevice validates pairing code, listDevicePackages avoids mocks, and installer builds direct Google Platform-Tools script', async () => {
  await assert.rejects(
    () => connectWirelessAdbDevice('192.168.1.77:5555', 'bad'),
    /6-digit/i
  );

  const badDisc = await disconnectWirelessAdbDevice('bad host;whoami');
  assert.equal(badDisc.ok, false);
  assert.match(badDisc.message, /Invalid ADB/i);

  const pkgs = await listDevicePackages('', false);
  assert.equal(pkgs.executedOnHost, false);
  assert.deepEqual(pkgs.packages, []);

  const installer = buildWindowsAdbInstallerScript();
  assert.ok(installer.includes('platform-tools-latest-windows.zip'));
  assert.ok(installer.includes('C:\\platform-tools'));
  assert.ok(installer.includes('Get-Command winget'));
  const resolvedAdb = resolveAdbToolBinary('adb');
  assert.ok(resolvedAdb === 'adb' || resolvedAdb.toLowerCase().endsWith('adb.exe'));
});
