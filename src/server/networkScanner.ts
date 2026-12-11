import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';
import type {
  ActiveSocketConnection,
  LanDeviceInfo,
  NetworkRadarOverview,
  WifiNetworkInfo,
} from '../types/moneydeck.ts';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;

const OUI_VENDOR_MAP: Array<{ prefix: string; vendor: string; type: LanDeviceInfo['deviceType'] }> = [
  { prefix: '00:1a:11', vendor: 'Google Pixel / Nest', type: 'android' },
  { prefix: '3c:5a:b4', vendor: 'Google Inc.', type: 'android' },
  { prefix: 'f0:d7:aa', vendor: 'Samsung Electronics', type: 'android' },
  { prefix: 'bc:14:85', vendor: 'Samsung Electronics', type: 'android' },
  { prefix: '64:cc:2e', vendor: 'Xiaomi Communications', type: 'android' },
  { prefix: '28:6c:07', vendor: 'Xiaomi Communications', type: 'android' },
  { prefix: 'c0:ee:fb', vendor: 'OnePlus Technology', type: 'android' },
  { prefix: 'dc:a6:32', vendor: 'Raspberry Pi Trading', type: 'iot' },
  { prefix: 'b8:27:eb', vendor: 'Raspberry Pi Foundation', type: 'iot' },
  { prefix: 'e4:5f:01', vendor: 'Raspberry Pi Trading', type: 'iot' },
  { prefix: '24:0a:c4', vendor: 'Espressif (ESP32/IoT)', type: 'iot' },
  { prefix: '30:ae:a4', vendor: 'Espressif (ESP32/IoT)', type: 'iot' },
  { prefix: '00:17:88', vendor: 'Philips Hue (Signify)', type: 'iot' },
  { prefix: 'b8:e9:37', vendor: 'Sonos, Inc.', type: 'iot' },
  { prefix: '00:11:32', vendor: 'Synology Incorporated', type: 'server-nas' },
  { prefix: '24:5e:be', vendor: 'QNAP Systems', type: 'server-nas' },
  { prefix: '00:15:5d', vendor: 'Microsoft Hyper-V', type: 'server-nas' },
  { prefix: '08:00:27', vendor: 'Oracle VirtualBox', type: 'server-nas' },
  { prefix: '00:0c:29', vendor: 'VMware Virtual NIC', type: 'server-nas' },
  { prefix: '00:50:56', vendor: 'VMware ESXi / Workstation', type: 'server-nas' },
  { prefix: '52:54:00', vendor: 'QEMU / KVM / Proxmox', type: 'server-nas' },
  { prefix: 'bc:24:11', vendor: 'Proxmox Server Solutions', type: 'server-nas' },
  { prefix: '74:83:c2', vendor: 'Ubiquiti UniFi', type: 'router' },
  { prefix: 'fc:ec:da', vendor: 'Ubiquiti Networks', type: 'router' },
  { prefix: '50:c7:bf', vendor: 'TP-Link Technologies', type: 'router' },
  { prefix: 'b0:be:76', vendor: 'TP-Link Corporation', type: 'router' },
  { prefix: '04:d4:c4', vendor: 'ASUSTek Computer', type: 'router' },
  { prefix: 'c4:ad:34', vendor: 'MikroTik RouterBOARD', type: 'router' },
  { prefix: '48:8f:5a', vendor: 'MikroTik', type: 'router' },
  { prefix: 'a0:40:a0', vendor: 'NETGEAR', type: 'router' },
  { prefix: '00:1b:2f', vendor: 'NETGEAR', type: 'router' },
  { prefix: '00:1e:13', vendor: 'Cisco Systems', type: 'router' },
  { prefix: 'a4:83:e7', vendor: 'Apple, Inc.', type: 'workstation' },
  { prefix: '3c:22:fb', vendor: 'Apple, Inc.', type: 'workstation' },
  { prefix: 'f0:18:98', vendor: 'Apple, Inc.', type: 'workstation' },
  { prefix: '8c:85:90', vendor: 'Intel Corporate', type: 'workstation' },
  { prefix: 'd8:bb:c1', vendor: 'Micro-Star INTL (MSI)', type: 'workstation' },
  { prefix: '18:c0:4d', vendor: 'GIGA-BYTE Technology', type: 'workstation' },
  { prefix: '00:e0:4c', vendor: 'Realtek Semiconductor', type: 'workstation' },
  { prefix: '54:bf:64', vendor: 'Dell Inc.', type: 'workstation' },
  { prefix: '3c:52:82', vendor: 'Hewlett Packard', type: 'workstation' },
  { prefix: '98:fa:9b', vendor: 'Lenovo', type: 'workstation' },
  { prefix: '00:d9:d1', vendor: 'Sony PlayStation', type: 'iot' },
  { prefix: '98:b6:e9', vendor: 'Nintendo Co., Ltd.', type: 'iot' },
  { prefix: 'dc:a9:04', vendor: 'Apple / Workstation', type: 'workstation' },
];

export function validateIpv4Address(ip: string): boolean {
  const clean = ip.trim();
  if (!IPV4_REGEX.test(clean)) return false;
  const octets = clean.split('.').map(Number);
  return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
}

export function lookupMacVendor(mac: string): {
  vendor: string;
  deviceType: LanDeviceInfo['deviceType'];
} {
  const norm = mac.trim().toLowerCase().replace(/-/g, ':');
  for (const item of OUI_VENDOR_MAP) {
    if (norm.startsWith(item.prefix)) {
      return { vendor: item.vendor, deviceType: item.type };
    }
  }
  return { vendor: 'Unknown Vendor', deviceType: 'unknown' };
}

export function parseWindowsNetshWlanOutput(raw: string): WifiNetworkInfo[] {
  const networks: WifiNetworkInfo[] = [];
  const blocks = raw.split(/\bSSID\s+\d+\s*:/i).slice(1);

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    const ssid = (lines[0] || '').trim() || '(Hidden SSID)';
    // Match English, Polish, German, French, and Spanish Windows netsh wlan labels (resilient to CP852/CP437 OEM diacritics)
    const authMatch = block.match(
      /(?:Authentication|Uwierzytelnianie|Authentifizierung|Authentification|Autenticaci[^\s:]{0,2}n)\s*:\s*([^\r\n]+)/i
    );
    const encMatch = block.match(
      /(?:Encryption|Szyfrowanie|Verschl[^\s:]{0,2}sselung|Chiffrement|Cifrado)\s*:\s*([^\r\n]+)/i
    );

    const authentication = authMatch ? authMatch[1].trim() : 'Unknown';
    const encryption = encMatch ? encMatch[1].trim() : 'Unknown';
    const isOpen =
      /\b(open|none|otwarte|otwarta|brak|offen|ouvert|abierta)\b/i.test(authentication) ||
      /^(none|brak|keine|aucun|ninguno)$/i.test(encryption);

    // Split per-BSSID subsections so mesh / multi-band APs (2.4 / 5 / 6 GHz) all appear
    const bssidSections = block.split(/(?=BSSID\s+\d+\s*:)/i).filter((s) => /^BSSID\s+\d+\s*:/i.test(s.trim()));
    const sectionsToParse = bssidSections.length > 0 ? bssidSections : [block];

    for (const section of sectionsToParse) {
      const bssidMatch = section.match(/BSSID\s+\d+\s*:\s*([0-9a-fA-F:]{17})/i);
      const signalMatch =
        section.match(/(?:Signal|Sygna[^\s:]{0,2}|Se[^\s:]{0,2}al)\s*:\s*(\d+)%/i) ??
        section.match(/:\s*(\d+)%/);
      const channelMatch = section.match(/(?:Channel|Kana[^\s:]{0,2}|Canal)\s*:\s*(\d+)/i);

      const signalPct = signalMatch ? Math.min(100, Math.max(0, Number(signalMatch[1]))) : 0;
      const rssiDbm = Math.round(signalPct / 2 - 100);
      const channel = channelMatch ? Number(channelMatch[1]) : 0;
      const band: WifiNetworkInfo['band'] =
        channel > 177 ? '6 GHz' : channel > 14 ? '5 GHz' : '2.4 GHz';

      networks.push({
        ssid,
        bssid: bssidMatch ? bssidMatch[1].toUpperCase() : '00:00:00:00:00:00',
        signalPct,
        rssiDbm,
        channel,
        band,
        authentication,
        encryption,
        isConnected: false,
        securityWarning: isOpen
          ? 'Unencrypted Open AP detected nearby — vulnerable to packet sniffing & Evil Twin MITM.'
          : undefined,
      });
    }
  }

  return networks;
}

export function parseArpTableOutput(raw: string): LanDeviceInfo[] {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const devices: LanDeviceInfo[] = [];
  const seenIps = new Set<string>();

  for (const line of lines) {
    // Match Windows `arp -a` or Linux `ip neigh`
    const ipMatch = line.match(/\b((?:\d{1,3}\.){3}\d{1,3})\b/);
    const macMatch = line.match(/\b([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})\b/);
    if (!ipMatch || !macMatch) continue;

    const ip = ipMatch[1];
    if (ip.startsWith('224.') || ip.startsWith('239.') || ip.endsWith('.255') || seenIps.has(ip)) {
      continue;
    }
    seenIps.add(ip);

    const mac = macMatch[1].replace(/-/g, ':').toUpperCase();
    if (mac === 'FF:FF:FF:FF:FF:FF' || mac === '00:00:00:00:00:00') continue;

    const { vendor, deviceType } = lookupMacVendor(mac);
    const isGateway = ip.endsWith('.1');
    devices.push({
      ipAddress: ip,
      macAddress: mac,
      hostname: ip,
      vendor: isGateway && deviceType === 'unknown' ? 'Default Gateway / Router' : vendor,
      deviceType: isGateway ? 'router' : deviceType,
      state: /perm|static|statyczn/i.test(line) ? 'Permanent' : /stale/i.test(line) ? 'Stale' : 'Reachable',
      latencyMs: 0,
      openPorts: [],
    });
  }

  return devices;
}

function parseNmcliWifiOutput(raw: string): WifiNetworkInfo[] {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const networks: WifiNetworkInfo[] = [];
  for (const line of lines) {
    // Escaped colons in BSSID handled by splitting unescaped colons
    const parts = line.split(/(?<!\\):/).map((s) => s.replace(/\\:/g, ':'));
    if (parts.length < 5) continue;
    const [active, ssidRaw, bssidRaw, signalRaw, chanRaw, securityRaw] = parts;
    const ssid = ssidRaw.trim() || '(Hidden SSID)';
    const signalPct = Math.min(100, Math.max(0, Number(signalRaw) || 0));
    const channel = Number(chanRaw) || 0;
    const band: WifiNetworkInfo['band'] =
      channel > 177 ? '6 GHz' : channel > 14 ? '5 GHz' : '2.4 GHz';
    const sec = (securityRaw || 'Open').trim();
    const isOpen = !sec || /^--$/i.test(sec) || /open|none/i.test(sec);
    networks.push({
      ssid,
      bssid: (bssidRaw || '00:00:00:00:00:00').toUpperCase(),
      signalPct,
      rssiDbm: Math.round(signalPct / 2 - 100),
      channel,
      band,
      authentication: isOpen ? 'Open' : sec,
      encryption: isOpen ? 'None' : 'AES / CCMP',
      isConnected: active === 'yes' || active === '*',
      securityWarning: isOpen
        ? 'Unencrypted Open AP detected nearby — vulnerable to packet sniffing & Evil Twin MITM.'
        : undefined,
    });
  }
  return networks;
}

function parseLinuxSsConnections(raw: string): ActiveSocketConnection[] {
  const lines = raw.split(/\r?\n/).slice(1).filter(Boolean);
  const conns: ActiveSocketConnection[] = [];
  let idx = 0;

  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 6) continue;
    const proto = parts[0].toUpperCase();
    const state = parts[1].toUpperCase();
    const localRaw = parts[4];
    const remoteRaw = parts[5];

    const splitHostPort = (ep: string): { addr: string; port: number } => {
      const lastColon = ep.lastIndexOf(':');
      if (lastColon === -1) return { addr: ep, port: 0 };
      const addr = ep.slice(0, lastColon).replace(/^\[|\]$/g, '');
      const portStr = ep.slice(lastColon + 1);
      const port = portStr === '*' ? 0 : Number(portStr) || 0;
      return { addr, port };
    };

    const local = splitHostPort(localRaw);
    const remote = splitHostPort(remoteRaw);
    const procMatch = line.match(/\("([^"]+)",pid=(\d+)/);
    const pid = procMatch ? Number(procMatch[2]) : 0;
    const processName = procMatch ? procMatch[1] : 'system';
    const isLoopback =
      local.addr === '127.0.0.1' || local.addr === '::1' || local.addr.startsWith('127.');

    idx += 1;
    conns.push({
      id: `sock-${idx}`,
      protocol: proto.startsWith('UDP') ? 'UDP' : 'TCP',
      localAddress: local.addr,
      localPort: local.port,
      remoteAddress: remote.addr,
      remotePort: remote.port,
      state,
      processName,
      pid,
      isLoopback,
    });
    if (conns.length >= 60) break;
  }

  return conns;
}

function parseProcNetTcpConnections(content: string): ActiveSocketConnection[] {
  const lines = content.split(/\r?\n/).slice(1).filter(Boolean);
  const stateMap: Record<string, string> = {
    '01': 'ESTABLISHED',
    '0A': 'LISTEN',
    '06': 'TIME_WAIT',
    '02': 'SYN_SENT',
  };
  const decodeEndpoint = (hexEp: string): { addr: string; port: number } => {
    const [ipHex, portHex] = hexEp.split(':');
    const port = portHex ? parseInt(portHex, 16) : 0;
    if (ipHex && ipHex.length === 8) {
      const addr = [
        parseInt(ipHex.slice(6, 8), 16),
        parseInt(ipHex.slice(4, 6), 16),
        parseInt(ipHex.slice(2, 4), 16),
        parseInt(ipHex.slice(0, 2), 16),
      ].join('.');
      return { addr, port: Number.isFinite(port) ? port : 0 };
    }
    return { addr: '0.0.0.0', port: Number.isFinite(port) ? port : 0 };
  };

  const conns: ActiveSocketConnection[] = [];
  let idx = 0;
  for (const line of lines) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const mappedState = stateMap[cols[3]];
    if (!mappedState) continue;
    const local = decodeEndpoint(cols[1]);
    const remote = decodeEndpoint(cols[2]);
    idx += 1;
    conns.push({
      id: `proc-${idx}`,
      protocol: 'TCP',
      localAddress: local.addr,
      localPort: local.port,
      remoteAddress: remote.addr,
      remotePort: remote.port,
      state: mappedState,
      processName: local.port === 3000 ? 'node (MoneyDeck)' : 'kernel-socket',
      pid: local.port === 3000 ? process.pid : 0,
      isLoopback: local.addr === '127.0.0.1' || local.addr.startsWith('127.'),
    });
    if (conns.length >= 60) break;
  }
  return conns;
}

const VIRTUAL_ADAPTER_RE =
  /\b(vethernet|wsl|hyper-v|docker|virtualbox|vbox|vmware|vmnet|tailscale|wireguard|zerotier|npcap|loopback|nordlynx|hamachi|bluetooth|teredo)\b/i;

export function selectBestLocalSubnet(
  ifaces: Record<string, Array<{ family: string | number; internal: boolean; address: string }> | undefined>
): { localIp: string; subnetPrefix: string; wifiInterface: string } {
  const candidates: Array<{
    score: number;
    localIp: string;
    subnetPrefix: string;
    wifiInterface: string;
  }> = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      const isIpv4 = entry.family === 'IPv4' || entry.family === 4;
      if (!isIpv4 || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue; // APIPA link-local

      const parts = entry.address.split('.');
      let score = 50;
      if (VIRTUAL_ADAPTER_RE.test(name)) score -= 40;
      if (/^(wi-fi|wifi|wlan|ethernet|en\d+|eth\d+|wlp|enp)/i.test(name)) score += 30;
      if (entry.address.startsWith('192.168.') || entry.address.startsWith('10.')) score += 15;
      if (entry.address.startsWith('172.')) score += 5;

      candidates.push({
        score,
        localIp: entry.address,
        subnetPrefix: `${parts[0]}.${parts[1]}.${parts[2]}.0/24`,
        wifiInterface: name,
      });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    return {
      localIp: best.localIp,
      subnetPrefix: best.subnetPrefix,
      wifiInterface: best.wifiInterface,
    };
  }

  return {
    localIp: '127.0.0.1',
    subnetPrefix: '127.0.0.0/8',
    wifiInterface: 'Loopback',
  };
}

function detectLocalSubnet(): { localIp: string; subnetPrefix: string; wifiInterface: string } {
  return selectBestLocalSubnet(os.networkInterfaces());
}

async function listLiveActiveConnections(): Promise<ActiveSocketConnection[]> {
  if (process.platform === 'win32') {
    const psBin = resolveWindowsBinary('powershell');
    try {
      const { stdout } = await execFileAsync(
        psBin,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-NetTCPConnection -State Listen,Established -ErrorAction SilentlyContinue | Select-Object -First 60 LocalAddress,LocalPort,RemoteAddress,RemotePort,State,OwningProcess | ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; [PSCustomObject]@{ LocalAddress=[string]$_.LocalAddress; LocalPort=[int]$_.LocalPort; RemoteAddress=[string]$_.RemoteAddress; RemotePort=[int]$_.RemotePort; State=[string]$_.State; Pid=[int]$_.OwningProcess; ProcessName=if($p){[string]$p.ProcessName}else{"system"} } } | ConvertTo-Json -Compress',
        ],
        { timeout: 6000, windowsHide: true, env: buildWindowsAugmentedEnv() }
      );
      const parsed = JSON.parse(stdout || '[]');
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      return arr
        .filter((c) => c && typeof c.LocalPort === 'number')
        .map((c, idx) => {
          const localAddress = String(c.LocalAddress ?? '0.0.0.0');
          return {
            id: `win-sock-${idx + 1}`,
            protocol: 'TCP' as const,
            localAddress,
            localPort: Number(c.LocalPort),
            remoteAddress: String(c.RemoteAddress ?? '0.0.0.0'),
            remotePort: Number(c.RemotePort ?? 0),
            state: String(c.State ?? 'LISTEN').toUpperCase(),
            processName: String(c.ProcessName ?? 'system'),
            pid: Number(c.Pid ?? 0),
            isLoopback: localAddress === '127.0.0.1' || localAddress === '::1',
          };
        });
    } catch {
      return [];
    }
  }

  try {
    const { stdout } = await execFileAsync('ss', ['-tunp'], { timeout: 3500, windowsHide: true });
    const parsed = parseLinuxSsConnections(stdout || '');
    if (parsed.length > 0) return parsed;
  } catch {
    // Fall through to /proc/net/tcp
  }

  try {
    if (fs.existsSync('/proc/net/tcp')) {
      return parseProcNetTcpConnections(fs.readFileSync('/proc/net/tcp', 'utf8'));
    }
  } catch {
    // Ignore
  }

  return [];
}

export async function getNetworkRadarOverview(): Promise<NetworkRadarOverview> {
  const { localIp, subnetPrefix, wifiInterface } = detectLocalSubnet();
  let wifiNetworks: WifiNetworkInfo[] = [];
  let lanDevices: LanDeviceInfo[] = [];

  if (process.platform === 'win32') {
    const netshBin = resolveWindowsBinary('netsh');
    const winEnv = buildWindowsAugmentedEnv();
    try {
      const wlanRes = await execFileAsync(netshBin, ['wlan', 'show', 'networks', 'mode=bssid'], {
        timeout: 4500,
        windowsHide: true,
        env: winEnv,
      });
      wifiNetworks = parseWindowsNetshWlanOutput(wlanRes.stdout || '');

      // Check currently connected SSID via netsh wlan show interfaces
      const ifaceRes = await execFileAsync(netshBin, ['wlan', 'show', 'interfaces'], {
        timeout: 3500,
        windowsHide: true,
        env: winEnv,
      }).catch(() => ({ stdout: '' }));
      const activeSsidMatch = (ifaceRes.stdout || '').match(/^\s*SSID\s*:\s*([^\r\n]+)/im);
      const activeSsid = activeSsidMatch ? activeSsidMatch[1].trim() : '';
      if (activeSsid) {
        wifiNetworks = wifiNetworks.map((n) => ({
          ...n,
          isConnected: n.ssid === activeSsid,
        }));
      }
    } catch {
      wifiNetworks = [];
    }
  } else {
    try {
      const nmRes = await execFileAsync(
        'nmcli',
        ['-t', '-f', 'ACTIVE,SSID,BSSID,SIGNAL,CHAN,SECURITY', 'dev', 'wifi', 'list'],
        { timeout: 4000, windowsHide: true }
      );
      wifiNetworks = parseNmcliWifiOutput(nmRes.stdout || '');
    } catch {
      wifiNetworks = [];
    }
  }

  try {
    const arpBin = process.platform === 'win32' ? resolveWindowsBinary('arp') : 'arp';
    const arpRes = await execFileAsync(arpBin, ['-a'], {
      timeout: 3500,
      windowsHide: true,
      env: process.platform === 'win32' ? buildWindowsAugmentedEnv() : process.env,
    });
    lanDevices = parseArpTableOutput(arpRes.stdout || '');
  } catch {
    try {
      const ipNeighRes = await execFileAsync('ip', ['neigh'], {
        timeout: 3500,
        windowsHide: true,
      });
      lanDevices = parseArpTableOutput(ipNeighRes.stdout || '');
    } catch {
      lanDevices = [];
    }
  }

  const activeConnections = await listLiveActiveConnections();

  const notes: string[] = [];
  if (wifiNetworks.length === 0) {
    notes.push(
      process.platform === 'win32'
        ? 'No Wi-Fi access points returned by netsh wlan (no active Wi-Fi adapter or Windows Location permission disabled).'
        : 'No wireless adapter or Wi-Fi networks detected on this host.'
    );
  }
  if (lanDevices.length === 0) {
    notes.push('No neighboring ARP/LAN hosts detected in the local neighbor cache.');
  }

  return {
    platform: process.platform,
    localIp,
    subnetPrefix,
    wifiInterface,
    wifiNetworks,
    lanDevices,
    activeConnections,
    scannedAt: new Date().toISOString(),
    note: notes.length > 0 ? notes.join(' ') : undefined,
  };
}

export async function probeLanDevicePorts(
  ipAddress: string,
  portsToProbe: number[] = [22, 80, 443, 445, 3000, 3389, 5555, 8080, 11434]
): Promise<{
  ipAddress: string;
  reachable: boolean;
  latencyMs: number;
  openPorts: number[];
}> {
  if (!validateIpv4Address(ipAddress)) {
    throw new Error('Invalid IPv4 address for LAN probe.');
  }

  const started = Date.now();
  const cleanPorts = portsToProbe
    .map((p) => Number(p))
    .filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535)
    .slice(0, 16);

  const checkPort = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          socket.destroy();
          resolve(ok);
        }
      };
      socket.setTimeout(350);
      socket.once('connect', () => finish(true));
      socket.once('timeout', () => finish(false));
      socket.once('error', () => finish(false));
      socket.connect(port, ipAddress);
    });

  const results = await Promise.all(cleanPorts.map(async (p) => ((await checkPort(p)) ? p : null)));
  const openPorts = results.filter((p): p is number => p !== null);

  return {
    ipAddress,
    reachable: openPorts.length > 0,
    latencyMs: Math.max(1, Date.now() - started),
    openPorts,
  };
}

const MAC_REGEX = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;

export function normalizeMacAddress(mac: string): string | null {
  const trimmed = mac.trim();
  if (!MAC_REGEX.test(trimmed)) return null;
  return trimmed.replace(/-/g, ':').toUpperCase();
}

export function buildWakeOnLanMagicPacket(mac: string): Buffer | null {
  const norm = normalizeMacAddress(mac);
  if (!norm) return null;
  const macBytes = Buffer.from(norm.split(':').map((hex) => parseInt(hex, 16)));
  const packet = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

export async function sendWakeOnLanPacket(mac: string): Promise<{ ok: boolean; message: string }> {
  const norm = normalizeMacAddress(mac);
  const packet = buildWakeOnLanMagicPacket(mac);
  if (!norm || !packet) {
    return { ok: false, message: 'Invalid MAC address format (expected AA:BB:CC:DD:EE:FF).' };
  }
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    socket.on('error', (err) => {
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve({ ok: false, message: `Wake-on-LAN socket error: ${err.message}` });
    });
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        socket.send(packet, 0, packet.length, 9, '255.255.255.255', (err) => {
          try {
            socket.close();
          } catch {
            // ignore
          }
          if (err) {
            resolve({ ok: false, message: `Failed to broadcast magic packet: ${err.message}` });
          } else {
            resolve({ ok: true, message: `Broadcasted Wake-on-LAN magic packet to ${norm} (UDP :9).` });
          }
        });
      } catch (err) {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve({ ok: false, message: err instanceof Error ? err.message : 'WoL broadcast failed.' });
      }
    });
  });
}

export function parsePingReachability(
  stdout: string,
  fallbackLatencyMs: number
): { reachable: boolean; latencyMs: number } {
  const text = stdout || '';
  const hasTtl = /\bTTL=\d+/i.test(text);
  const unreachableHint =
    /destination host unreachable|request timed out|host docelowy jest nieosi|uplyn|upłyn|100%\s*(?:loss|straty|packet loss)/i.test(
      text
    );
  const reachable = hasTtl && !unreachableHint;
  const timeMatch = text.match(/(?:time|czas|zeit)[=<]\s*([\d.]+)\s*ms/i);
  const latencyMs = timeMatch
    ? Math.max(1, Math.round(Number(timeMatch[1])))
    : Math.max(1, fallbackLatencyMs);
  return { reachable, latencyMs };
}

export async function pingLanHost(ipAddress: string): Promise<{
  ipAddress: string;
  reachable: boolean;
  latencyMs: number;
}> {
  if (!validateIpv4Address(ipAddress)) {
    throw new Error('Invalid IPv4 address for ping.');
  }
  const started = Date.now();
  try {
    const args =
      process.platform === 'win32'
        ? ['-n', '1', '-w', '1200', ipAddress.trim()]
        : ['-c', '1', '-W', '1', ipAddress.trim()];
    const { stdout } = await execFileAsync('ping', args, { timeout: 2500, windowsHide: true });
    const parsed = parsePingReachability(stdout, Date.now() - started);
    return { ipAddress: ipAddress.trim(), reachable: parsed.reachable, latencyMs: parsed.latencyMs };
  } catch {
    return { ipAddress: ipAddress.trim(), reachable: false, latencyMs: Math.max(1, Date.now() - started) };
  }
}
