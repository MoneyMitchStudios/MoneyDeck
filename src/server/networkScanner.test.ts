import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import {
  lookupMacVendor,
  parseArpTableOutput,
  parseWindowsNetshWlanOutput,
  probeLanDevicePorts,
  validateIpv4Address,
} from './networkScanner.ts';

test('parseWindowsNetshWlanOutput extracts SSID, BSSID, channel, band, and flags Open networks', () => {
  const sample = `
Interface name : Wi-Fi
There are 2 networks currently visible.

SSID 1 : Test-Office-5G
    Network type            : Infrastructure
    Authentication          : WPA3-Personal
    Encryption              : CCMP
    BSSID 1                 : 74:83:c2:4a:19:01
         Signal             : 92%
         Radio type         : 802.11ax
         Channel            : 44

SSID 2 : Guest_Open_Hotspot
    Network type            : Infrastructure
    Authentication          : Open
    Encryption              : None
    BSSID 1                 : 04:d4:c4:11:00:9e
         Signal             : 50%
         Channel            : 6
`;
  const nets = parseWindowsNetshWlanOutput(sample);
  assert.equal(nets.length, 2);
  assert.equal(nets[0].ssid, 'Test-Office-5G');
  assert.equal(nets[0].band, '5 GHz');
  assert.equal(nets[0].signalPct, 92);
  assert.equal(nets[0].securityWarning, undefined);

  assert.equal(nets[1].ssid, 'Guest_Open_Hotspot');
  assert.equal(nets[1].band, '2.4 GHz');
  assert.ok(nets[1].securityWarning?.includes('Unencrypted Open AP'));
});

test('parseArpTableOutput parses Windows arp -a and Linux ip neigh lines with OUI vendor lookup and empty openPorts', () => {
  const sample = `
  192.168.1.1           74-83-c2-4a-19-00     dynamic
  192.168.1.38          00-1a-11-8b-44-19     dynamic
  192.168.1.50 dev eth0 lladdr 00:11:32:9c:21:70 REACHABLE
`;
  const devices = parseArpTableOutput(sample);
  assert.equal(devices.length, 3);
  assert.equal(devices[0].deviceType, 'router');
  assert.equal(devices[1].vendor, 'Google Pixel / Nest');
  assert.equal(devices[1].deviceType, 'android');
  assert.deepEqual(devices[1].openPorts, []);
  assert.equal(devices[2].vendor, 'Synology Incorporated');
  assert.equal(devices[2].deviceType, 'server-nas');
});

test('parseWindowsNetshWlanOutput and parseArpTableOutput support Polish Windows locale output', () => {
  const plWifi = `
Nazwa interfejsu : Wi-Fi
Obecnie widocznych sieci: 2.

SSID 1 : Domowa-Siec-5G
    Typ sieci               : Infrastruktura
    Uwierzytelnianie        : WPA2-Personal
    Szyfrowanie             : CCMP
    BSSID 1                 : 74:83:c2:11:22:33
         Sygnał             : 84%
         Typ radia          : 802.11ac
         Kanał              : 36

SSID 2 : FreeCafe
    Typ sieci               : Infrastruktura
    Uwierzytelnianie        : Otwarte
    Szyfrowanie             : Brak
    BSSID 1                 : 04:d4:c4:44:55:66
         Sygnał             : 60%
         Kanał              : 11
`;
  const nets = parseWindowsNetshWlanOutput(plWifi);
  assert.equal(nets.length, 2);
  assert.equal(nets[0].ssid, 'Domowa-Siec-5G');
  assert.equal(nets[0].signalPct, 84);
  assert.equal(nets[0].channel, 36);
  assert.equal(nets[0].band, '5 GHz');
  assert.equal(nets[1].ssid, 'FreeCafe');
  assert.ok(nets[1].securityWarning?.includes('Unencrypted Open AP'));

  const plArp = `
Interfejs: 192.168.0.12 --- 0x9
  Adres internetowy     Adres fizyczny        Typ
  192.168.0.1           74-83-c2-aa-bb-cc     dynamiczne
  192.168.0.45          f0-d7-aa-11-22-33     statyczne
`;
  const lan = parseArpTableOutput(plArp);
  assert.equal(lan.length, 2);
  assert.equal(lan[0].ipAddress, '192.168.0.1');
  assert.equal(lan[1].vendor, 'Samsung Electronics');

  // OEM CP852 bytes decoded as UTF-8 turn 'ł' into U+FFFD replacement char
  const plOemWifi = `
SSID 1 : Biuro-5GHz
    Uwierzytelnianie        : WPA3-Personal
    Szyfrowanie             : CCMP
    BSSID 1                 : 74:83:c2:99:88:77
         Sygna\uFFFD             : 78%
         Kana\uFFFD              : 48
`;
  const oemNets = parseWindowsNetshWlanOutput(plOemWifi);
  assert.equal(oemNets.length, 1);
  assert.equal(oemNets[0].signalPct, 78);
  assert.equal(oemNets[0].channel, 48);
  assert.equal(oemNets[0].band, '5 GHz');
});

test('validateIpv4Address, lookupMacVendor, and probeLanDevicePorts probe genuine TCP sockets', async () => {
  assert.equal(validateIpv4Address('192.168.1.42'), true);
  assert.equal(validateIpv4Address('999.168.1.1'), false);
  assert.equal(validateIpv4Address('192.168.1.1;rm'), false);

  const oui = lookupMacVendor('F0-D7-AA-11-22-33');
  assert.equal(oui.vendor, 'Samsung Electronics');
  assert.equal(oui.deviceType, 'android');

  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    const probe = await probeLanDevicePorts('127.0.0.1', [port]);
    assert.equal(probe.ipAddress, '127.0.0.1');
    assert.equal(probe.reachable, true);
    assert.ok(probe.openPorts.includes(port));
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
