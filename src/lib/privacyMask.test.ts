import test from 'node:test';
import assert from 'node:assert/strict';
import {
  maskEndpoint,
  maskHost,
  maskIp,
  maskMac,
  maskPath,
  maskSensitiveText,
  maskSerial,
  maskSsid,
} from './privacyMask';

test('privacy helpers return original values when Private Mode is disabled', () => {
  assert.equal(maskIp('192.168.1.42', false), '192.168.1.42');
  assert.equal(maskMac('AA:BB:CC:DD:EE:FF', false), 'AA:BB:CC:DD:EE:FF');
  assert.equal(maskSsid('Studio_5G', false, 0), 'Studio_5G');
  assert.equal(maskHost('WORKSTATION-01', false), 'WORKSTATION-01');
  assert.equal(maskPath('X:\\MD-Workspace', false), 'X:\\MD-Workspace');
  assert.equal(maskSerial('R5CT123456', false), 'R5CT123456');
  assert.equal(maskEndpoint('127.0.0.1', 3000, false), '127.0.0.1:3000');
});

test('privacy helpers redact IPs, subnets, endpoints, MACs, SSIDs, hosts, paths, and serials', () => {
  assert.equal(maskIp('192.168.1.42', true), '•••.•••.•••.•••');
  assert.equal(maskIp('192.168.1.0/24', true), '•••.•••.•••.0/••');
  assert.equal(maskIp('127.0.0.1:3000', true), '•••.•••.•••.•••:••••');
  assert.equal(maskIp('fe80::1a2b:3c4d', true), '••••:••••::••••');
  assert.equal(maskEndpoint('192.168.1.10', 443, true), '•••.•••.•••.•••:••••');
  assert.equal(maskMac('aa-bb-cc-11-22-33', true), '••:••:••:••:••:••');
  assert.equal(maskSsid('MyHomeWifi', true, 2), 'SSID-03');
  assert.equal(maskHost('DESKTOP-K9Q2', true), 'HOST-••••');
  assert.equal(maskPath('X:\\MD-Workspace\\secrets', true), '•:\\••••••••');
  assert.equal(maskPath('/home/alex/projects', true), '/•••/••••••');
  assert.equal(maskSerial('192.168.1.50:5555', true), '•••.•••.•••.•••:••••');
  assert.equal(maskSerial('R5CT890123', true), 'DEV-••••••');
});

test('maskSensitiveText scrubs mixed terminal commands and logs cleanly', () => {
  const sample =
    'Test-NetConnection 192.168.0.105 mac aa:bb:cc:dd:ee:ff path C:\\Users\\Admin\\keys user admin@corp.local Bearer eyJhbGciOiJIUzI1NiJ9.abc';
  const masked = maskSensitiveText(sample, true);
  assert.ok(!masked.includes('192.168.0.105'));
  assert.ok(!masked.includes('aa:bb:cc:dd:ee:ff'));
  assert.ok(!masked.includes('Admin'));
  assert.ok(!masked.includes('admin@corp.local'));
  assert.ok(!masked.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(masked.includes('•••.•••.•••.•••'));
  assert.ok(masked.includes('••:••:••:••:••:••'));
  assert.ok(masked.includes('[REDACTED-TOKEN]'));
});
