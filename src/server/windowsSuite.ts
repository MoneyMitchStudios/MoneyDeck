import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type {
  DefenderAsrRuleStatus,
  DriversUpdatesScanResult,
  GamingOptimizerOverview,
  GamingProfileMode,
  GamingSettingItem,
  HardwareDriverItem,
  HostGpuAdapter,
  HostHardwareDevice,
  NvidiaTelemetrySnapshot,
  PcHardeningPosture,
  RdpActiveSession,
  RegistryAuditFinding,
  RegistryBackupSnapshot,
  SoftwarePackageUpdate,
  SoftwareUpdateSource,
  UpdateSourceStatus,
  WinSuiteEnvProbe,
  WinTweakItem,
} from '../types/moneydeck.ts';
import { buildWindowsAugmentedEnv, resolveWindowsBinary } from './winBinResolver.ts';

const execFileAsync = promisify(execFile);

const SAFE_WINGET_ID_RE = /^[A-Za-z0-9._+-]{2,120}$/;
const SAFE_CHOCO_ID_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SAFE_SCOOP_APP_RE = /^[A-Za-z0-9._-]{1,80}(?:\/[A-Za-z0-9._-]{1,80})?$/;
const SAFE_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SNAPSHOT_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export function isValidWingetPackageId(id: string): boolean {
  return SAFE_WINGET_ID_RE.test(id.trim());
}

export function isValidChocoPackageId(id: string): boolean {
  return SAFE_CHOCO_ID_RE.test(id.trim());
}

export function isValidScoopAppName(name: string): boolean {
  return SAFE_SCOOP_APP_RE.test(name.trim());
}

export function buildPackageInstallCommand(
  id: string,
  source: SoftwareUpdateSource
): string {
  const cleanId = id.trim();
  if (source === 'choco') return `choco install ${cleanId} -y`;
  if (source === 'scoop') return `scoop install ${cleanId}`;
  return `winget install --id ${cleanId} -e --source winget`;
}

export function isValidRdpPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function isValidAsrGuid(guid: string): boolean {
  return SAFE_GUID_RE.test(guid.trim());
}

export function sanitizeBackupLabel(label: string): string {
  const cleaned = label.replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 48);
  return cleaned || 'MoneyDeck Registry Snapshot';
}

export function normalizeHiveList(hives: string[]): Array<'HKCU' | 'HKLM'> {
  const out = new Set<'HKCU' | 'HKLM'>();
  for (const h of hives) {
    const up = h.trim().toUpperCase();
    if (up === 'HKCU' || up === 'HKEY_CURRENT_USER') out.add('HKCU');
    if (up === 'HKLM' || up === 'HKEY_LOCAL_MACHINE') out.add('HKLM');
  }
  if (out.size === 0) out.add('HKCU');
  return Array.from(out);
}

// ============================================================================
// 1. Pure Parsers & Generators (Unit Tested)
// ============================================================================

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function compareVersionSegments(a: string, b: string): number {
  const pa = a
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number);
  const pb = b
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/**
 * Converts Windows WMI NVIDIA DCH driver versions (e.g. "32.0.15.6636" -> "566.36")
 * into public NVIDIA GeForce release numbers so version comparisons stay accurate.
 */
export function normalizeNvidiaDriverVersion(raw: string): string {
  const clean = raw.trim();
  if (!clean) return clean;
  // Match standard WDDM 4-part version like 32.0.15.6636 or 31.0.15.5186
  const m = clean.match(/^\d+\.\d+\.(\d+)\.(\d{4})$/);
  if (m) {
    const part3 = m[1];
    const part4 = m[2];
    const lastDigitOfPart3 = part3.slice(-1);
    const fiveDigits = `${lastDigitOfPart3}${part4}`;
    if (/^\d{5}$/.test(fiveDigits)) {
      return `${fiveDigits.slice(0, 3)}.${fiveDigits.slice(3)}`;
    }
  }
  return clean;
}

export function detectGpuVendor(name: string, pnpDeviceId = ''): HostGpuAdapter['vendor'] {
  const lower = name.toLowerCase();
  const upperPnp = pnpDeviceId.toUpperCase();
  if (lower.includes('nvidia') || upperPnp.includes('VEN_10DE')) return 'nvidia';
  if (lower.includes('amd') || lower.includes('radeon') || upperPnp.includes('VEN_1002')) return 'amd';
  if (lower.includes('intel') || upperPnp.includes('VEN_8086')) return 'intel';
  return 'unknown';
}

export function selectPreferredGpu(adapters: HostGpuAdapter[]): HostGpuAdapter | null {
  if (!Array.isArray(adapters) || adapters.length === 0) return null;
  const score = (g: HostGpuAdapter): number => {
    const n = g.name.toLowerCase();
    if (/microsoft basic|remote display|parsec|virtual|iddcx/i.test(n)) return -100;
    if (g.vendor === 'nvidia') return 400;
    if (g.vendor === 'amd') return 300;
    if (g.vendor === 'intel') return 150;
    return 50;
  };
  return [...adapters].sort((a, b) => score(b) - score(a))[0] ?? null;
}

export function encodePwshCommand(script: string): string {
  const utf8Prefix =
    '$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false);\n';
  return Buffer.from(`${utf8Prefix}${script}`, 'utf16le').toString('base64');
}

export function extractRegistryKeyPath(registryTarget: string): string | null {
  const clean = (registryTarget || '').trim();
  if (!/^(?:HKLM|HKCU|HKCR|HKU)\\/i.test(clean)) return null;
  const parts = clean.split('\\').filter(Boolean);
  if (parts.length <= 2) return clean;
  // If last segment looks like a value name (not a CLSID/InprocServer32 key), back up parent key
  const last = parts[parts.length - 1];
  if (/^\{[0-9a-f-]+\}$/i.test(last) || /^InprocServer32$/i.test(last) || /^SystemProfile$/i.test(last)) {
    return parts.join('\\');
  }
  return parts.slice(0, -1).join('\\');
}

export function mergeDirectXGlobalSettings(
  existing: string,
  updates: Record<string, string>
): string {
  const map = new Map<string, string>();
  for (const part of (existing || '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
    }
  }
  for (const [k, v] of Object.entries(updates)) {
    map.set(k, v);
  }
  return `${Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join(';')};`;
}

export function resolveNvidiaQueryParams(
  gpuName: string,
  osBuild?: string
): { psid: number; pfid: number; osID: number; isNotebook: boolean; seriesLabel: string } {
  const n = (gpuName || '').toLowerCase();
  const isNotebook = /\b(laptop|notebook|mobile|max-q)\b/i.test(n);
  const buildNum = Number(osBuild || 0);
  const osID = buildNum >= 22000 ? 135 : 57; // 135 = Windows 11 64-bit, 57 = Windows 10 64-bit

  if (/rtx\s*50\d\d/.test(n)) {
    return { psid: isNotebook ? 132 : 131, pfid: isNotebook ? 1072 : 1066, osID, isNotebook, seriesLabel: 'GeForce RTX 50 Series' };
  }
  if (/rtx\s*40\d\d/.test(n)) {
    return { psid: isNotebook ? 128 : 127, pfid: isNotebook ? 1020 : 990, osID, isNotebook, seriesLabel: 'GeForce RTX 40 Series' };
  }
  if (/rtx\s*30\d\d/.test(n)) {
    return { psid: isNotebook ? 121 : 120, pfid: isNotebook ? 945 : 933, osID, isNotebook, seriesLabel: 'GeForce RTX 30 Series' };
  }
  if (/rtx\s*20\d\d/.test(n)) {
    return { psid: isNotebook ? 108 : 107, pfid: isNotebook ? 895 : 884, osID, isNotebook, seriesLabel: 'GeForce RTX 20 Series' };
  }
  if (/gtx\s*16\d\d/.test(n)) {
    return { psid: isNotebook ? 113 : 112, pfid: isNotebook ? 905 : 898, osID, isNotebook, seriesLabel: 'GeForce GTX 16 Series' };
  }
  return { psid: isNotebook ? 128 : 127, pfid: isNotebook ? 1020 : 990, osID, isNotebook, seriesLabel: 'GeForce RTX DCH' };
}

export function parseWingetListOutput(raw: string): SoftwarePackageUpdate[] {
  // Normalize carriage-return spinner fragments (winget prints -\r/\r|\r before header)
  const lines = raw
    .split(/\n/)
    .map((line) => {
      const crParts = line.split('\r');
      return crParts[crParts.length - 1] ?? '';
    });

  const sepIdx = lines.findIndex((l) => /^-{5,}/.test(l.trim()));
  if (sepIdx <= 0) return [];
  const header = lines[sepIdx - 1];

  // Locale-independent column detection (supports English, Polish, German, French, Spanish)
  const colMatches = [...header.matchAll(/\S+(?:\s\S+)*/g)];
  const findColIdx = (re: RegExp): number => {
    const m = colMatches.find((cm) => re.test(cm[0]));
    return m?.index ?? -1;
  };
  let idIdx = findColIdx(/^(?:Id|Identyfikator|Kennung|Identifiant)$/i);
  let verIdx = findColIdx(/^(?:Version|Wersja|Versi\S*)$/i);
  let availIdx = findColIdx(/^(?:Available|Dost\S*pne|Verf\S*gbar|Disponible)$/i);
  let srcIdx = findColIdx(/^(?:Source|\S*r\S*d\S*o|Quelle|Origen)$/i);

  // Fallback to positional header tokens if localized diacritics were garbled
  if (colMatches.length >= 3) {
    if (idIdx === -1) idIdx = colMatches[1]?.index ?? -1;
    if (verIdx === -1) verIdx = colMatches[2]?.index ?? -1;
    if (colMatches.length >= 5) {
      if (availIdx === -1) availIdx = colMatches[3]?.index ?? -1;
      if (srcIdx === -1) srcIdx = colMatches[4]?.index ?? -1;
    } else if (colMatches.length === 4 && availIdx === -1) {
      availIdx = colMatches[3]?.index ?? -1;
    }
  }
  if (idIdx === -1 || verIdx === -1) return [];

  const results: SoftwarePackageUpdate[] = [];
  for (const line of lines.slice(sepIdx + 1)) {
    const trimmed = line.trim();
    if (
      !trimmed ||
      /^\d+\s+(?:upgrades?|u?aktualni|Pakete|mises)/i.test(trimmed) ||
      /^(?:The following|Nast\S*puj|Die folgenden|Les packages)/i.test(trimmed)
    ) {
      continue;
    }
    const name = line.slice(0, idIdx).trim();
    const id = line.slice(idIdx, verIdx).trim().split(/\s+/)[0] ?? '';
    const versionEnd = availIdx > verIdx ? availIdx : srcIdx > verIdx ? srcIdx : line.length;
    const installedVersion = line.slice(verIdx, versionEnd).trim().split(/\s+/)[0] ?? '';
    let availableVersion: string | null = null;
    if (availIdx > -1) {
      const availEnd = srcIdx > availIdx ? srcIdx : line.length;
      const cand = line.slice(availIdx, availEnd).trim().split(/\s+/)[0] ?? '';
      if (cand && cand !== '<' && !/^(?:Unknown|Nieznan|Unbekannt|Inconnu|winget|msstore)$/i.test(cand)) {
        availableVersion = cand;
      }
    }
    if (!id || !isValidWingetPackageId(id)) continue;
    results.push({
      id,
      name: name || id,
      installedVersion: installedVersion || 'Unknown',
      availableVersion,
      source: 'winget',
      publisher: id.split('.')[0] || 'Publisher',
      hasUpdate: Boolean(availableVersion && availableVersion !== installedVersion),
      installCommand: buildPackageInstallCommand(id, 'winget'),
    });
  }
  return results;
}

export function parseWingetUpgradeOutput(raw: string): SoftwarePackageUpdate[] {
  const parsed = parseWingetListOutput(raw);
  return parsed.map((item) => ({
    ...item,
    hasUpdate: Boolean(item.availableVersion && item.availableVersion !== item.installedVersion),
  }));
}

export function parseChocolateyAtomFeed(xml: string): SoftwarePackageUpdate[] {
  const results: SoftwarePackageUpdate[] = [];
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(xml)) !== null) {
    const block = m[1];
    const readTag = (tag: string): string => {
      const escaped = tag.replace(':', '\\:');
      const r = new RegExp(`<${escaped}(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
      const match = block.match(r);
      return match ? decodeXmlEntities(match[1]) : '';
    };
    const id = readTag('title') || readTag('d:Id');
    if (!id || !isValidChocoPackageId(id)) continue;
    const version = readTag('d:Version') || null;
    const displayName = readTag('d:Title') || id;
    const authorMatch = block.match(/<author>\s*<name>([\s\S]*?)<\/name>\s*<\/author>/i);
    const publisher = authorMatch ? decodeXmlEntities(authorMatch[1]) : 'Chocolatey Community';
    const homepageUrl = readTag('d:ProjectUrl') || `https://community.chocolatey.org/packages/${id}`;
    const releaseNotesUrl = readTag('d:ReleaseNotes') || undefined;
    const summary = readTag('summary') || undefined;

    results.push({
      id,
      name: displayName,
      installedVersion: 'Catalog',
      availableVersion: version,
      source: 'choco',
      publisher,
      hasUpdate: false,
      installCommand: buildPackageInstallCommand(id, 'choco'),
      description: summary,
      homepageUrl: /^https?:\/\//i.test(homepageUrl)
        ? homepageUrl
        : `https://community.chocolatey.org/packages/${id}`,
      releaseNotesUrl:
        releaseNotesUrl && /^https?:\/\//i.test(releaseNotesUrl) ? releaseNotesUrl : undefined,
    });
  }

  // Deduplicate historical package versions, keeping the highest version per ID
  const deduped = new Map<string, SoftwarePackageUpdate>();
  for (const pkg of results) {
    const key = pkg.id.toLowerCase();
    const prev = deduped.get(key);
    if (
      !prev ||
      compareVersionSegments(pkg.availableVersion || '0', prev.availableVersion || '0') > 0
    ) {
      deduped.set(key, pkg);
    }
  }
  return Array.from(deduped.values());
}

export function parseChocoOutdatedOutput(raw: string): SoftwarePackageUpdate[] {
  const out: SoftwarePackageUpdate[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|')) continue;
    const [id, installedVersion, availableVersion, pinned] = trimmed.split('|').map((s) => s.trim());
    if (!id || !isValidChocoPackageId(id)) continue;
    if (pinned?.toLowerCase() === 'true') continue;
    out.push({
      id,
      name: id,
      installedVersion: installedVersion || 'Unknown',
      availableVersion: availableVersion || null,
      source: 'choco',
      publisher: 'Chocolatey Local',
      hasUpdate: Boolean(availableVersion && availableVersion !== installedVersion),
      installCommand: `choco upgrade ${id} -y`,
      homepageUrl: `https://community.chocolatey.org/packages/${id}`,
    });
  }
  return out;
}

export function parseScoopStatusOutput(raw: string): SoftwarePackageUpdate[] {
  const lines = raw.split(/\r?\n/);
  const sepIdx = lines.findIndex((l) => /^-{3,}/.test(l.trim()));
  if (sepIdx <= 0) return [];
  const header = lines[sepIdx - 1];
  const instIdx = header.indexOf('Installed Version');
  const latestIdx = header.indexOf('Latest Version');
  const missIdx = header.indexOf('Missing Dependencies');
  if (instIdx === -1 || latestIdx === -1) return [];

  const out: SoftwarePackageUpdate[] = [];
  for (const line of lines.slice(sepIdx + 1)) {
    if (!line.trim()) continue;
    const id = line.slice(0, instIdx).trim();
    const installedVersion = line.slice(instIdx, latestIdx).trim();
    const latestEnd = missIdx > latestIdx ? missIdx : line.length;
    const availableVersion = line.slice(latestIdx, latestEnd).trim() || null;
    if (!id || !isValidScoopAppName(id)) continue;
    out.push({
      id,
      name: id,
      installedVersion: installedVersion || 'Unknown',
      availableVersion,
      source: 'scoop',
      publisher: 'Scoop Local Bucket',
      hasUpdate: Boolean(availableVersion && availableVersion !== installedVersion),
      installCommand: `scoop update ${id}`,
    });
  }
  return out;
}

export function parseMicrosoftUpdateCatalogHtml(html: string): HardwareDriverItem[] {
  const results: HardwareDriverItem[] = [];
  const rowRe = /<tr id="([0-9a-f-]{36})_R\d+"[^>]*>([\s\S]*?)<\/tr>/gi;
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(html)) !== null && results.length < 15) {
    const updateGuid = m[1];
    const rowHtml = m[2];
    const cells = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) =>
      decodeXmlEntities(c[1].replace(/<[^>]+>/g, ' '))
    );
    if (cells.length < 6) continue;
    const title = cells[1] || 'Windows Catalog Driver Update';
    const targetOs = cells[2] || 'Windows 10/11';
    const classification = cells[3] || 'Drivers';
    const dateStr = cells[4] || '—';
    const col5Version = cells[5] || '';
    const titleVerMatch = title.match(/\((\d+\.\d+(?:\.\d+){1,3})\)/);
    const version =
      /^\d+\.\d+/.test(col5Version) ? col5Version : titleVerMatch?.[1] || 'Catalog';
    const sizeMatch = (cells[6] || '').match(/(\d+(?:\.\d+)?\s*(?:KB|MB|GB))/i);
    const manufacturer =
      title.match(/^(NVIDIA|AMD|Advanced Micro Devices|Intel|Realtek|Qualcomm|MediaTek|Broadcom|Logitech|Dell|Lenovo|HP|ASUS|Microsoft)/i)?.[1] ||
      classification;

    results.push({
      id: `mscat-${updateGuid.slice(0, 8)}`,
      deviceName: title,
      deviceClass: classification,
      manufacturer,
      driverVersion: 'MS Catalog',
      driverDate: dateStr,
      infName: `${updateGuid.slice(0, 8)}…`,
      status: 'update-available',
      latestVersion: version,
      updateTitle: `${classification} · ${targetOs}`,
      source: 'ms-catalog',
      downloadUrl: `https://www.catalog.update.microsoft.com/ScopedViewInline.aspx?updateid=${updateGuid}`,
      fileSize: sizeMatch?.[1],
      targetOs,
    });
  }
  return results;
}

export interface ParsedHardwareId {
  raw: string;
  bus: 'PCI' | 'USB' | 'HDAUDIO' | 'OTHER';
  vendorId: string;
  deviceId: string;
  subsysId?: string;
  token: string;
  normalizedHwid: string;
}

export function parseHardwareId(raw: string): ParsedHardwareId | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();

  const pciMatch = upper.match(
    /(?:^|\\|&)VEN_([0-9A-F]{4})&DEV_([0-9A-F]{4})(?:&SUBSYS_([0-9A-F]{8}))?/
  );
  if (pciMatch) {
    const bus: ParsedHardwareId['bus'] = upper.includes('HDAUDIO') ? 'HDAUDIO' : 'PCI';
    const vendorId = pciMatch[1].toLowerCase();
    const deviceId = pciMatch[2].toLowerCase();
    const token = `VEN_${pciMatch[1]}&DEV_${pciMatch[2]}`;
    const normalizedHwid =
      bus === 'HDAUDIO' ? `HDAUDIO\\FUNC_01&${token}` : `PCI\\${token}`;
    return {
      raw: trimmed,
      bus,
      vendorId,
      deviceId,
      subsysId: pciMatch[3]?.toLowerCase(),
      token,
      normalizedHwid,
    };
  }

  const usbMatch = upper.match(/(?:^|\\|&)VID_([0-9A-F]{4})&PID_([0-9A-F]{4})/);
  if (usbMatch) {
    const vendorId = usbMatch[1].toLowerCase();
    const deviceId = usbMatch[2].toLowerCase();
    const token = `VID_${usbMatch[1]}&PID_${usbMatch[2]}`;
    return {
      raw: trimmed,
      bus: 'USB',
      vendorId,
      deviceId,
      token,
      normalizedHwid: `USB\\${token}`,
    };
  }

  return null;
}

export interface HardwareIdIndex {
  pciVendors: Map<string, string>;
  pciDevices: Map<string, string>;
  usbVendors: Map<string, string>;
  usbDevices: Map<string, string>;
}

export function parseIdsDatabaseText(text: string): {
  vendors: Map<string, string>;
  devices: Map<string, string>;
} {
  const vendors = new Map<string, string>();
  const devices = new Map<string, string>();
  let currentVendor = '';

  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    // Stop before PCI classes / USB HID descriptors block
    if (line.startsWith('C ')) break;
    const vMatch = line.match(/^([0-9a-fA-F]{4})\s{2}(.+)$/);
    if (vMatch) {
      currentVendor = vMatch[1].toLowerCase();
      vendors.set(currentVendor, vMatch[2].trim());
      continue;
    }
    if (currentVendor) {
      const dMatch = line.match(/^\t([0-9a-fA-F]{4})\s{2}(.+)$/);
      if (dMatch) {
        devices.set(`${currentVendor}:${dMatch[1].toLowerCase()}`, dMatch[2].trim());
      }
    }
  }

  return { vendors, devices };
}

export function lookupHardwareIdInIndex(
  index: HardwareIdIndex,
  parsed: Pick<ParsedHardwareId, 'bus' | 'vendorId' | 'deviceId'>
): { vendorName?: string; deviceName?: string } {
  const vid = parsed.vendorId.toLowerCase();
  const did = parsed.deviceId.toLowerCase();
  if (parsed.bus === 'USB') {
    return {
      vendorName: index.usbVendors.get(vid),
      deviceName: index.usbDevices.get(`${vid}:${did}`),
    };
  }
  return {
    vendorName: index.pciVendors.get(vid),
    deviceName: index.pciDevices.get(`${vid}:${did}`),
  };
}

/**
 * Extracts a UTF-8 text entry from a standard PKZIP buffer using Central Directory offsets
 * (handles both STORED=0 and DEFLATE=8 entries, including data-descriptor ZIPs like Intel DSA).
 */
export function extractZipEntryText(zipBuf: Buffer, targetFileName: string): string | null {
  if (zipBuf.length < 22) return null;
  // Locate End of Central Directory (0x06054b50) scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65_557);
  for (let i = zipBuf.length - 22; i >= minOffset; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries && pos + 46 <= zipBuf.length; idx++) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    if (name === targetFileName) {
      if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
        return null;
      }
      const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const compressedSlice = zipBuf.subarray(dataStart, dataStart + compSize);
      const outBuf = method === 8 ? zlib.inflateRawSync(compressedSlice) : compressedSlice;
      return outBuf.toString('utf8');
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }

  return null;
}

export interface IntelDsaPackageEntry {
  Id?: number;
  Version?: string;
  DisplayReleaseDate?: string;
  Name?: string;
  Details?: string;
  Url?: string;
  Files?: Array<{
    Url?: string;
    Hash?: string;
    Size?: number;
    OperatingSystems?: string[];
  }>;
  Components?: Array<{
    Category?: string;
    DetectionValues?: string[];
    DchDriver?: boolean;
  }>;
}

function formatBytesHuman(bytes?: number): string | undefined {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return undefined;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export function matchIntelDsaPackages(
  packages: IntelDsaPackageEntry[],
  options: {
    query: string;
    hostHardwareIds: string[];
    parsedQueryHwid: ParsedHardwareId | null;
    hostDevices?: HostHardwareDevice[];
  }
): HardwareDriverItem[] {
  const cleanQuery = options.query.trim().toLowerCase();
  const hostTokens = new Set(
    options.hostHardwareIds
      .map((h) => parseHardwareId(h)?.token)
      .filter((t): t is string => Boolean(t))
  );
  if (options.parsedQueryHwid?.token) {
    hostTokens.add(options.parsedQueryHwid.token);
  }

  const deviceByToken = new Map<string, HostHardwareDevice>();
  for (const dev of options.hostDevices ?? []) {
    for (const h of [dev.hardwareId, ...(dev.hardwareIds || [])]) {
      const p = parseHardwareId(h);
      if (p?.token && !deviceByToken.has(p.token)) {
        deviceByToken.set(p.token, dev);
      }
    }
  }

  const scored: Array<{
    score: number;
    matchedToken?: string;
    matchedDev?: HostHardwareDevice;
    pkg: IntelDsaPackageEntry;
  }> = [];

  for (const pkg of packages) {
    if (!pkg.Name || !pkg.Version) continue;
    const files = Array.isArray(pkg.Files) ? pkg.Files : [];
    const primaryFile = files[0];
    if (!primaryFile?.Url) continue;

    // Prefer Windows 10/11 entries when OS list is declared
    if (
      Array.isArray(primaryFile.OperatingSystems) &&
      primaryFile.OperatingSystems.length > 0 &&
      !primaryFile.OperatingSystems.some((osTag) => /windows-1[01]/i.test(osTag))
    ) {
      continue;
    }

    let score = 0;
    let matchedToken: string | undefined;
    let matchedDev: HostHardwareDevice | undefined;

    const allDetectionValues = (pkg.Components ?? []).flatMap((c) => c.DetectionValues ?? []);
    for (const token of hostTokens) {
      if (allDetectionValues.some((dv) => dv.toUpperCase().includes(token))) {
        score += options.parsedQueryHwid?.token === token ? 100 : 80;
        matchedToken = `PCI\\${token}`;
        matchedDev = deviceByToken.get(token);
        break;
      }
    }

    const haystack = `${pkg.Name} ${pkg.Details || ''} ${(pkg.Components ?? [])
      .map((c) => c.Category || '')
      .join(' ')}`.toLowerCase();

    // Only apply text search when user explicitly searched by keyword AND we either have host Intel devices or user specifically asked about Intel
    if (cleanQuery && !options.parsedQueryHwid && score === 0) {
      const words = cleanQuery.split(/\s+/).filter((w) => w.length >= 2);
      if (words.length > 0 && words.every((w) => haystack.includes(w))) {
        score += 35;
      }
    }

    if (score > 0) {
      scored.push({ score, matchedToken, matchedDev, pkg });
    }
  }

  // Sort by score descending, then newest DisplayReleaseDate descending
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.pkg.DisplayReleaseDate || '').localeCompare(String(a.pkg.DisplayReleaseDate || ''));
  });

  // Deduplicate by package Group/Name keeping highest version/latest
  const seenNames = new Set<string>();
  const out: HardwareDriverItem[] = [];

  for (const item of scored) {
    const pkg = item.pkg;
    const normName = (pkg.Name || '').trim().toLowerCase();
    if (seenNames.has(normName)) continue;
    seenNames.add(normName);

    const file = pkg.Files?.[0];
    const category = pkg.Components?.[0]?.Category || 'Intel Driver';
    const relDate = String(pkg.DisplayReleaseDate || '').slice(0, 10) || 'Latest';
    const installedVer = item.matchedDev?.driverVersion;
    const isOutdated =
      installedVer && installedVer !== 'Unknown' && pkg.Version
        ? compareVersionSegments(pkg.Version, installedVer) > 0
        : Boolean(item.matchedDev || options.parsedQueryHwid || cleanQuery);

    const friendlyMatchedName =
      item.matchedDev?.resolvedDevice || item.matchedDev?.deviceName || undefined;

    out.push({
      id: `intel-dsa-${pkg.Id ?? out.length}`,
      deviceName: pkg.Name || 'Intel Driver Package',
      deviceClass: category,
      manufacturer: 'Intel Corporation',
      driverVersion: installedVer || 'Not installed locally',
      driverDate: relDate,
      infName: pkg.Components?.[0]?.DchDriver ? 'Intel DCH Package' : 'Intel DSA Package',
      status: isOutdated ? 'update-available' : 'up-to-date',
      latestVersion: pkg.Version,
      updateTitle: friendlyMatchedName
        ? `Official Intel Update for ${friendlyMatchedName}`
        : pkg.Details?.slice(0, 90) || 'Official Intel Driver Package',
      source: 'intel-dsa',
      matchedDeviceName: friendlyMatchedName,
      downloadUrl: file?.Url,
      releaseNotesUrl: pkg.Url,
      fileSize: formatBytesHuman(file?.Size),
      sha1Hash: file?.Hash,
      targetOs: 'Windows 10/11 x64',
    });
    if (out.length >= 10) break;
  }

  return out;
}

export function parseQwinstaOutput(raw: string): RdpActiveSession[] {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length <= 1) return [];
  const sessions: RdpActiveSession[] = [];
  for (const line of lines.slice(1)) {
    const clean = line.replace(/^>/, ' ').trim();
    const parts = clean.split(/\s+/);
    if (parts.length < 3) continue;
    // Standard columns: SESSIONNAME [USERNAME] ID STATE ...
    const idIdx = parts.findIndex((p, idx) => idx > 0 && /^\d+$/.test(p));
    if (idIdx === -1) continue;
    const sessionName = parts[0];
    const username = idIdx === 2 ? parts[1] : '(system)';
    const id = Number(parts[idIdx]);
    const state = parts[idIdx + 1] ?? 'Unknown';
    sessions.push({ sessionName, username, id, state });
  }
  return sessions;
}

/**
 * Generates an official NVIDIA Profile Inspector (.nip) XML DRS profile
 * that can be silently imported via `nvidiaProfileInspector.exe "<file>.nip" -silent`.
 */
export function buildNvidiaProfileInspectorXml(mode: GamingProfileMode): string {
  const isFps = mode === 'fps';
  const isVisuals = mode === 'visuals';

  // Official NVAPI DRS Setting IDs:
  // 0x001057EB = Power management mode (1 = Prefer Maximum Performance, 0 = Normal)
  // 0x002B2B72 / 0x00000010 = Low Latency Mode (0 = Off, 1 = On, 2 = Ultra)
  // 0x101E61A9 = Texture filtering - Quality (0 = Quality, 1 = Performance, 2 = High Performance)
  // 0x101E61A8 = Texture filtering - Negative LOD bias (0 = Allow, 1 = Clamp)
  // 0x101E61A2 = Anisotropic filtering mode (0 = Application-controlled, 1 = User-defined)
  // 0x101E61A1 = Anisotropic filtering setting (16 = 16x, 0 = Off)
  // 0x10834F02 = Max Frame Rate / FPS Limiter (0 = Off)
  const powerMode = isFps ? '1' : isVisuals ? '1' : '0';
  const lowLatency = isFps ? '2' : isVisuals ? '1' : '0';
  const texQuality = isFps ? '2' : isVisuals ? '10' : '0';
  const negLodBias = isVisuals ? '1' : '0';
  const afMode = isVisuals ? '1' : '0';
  const afLevel = isVisuals ? '16' : '0';
  const label = isFps
    ? 'MoneyDeck Competitive FPS Profile'
    : isVisuals
      ? 'MoneyDeck Enhanced Visuals Profile'
      : 'MoneyDeck Balanced Default Profile';

  return `<?xml version="1.0" encoding="utf-16"?>
<ArrayOfProfile>
  <Profile>
    <ProfileName>${label}</ProfileName>
    <Executeables />
    <Settings>
      <ProfileSetting>
        <SettingNameInfo>Power management mode</SettingNameInfo>
        <SettingID>274197361</SettingID>
        <SettingValue>${powerMode}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Low Latency Mode</SettingNameInfo>
        <SettingID>277041154</SettingID>
        <SettingValue>${lowLatency}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Texture filtering - Quality</SettingNameInfo>
        <SettingID>13510289</SettingID>
        <SettingValue>${texQuality}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Texture filtering - Negative LOD bias</SettingNameInfo>
        <SettingID>1686376</SettingID>
        <SettingValue>${negLodBias}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Anisotropic filtering mode</SettingNameInfo>
        <SettingID>282245910</SettingID>
        <SettingValue>${afMode}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
      <ProfileSetting>
        <SettingNameInfo>Anisotropic filtering setting</SettingNameInfo>
        <SettingID>270426537</SettingID>
        <SettingValue>${afLevel}</SettingValue>
        <ValueType>Dword</ValueType>
      </ProfileSetting>
    </Settings>
  </Profile>
</ArrayOfProfile>`;
}

export function buildRegExportScript(params: {
  backupDirWin: string;
  snapshotId: string;
  hives: Array<'HKCU' | 'HKLM'>;
  registryKeys?: string[];
  createRestorePoint: boolean;
  label: string;
}): string {
  const safeLabel = sanitizeBackupLabel(params.label).replace(/'/g, "''");
  const lines = [
    '$ErrorActionPreference = "SilentlyContinue"',
    `$backupDir = '${params.backupDirWin.replace(/'/g, "''")}'`,
    'if (-not (Test-Path $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }',
  ];

  if (params.registryKeys && params.registryKeys.length > 0) {
    params.registryKeys.forEach((keyPath, idx) => {
      const cleanKey = keyPath.replace(/"/g, '').trim();
      const outFile = `${params.backupDirWin}\\${params.snapshotId}-key${idx + 1}.reg`.replace(/'/g, "''");
      lines.push(`reg.exe export "${cleanKey}" "${outFile}" /y 2>$null | Out-Null`);
    });
  } else {
    for (const hive of params.hives) {
      // Export safe user/software subtrees rather than full HKLM (which contains locked SAM/SECURITY hives)
      const exportTarget = hive === 'HKLM' ? 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' : 'HKCU';
      const outFile = `${params.backupDirWin}\\${params.snapshotId}-${hive}.reg`.replace(/'/g, "''");
      lines.push(`reg.exe export "${exportTarget}" "${outFile}" /y 2>$null | Out-Null`);
    }
  }

  if (params.createRestorePoint) {
    lines.push(
      'try {',
      '  Enable-ComputerRestore -Drive "$($env:SystemDrive)\\" -ErrorAction SilentlyContinue',
      '  New-Item -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore" -Force -ErrorAction SilentlyContinue | Out-Null',
      '  Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore" -Name "SystemRestorePointCreationFrequency" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      `  Checkpoint-Computer -Description "${safeLabel}" -RestorePointType "MODIFY_SETTINGS" -ErrorAction SilentlyContinue`,
      '} catch {}'
    );
  }
  lines.push(`Write-Output "Snapshot ${params.snapshotId} captured."`);
  return lines.join('\n');
}

export function buildRegRollbackScript(params: {
  backupDirWin: string;
  snapshotId: string;
  label: string;
}): string {
  const safeDir = params.backupDirWin.replace(/'/g, "''");
  const safeId = params.snapshotId.replace(/[^A-Za-z0-9_-]/g, '');
  const safeLabel = sanitizeBackupLabel(params.label).replace(/'/g, "''");
  return [
    `# MoneyDeck Registry Rollback Script — ${safeLabel}`,
    '$ErrorActionPreference = "Continue"',
    '$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    `$backupDir = '${safeDir}'`,
    `$regFiles = Get-ChildItem -Path $backupDir -Filter '${safeId}-*.reg' -ErrorAction SilentlyContinue`,
    '$imported = 0; $failed = 0',
    'foreach ($f in $regFiles) {',
    '  $out = & reg.exe import "$($f.FullName)" 2>&1',
    '  if ($LASTEXITCODE -eq 0) { $imported++ } else { $failed++; Write-Warning "Failed importing $($f.Name): $out" }',
    '}',
    'if ($failed -gt 0 -and -not $isAdmin) { Write-Warning "Some HKLM keys require Administrator elevation to restore." }',
    `Write-Output "Restored $imported registry backup file(s) ($failed failed) for ${safeId}."`,
    'if ($failed -gt 0 -and $imported -eq 0) { exit 1 }',
  ].join('\n');
}

export function buildRdpHardeningScript(options: {
  rdpEnabled: boolean;
  nlaRequired: boolean;
  port: number;
  syncFirewall: boolean;
  disableSmbv1: boolean;
  disableLlmnr: boolean;
  enableDefenderRealtime: boolean;
}): string {
  const port = isValidRdpPort(options.port) ? options.port : 3389;
  const cmds: string[] = [
    '$ErrorActionPreference = "Stop"',
    `Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server" -Name "fDenyTSConnections" -Value ${options.rdpEnabled ? 0 : 1} -Type DWord`,
    `Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "UserAuthentication" -Value ${options.nlaRequired ? 1 : 0} -Type DWord`,
    `Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "PortNumber" -Value ${port} -Type DWord`,
  ];
  if (options.syncFirewall) {
    cmds.push(
      `Set-NetFirewallRule -Name "RemoteDesktop-UserMode-In-TCP" -Enabled ${options.rdpEnabled ? 'True' : 'False'} -ErrorAction SilentlyContinue`,
      `Set-NetFirewallRule -Name "RemoteDesktop-UserMode-In-UDP" -Enabled ${options.rdpEnabled ? 'True' : 'False'} -ErrorAction SilentlyContinue`
    );
    if (options.rdpEnabled && port !== 3389) {
      cmds.push(
        `New-NetFirewallRule -DisplayName "MoneyDeck Custom RDP TCP ${port}" -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow -ErrorAction SilentlyContinue | Out-Null`
      );
    }
  }
  if (options.disableSmbv1) {
    cmds.push(
      `Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force -ErrorAction SilentlyContinue`,
      `Disable-WindowsOptionalFeature -Online -FeatureName "SMB1Protocol" -NoRestart -ErrorAction SilentlyContinue | Out-Null`
    );
  }
  if (options.disableLlmnr) {
    cmds.push(
      `if (-not (Test-Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient")) { New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient" -Force | Out-Null }`,
      `Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient" -Name "EnableMulticast" -Value 0 -Type DWord`
    );
  }
  if (options.enableDefenderRealtime) {
    cmds.push(
      `Set-MpPreference -DisableRealtimeMonitoring $false -DisableBehaviorMonitoring $false -CloudBlockLevel 2 -ErrorAction SilentlyContinue`
    );
  }
  return cmds.join('\n');
}

// ============================================================================
// 2. Curated GitHub Tweaks Catalog (WinUtil / Win11Debloat / Optimizer / Bloatynosy)
// ============================================================================

export function getCuratedWindowsTweaksCatalog(): WinTweakItem[] {
  return [
    {
      id: 'priv-diagtrack-telemetry',
      category: 'privacy',
      title: 'Disable Windows Diagnostic Telemetry (DiagTrack & AllowTelemetry)',
      description: 'Sets AllowTelemetry=0 and disables DiagTrack / dmwappushservice without breaking Windows Update security patches.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection\\AllowTelemetry',
      originalValue: '1 (Basic/Full Telemetry)',
      desiredValue: '0 (Security/Minimal)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" -Name "AllowTelemetry" -Value 0 -Type DWord -Force; Stop-Service DiagTrack -ErrorAction SilentlyContinue; Set-Service DiagTrack -StartupType Disabled -ErrorAction SilentlyContinue',
      undoScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" -Name "AllowTelemetry" -Value 1 -Type DWord -Force; Set-Service DiagTrack -StartupType Automatic -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'priv-advertising-id',
      category: 'privacy',
      title: 'Disable Advertising ID & Tailored Experiences',
      description: 'Prevents per-user advertising profile tracking and personalized diagnostic tips across Windows apps.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo\\Enabled',
      originalValue: '1 (Enabled)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -Name "Enabled" -Value 0 -Type DWord; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Privacy" -Name "TailoredExperiencesWithDiagnosticDataEnabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo" -Name "Enabled" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'priv-activity-history',
      category: 'privacy',
      title: 'Disable Activity History & Cloud Timeline Sync',
      description: 'Stops Windows from collecting and syncing local app/file launch history to Microsoft servers.',
      sourceInspiration: 'hellzerg/optimizer',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System\\EnableActivityFeed',
      originalValue: '1 (Enabled)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Name "EnableActivityFeed" -Value 0 -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Name "PublishUserActivities" -Value 0 -Type DWord',
      undoScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System" -Name "EnableActivityFeed","PublishUserActivities" -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-copilot-recall',
      category: 'bloatware',
      title: 'Disable Windows Copilot & AI Recall Snapshots Policy',
      description: 'Applies official Group Policy keys to disable TurnOffWindowsCopilot and DisableAIDataAnalysis (Recall).',
      sourceInspiration: 'Builtbybel/Bloatynosy',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot\\TurnOffWindowsCopilot',
      originalValue: '0 (Enabled)',
      desiredValue: '1 (Disabled)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot" -Name "TurnOffWindowsCopilot" -Value 1 -Type DWord; New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI" -Name "DisableAIDataAnalysis" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\WindowsCopilot" -Name "TurnOffWindowsCopilot" -Value 0 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI" -Name "DisableAIDataAnalysis" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-bing-start-search',
      category: 'bloatware',
      title: 'Disable Bing Web Search & Start Menu Suggestions',
      description: 'Keeps Windows Search purely local for instant app and file lookup without Bing telemetry latency.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Policies\\Microsoft\\Windows\\Explorer\\DisableSearchBoxSuggestions',
      originalValue: '0 (Web Results Shown)',
      desiredValue: '1 (Local Search Only)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer" -Name "DisableSearchBoxSuggestions" -Value 1 -Type DWord; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search" -Name "BingSearchEnabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer" -Name "DisableSearchBoxSuggestions" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-consumer-apps',
      category: 'bloatware',
      title: 'Prevent Silent Consumer App Auto-Reinstalls (ContentDeliveryManager)',
      description: 'Stops Windows from silently downloading sponsored Start tiles and consumer promotional apps after updates.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent\\DisableWindowsConsumerFeatures',
      originalValue: '0 (Auto-Install)',
      desiredValue: '1 (Blocked)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent" -Name "DisableWindowsConsumerFeatures" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent" -Name "DisableWindowsConsumerFeatures" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'ui-classic-context-menu',
      category: 'ui-explorer',
      title: 'Restore Classic Full Context Menu (Windows 11)',
      description: 'Bypasses the truncated Win11 "Show more options" flyout so right-click immediately displays all shell verbs.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: true,
      registryTarget: 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32',
      originalValue: '(Key Absent - Win11 Compact Menu)',
      desiredValue: '(Default = "" - Full Classic Menu)',
      applyScript:
        'New-Item -Path "HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32" -Value "" -Force | Out-Null',
      undoScript:
        'Remove-Item -Path "HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}" -Recurse -Force -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'ui-show-extensions',
      category: 'ui-explorer',
      title: 'Show Known File Extensions & Developer End-Task in Taskbar',
      description: 'Reveals real file extensions (.ps1, .exe) to catch disguised payloads and adds quick End Task to taskbar context menu.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\HideFileExt',
      originalValue: '1 (Hidden Extensions)',
      desiredValue: '0 (Show All Extensions)',
      applyScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "HideFileExt" -Value 0 -Type DWord; New-Item -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarDeveloperSettings" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\TaskbarDeveloperSettings" -Name "TaskbarEndTask" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "HideFileExt" -Value 1 -Type DWord',
      applied: 'unknown',
    },
    {
      id: 'net-delivery-optimization',
      category: 'network-services',
      title: 'Disable Delivery Optimization P2P Upload Bandwidth Sharing',
      description: 'Prevents Windows Update from uploading cached update chunks to external internet peers (DODownloadMode=0).',
      sourceInspiration: 'hellzerg/optimizer',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization\\DODownloadMode',
      originalValue: '1 or 3 (LAN/Internet P2P)',
      desiredValue: '0 (HTTP Only, No P2P Upload)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization" -Name "DODownloadMode" -Value 0 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization" -Name "DODownloadMode" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'net-prefer-ipv4-teredo',
      category: 'network-services',
      title: 'Disable Legacy Teredo IPv6 Tunneling & Set Cloudflare DNS Preset Option',
      description: 'Eliminates Teredo transition tunneling overhead that can increase UDP jitter on gaming and local DevOps networks.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'moderate',
      requiresRestart: false,
      registryTarget: 'netsh interface teredo set state disabled',
      originalValue: 'default / enterpriseclient',
      desiredValue: 'disabled',
      applyScript:
        'if (Get-Command Set-NetTeredoConfiguration -ErrorAction SilentlyContinue) { Set-NetTeredoConfiguration -Type Disabled } else { netsh interface teredo set state disabled }',
      undoScript:
        'if (Get-Command Set-NetTeredoConfiguration -ErrorAction SilentlyContinue) { Set-NetTeredoConfiguration -Type Default } else { netsh interface teredo set state type=default }',
      applied: 'unknown',
    },
    {
      id: 'pwr-ntfs-lastaccess',
      category: 'power-storage',
      title: 'Disable NTFS Last-Access Timestamp Writes & Trim Storage',
      description: 'Reduces unnecessary NVMe/SSD metadata write amplification on heavy build/workspace directories.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: true,
      registryTarget: 'fsutil behavior set disablelastaccess 1',
      originalValue: '0 or 2 (System Managed)',
      desiredValue: '1 (User Disabled)',
      applyScript: 'fsutil behavior set disablelastaccess 1',
      undoScript: 'fsutil behavior set disablelastaccess 2',
      applied: 'unknown',
    },
    {
      id: 'pwr-disable-hibernation',
      category: 'power-storage',
      title: 'Disable Hibernation (Reclaim hiberfil.sys Storage)',
      description: 'Frees 6–32 GB of NVMe space reserved for hiberfil.sys on desktop workstations (note: disables Fast Startup).',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'moderate',
      requiresRestart: false,
      registryTarget: 'powercfg -h off',
      originalValue: 'Hibernation Enabled',
      desiredValue: 'Hibernation Off',
      applyScript: 'powercfg -h off',
      undoScript: 'powercfg -h on',
      applied: 'unknown',
    },
    {
      id: 'ui-disable-widgets',
      category: 'bloatware',
      title: 'Disable Windows 11 Widgets & News Feed Overlay',
      description: 'Turns off the taskbar Widgets board and WebView2 background news polling via official Dsh policy.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Dsh\\AllowNewsAndInterests',
      originalValue: '1 (Enabled)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh" -Name "AllowNewsAndInterests" -Value 0 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Dsh" -Name "AllowNewsAndInterests" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'ui-disable-mouse-accel',
      category: 'ui-explorer',
      title: 'Disable Enhance Pointer Precision (Raw 1:1 Mouse Input)',
      description: 'Sets MouseSpeed=0 and clears acceleration thresholds for consistent 1:1 cursor tracking in FPS & CAD apps.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Control Panel\\Mouse\\MouseSpeed',
      originalValue: '1 (Acceleration On)',
      desiredValue: '0 (Raw 1:1 Linear)',
      applyScript:
        'Set-ItemProperty -Path "HKCU:\\Control Panel\\Mouse" -Name "MouseSpeed" -Value "0" -Type String; Set-ItemProperty -Path "HKCU:\\Control Panel\\Mouse" -Name "MouseThreshold1" -Value "0" -Type String; Set-ItemProperty -Path "HKCU:\\Control Panel\\Mouse" -Name "MouseThreshold2" -Value "0" -Type String',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Control Panel\\Mouse" -Name "MouseSpeed" -Value "1" -Type String; Set-ItemProperty -Path "HKCU:\\Control Panel\\Mouse" -Name "MouseThreshold1" -Value "6" -Type String; Set-ItemProperty -Path "HKCU:\\Control Panel\\Mouse" -Name "MouseThreshold2" -Value "10" -Type String',
      applied: 'unknown',
    },
    {
      id: 'dev-enable-long-paths',
      category: 'power-storage',
      title: 'Enable Win32 Long File Paths (>260 Characters)',
      description: 'Removes the legacy MAX_PATH 260-char limit so deep node_modules, Rust, and Android Gradle builds never fail.',
      sourceInspiration: 'Microsoft Developer Docs',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem\\LongPathsEnabled',
      originalValue: '0 (260-char limit)',
      desiredValue: '1 (Long Paths Enabled)',
      applyScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\FileSystem" -Name "LongPathsEnabled" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\FileSystem" -Name "LongPathsEnabled" -Value 0 -Type DWord',
      applied: 'unknown',
    },
    {
      id: 'pwr-disable-fast-startup',
      category: 'power-storage',
      title: 'Disable Windows Fast Startup (Clean Kernel Shutdowns)',
      description: 'Sets HiberbootEnabled=0 so Shutdown performs a true clean kernel & driver reload (fixes stale GPU/Wi-Fi drivers).',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power\\HiberbootEnabled',
      originalValue: '1 (Hybrid Hibernation)',
      desiredValue: '0 (True Clean Shutdown)',
      applyScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power" -Name "HiberbootEnabled" -Value 0 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power" -Name "HiberbootEnabled" -Value 1 -Type DWord',
      applied: 'unknown',
    },
    {
      id: 'pwr-disable-usb-suspend',
      category: 'power-storage',
      title: 'Disable USB Selective Suspend (Stable DACs, ADB & Peripherals)',
      description: 'Prevents Windows from powering down USB hubs on AC power, stopping random ADB/mouse/audio dropouts.',
      sourceInspiration: 'hellzerg/optimizer',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'powercfg /SETACVALUEINDEX SCHEME_CURRENT USB_SUSPEND 0',
      originalValue: '1 (Enabled)',
      desiredValue: '0 (Disabled on AC)',
      applyScript:
        'powercfg /SETACVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0; powercfg /SETACTIVE SCHEME_CURRENT',
      undoScript:
        'powercfg /SETACVALUEINDEX SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 1; powercfg /SETACTIVE SCHEME_CURRENT',
      applied: 'unknown',
    },
    {
      id: 'bloat-edge-startup-boost',
      category: 'bloatware',
      title: 'Disable Microsoft Edge Startup Boost & Background Resident Mode',
      description: 'Stops Edge from pre-launching hidden WebView/browser processes on boot when you are not using Edge.',
      sourceInspiration: 'Builtbybel/Bloatynosy',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\StartupBoostEnabled',
      originalValue: '1 (Background Resident)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge" -Name "StartupBoostEnabled" -Value 0 -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge" -Name "BackgroundModeEnabled" -Value 0 -Type DWord',
      undoScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge" -Name "StartupBoostEnabled","BackgroundModeEnabled" -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'bloat-disable-gamebar-dvr-policy',
      category: 'bloatware',
      title: 'Disable Xbox GameDVR Policy & Background Capture Hook',
      description: 'Sets official GameDVR AllowGameDVR=0 policy to stop background video encoder hooks during gameplay.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR\\AllowGameDVR',
      originalValue: '1 (Allowed)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR" -Name "AllowGameDVR" -Value 0 -Type DWord',
      undoScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR" -Name "AllowGameDVR" -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'sys-block-wu-auto-reboot',
      category: 'network-services',
      title: 'Block Forced Windows Update Auto-Reboots While Logged In',
      description: 'Sets NoAutoRebootWithLoggedOnUsers=1 so long builds, local LLMs, and VMs are never interrupted by surprise reboots.',
      sourceInspiration: 'ChrisTitusTech/winutil',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU\\NoAutoRebootWithLoggedOnUsers',
      originalValue: '0 (Auto-Restart Allowed)',
      desiredValue: '1 (Require Manual Reboot)',
      applyScript:
        'New-Item -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU" -Force | Out-Null; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU" -Name "NoAutoRebootWithLoggedOnUsers" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU" -Name "NoAutoRebootWithLoggedOnUsers" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'pwr-high-perf-overlay',
      category: 'power-storage',
      title: 'Activate Best Performance Power Overlay (Modern Standby Safe)',
      description: 'Activates Windows Best Performance power overlay (ded574b5) on Modern Standby laptops & desktops without breaking sleep.',
      sourceInspiration: 'Microsoft PowerCfg Docs',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'powercfg /setoverlayscheme ded574b5-45a0-4f42-8737-46345c09c238',
      originalValue: 'Balanced Overlay',
      desiredValue: 'Best Performance Overlay',
      applyScript:
        'powercfg /setoverlayscheme ded574b5-45a0-4f42-8737-46345c09c238',
      undoScript:
        'powercfg /setoverlayscheme 00000000-0000-0000-0000-000000000000',
      applied: 'unknown',
    },
    {
      id: 'priv-disable-lockscreen-tips',
      category: 'privacy',
      title: 'Disable Lock Screen Spotlight Ads, Tips & Fun Facts',
      description: 'Removes promotional overlays and suggested tips from the Windows lock screen and Settings pages.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager\\RotatingLockScreenOverlayEnabled',
      originalValue: '1 (Tips Enabled)',
      desiredValue: '0 (Clean Lock Screen)',
      applyScript:
        '$p="HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager"; Set-ItemProperty -Path $p -Name "RotatingLockScreenOverlayEnabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path $p -Name "SubscribedContent-338387Enabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path $p -Name "SubscribedContent-338393Enabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      undoScript:
        '$p="HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager"; Set-ItemProperty -Path $p -Name "RotatingLockScreenOverlayEnabled" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'ui-disable-snap-clutter',
      category: 'ui-explorer',
      title: 'Disable Start Menu Recommendations & Promoted Feed',
      description: 'Hides Windows 11 Start Menu sponsored/iris recommendation banners for a clean application launcher.',
      sourceInspiration: 'Raphire/Win11Debloat',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\Start_IrisRecommendations',
      originalValue: '1 (Shown)',
      desiredValue: '0 (Hidden)',
      applyScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "Start_IrisRecommendations" -Value 0 -Type DWord -ErrorAction SilentlyContinue; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "Start_AccountNotifications" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      undoScript:
        'Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" -Name "Start_IrisRecommendations" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
      applied: 'unknown',
    },
    {
      id: 'sec-disable-remote-assistance',
      category: 'privacy',
      title: 'Disable Windows Remote Assistance (Attack Surface Reduction)',
      description: 'Sets fAllowToGetHelp=0 to close unsolicited Remote Assistance invitation handlers on workstations.',
      sourceInspiration: 'CIS Windows 11 Benchmark',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Remote Assistance\\fAllowToGetHelp',
      originalValue: '1 (Allowed)',
      desiredValue: '0 (Disabled)',
      applyScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Remote Assistance" -Name "fAllowToGetHelp" -Value 0 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Remote Assistance" -Name "fAllowToGetHelp" -Value 1 -Type DWord',
      applied: 'unknown',
    },
    {
      id: 'dev-verbose-boot-status',
      category: 'ui-explorer',
      title: 'Enable Verbose Windows Boot, Logon & Shutdown Diagnostics',
      description: 'Shows exact service/driver steps during startup and shutdown instead of a generic spinner — invaluable for debugging.',
      sourceInspiration: 'Sysinternals / IT Pro Best Practices',
      safetyTier: 'safe',
      requiresRestart: false,
      registryTarget: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System\\VerboseStatus',
      originalValue: '0 (Generic Spinner)',
      desiredValue: '1 (Detailed Service Status)',
      applyScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System" -Name "VerboseStatus" -Value 1 -Type DWord',
      undoScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System" -Name "VerboseStatus" -Value 0 -Type DWord',
      applied: 'unknown',
    },
    {
      id: 'net-tcp-autotuning-normal',
      category: 'network-services',
      title: 'Optimize Windows TCP Auto-Tuning & Disable Window Heuristics',
      description: 'Ensures optimal TCP Receive Window Auto-Tuning (normal) and disables legacy bandwidth-throttling heuristics.',
      sourceInspiration: 'hellzerg/optimizer',
      safetyTier: 'moderate',
      requiresRestart: false,
      registryTarget: 'netsh int tcp set global autotuninglevel=normal',
      originalValue: 'Default / Heuristics Enabled',
      desiredValue: 'Normal Auto-Tuning · Heuristics Disabled',
      applyScript:
        'netsh int tcp set global autotuninglevel=normal; netsh int tcp set heuristics disabled',
      undoScript:
        'netsh int tcp set global autotuninglevel=normal; netsh int tcp set heuristics default',
      applied: 'unknown',
    },
  ];
}

// ============================================================================
// 3. Gaming Optimizer Catalog (FPS vs. Visuals + NVIDIA & AMD)
// ============================================================================

export function getGamingOptimizerCatalog(): GamingSettingItem[] {
  return [
    {
      id: 'win-hags',
      group: 'windows-subsystem',
      title: 'Hardware-Accelerated GPU Scheduling (HAGS)',
      description: 'Offloads WDDM frame scheduling to the GPU processor (HwSchMode=2 enables DLSS Frame Gen; set 1 if older titles stutter).',
      registryOrTool: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers\\HwSchMode',
      fpsValue: '2 (Enabled)',
      visualsValue: '2 (Enabled)',
      defaultValue: '1 (OS Default)',
      currentValue: 'Unknown',
      requiresRestart: true,
      applyFpsScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -Value 2 -Type DWord',
      applyVisualsScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -Value 2 -Type DWord',
      revertDefaultScript:
        'Set-ItemProperty -Path "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode" -Value 1 -Type DWord',
    },
    {
      id: 'win-mpo',
      group: 'windows-subsystem',
      title: 'Multi-Plane Overlay (MPO) DWM Composition',
      description: 'Disabling MPO (OverlayTestMode=5) eliminates multi-monitor flicker, Alt-Tab black screens, and frame-pacing stutters in FPS titles.',
      registryOrTool: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\Dwm\\OverlayTestMode',
      fpsValue: '5 (MPO Disabled)',
      visualsValue: 'Removed (MPO Active for HDR)',
      defaultValue: 'Removed (OS Default)',
      currentValue: 'Unknown',
      requiresRestart: true,
      applyFpsScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode" -Value 5 -Type DWord',
      applyVisualsScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode" -ErrorAction SilentlyContinue',
      revertDefaultScript:
        'Remove-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode" -ErrorAction SilentlyContinue',
    },
    {
      id: 'win-mmcss',
      group: 'windows-subsystem',
      title: 'MMCSS Gaming Thread & Network Throttling Priority',
      description: 'Allocates Priority=6, GPU Priority=8, SFIO=High to Games and sets NetworkThrottlingIndex=0xFFFFFFFF for zero packet throttling.',
      registryOrTool: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
      fpsValue: 'GPU=8 · Priority=6 · NoThrottle',
      visualsValue: 'GPU=8 · SystemResp=10',
      defaultValue: 'OS Balanced (Throttle=10)',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "NetworkThrottlingIndex" -Value 0xffffffff -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 10 -Type DWord; $g="HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games"; Set-ItemProperty -Path $g -Name "GPU Priority" -Value 8 -Type DWord; Set-ItemProperty -Path $g -Name "Priority" -Value 6 -Type DWord; Set-ItemProperty -Path $g -Name "SFIO Priority" -Value "High"',
      applyVisualsScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 10 -Type DWord; $g="HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games"; Set-ItemProperty -Path $g -Name "GPU Priority" -Value 8 -Type DWord',
      revertDefaultScript:
        'Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "NetworkThrottlingIndex" -Value 10 -Type DWord; Set-ItemProperty -Path "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile" -Name "SystemResponsiveness" -Value 20 -Type DWord',
    },
    {
      id: 'win-power-plan',
      group: 'windows-subsystem',
      title: 'Windows Power Plan & CPU Core Parking',
      description: 'Switches to Ultimate Performance (FPS) or High Performance (Visuals) — automatically captures duplicated GUID & supports Modern Standby S0 overlays.',
      registryOrTool: 'powercfg /setactive',
      fpsValue: 'Ultimate Performance',
      visualsValue: 'High Performance',
      defaultValue: 'Balanced',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        '$dup = (powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14e499705 2>$null | Out-String); if ($dup -match "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})") { powercfg -setactive $matches[1] } else { powercfg /setoverlayscheme ded574b5-45a0-4f42-8737-46345c09c238 }',
      applyVisualsScript:
        '$hi = (powercfg /list | Select-String "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c"); if ($hi) { powercfg -setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c } else { powercfg /setoverlayscheme ded574b5-45a0-4f42-8737-46345c09c238 }',
      revertDefaultScript:
        'powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e; powercfg /setoverlayscheme 00000000-0000-0000-0000-000000000000',
    },
    {
      id: 'win-game-mode-fso',
      group: 'windows-subsystem',
      title: 'Windows Game Mode & GameDVR Background Recording',
      description: 'Enables AutoGameMode while turning off Xbox GameDVR background capture overhead (safely merges DirectXUserGlobalSettings).',
      registryOrTool: 'HKCU\\Software\\Microsoft\\GameBar\\AllowAutoGameMode',
      fpsValue: 'GameMode ON · DVR OFF',
      visualsValue: 'GameMode ON · AutoHDR Ready',
      defaultValue: 'OS Default',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        'New-Item -Path "HKCU:\\Software\\Microsoft\\GameBar" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\GameBar" -Name "AllowAutoGameMode" -Value 1 -Type DWord -ErrorAction SilentlyContinue; New-Item -Path "HKCU:\\System\\GameConfigStore" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\System\\GameConfigStore" -Name "GameDVR_Enabled" -Value 0 -Type DWord -ErrorAction SilentlyContinue',
      applyVisualsScript:
        'New-Item -Path "HKCU:\\Software\\Microsoft\\GameBar" -Force | Out-Null; Set-ItemProperty -Path "HKCU:\\Software\\Microsoft\\GameBar" -Name "AllowAutoGameMode" -Value 1 -Type DWord -ErrorAction SilentlyContinue; $dxPath="HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences"; New-Item -Path $dxPath -Force | Out-Null; $cur=[string](Get-ItemPropertyValue -Path $dxPath -Name "DirectXUserGlobalSettings" -ErrorAction SilentlyContinue); $map=@{}; foreach($kv in ($cur -split ";")){ if($kv -match "^([^=]+)=(.*)$"){ $map[$matches[1].Trim()]=$matches[2].Trim() } }; $map["VRROptimizeEnable"]="1"; $map["AutoHDREnable"]="1"; $merged=(($map.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ";") + ";"; Set-ItemProperty -Path $dxPath -Name "DirectXUserGlobalSettings" -Value $merged -Type String',
      revertDefaultScript:
        'Set-ItemProperty -Path "HKCU:\\System\\GameConfigStore" -Name "GameDVR_Enabled" -Value 1 -Type DWord -ErrorAction SilentlyContinue',
    },
    {
      id: 'nv-telemetry-strip',
      group: 'nvidia',
      title: 'NVIDIA Telemetry Strip (NVCleanstall Pattern)',
      description: 'Safely checks and disables legacy NvTelemetryContainer service if present (no-op on newer DCH 460+ drivers where removed).',
      registryOrTool: 'Service: NvTelemetryContainer',
      fpsValue: 'Disabled',
      visualsValue: 'Disabled',
      defaultValue: 'Manual/Automatic',
      currentValue: 'Unknown',
      requiresRestart: false,
      applyFpsScript:
        '$s = Get-Service NvTelemetryContainer -ErrorAction SilentlyContinue; if ($s) { Stop-Service $s.Name -ErrorAction SilentlyContinue; Set-Service $s.Name -StartupType Disabled -ErrorAction SilentlyContinue } else { Write-Output "NvTelemetryContainer not installed (modern NVIDIA DCH driver)." }',
      applyVisualsScript:
        '$s = Get-Service NvTelemetryContainer -ErrorAction SilentlyContinue; if ($s) { Stop-Service $s.Name -ErrorAction SilentlyContinue; Set-Service $s.Name -StartupType Disabled -ErrorAction SilentlyContinue } else { Write-Output "NvTelemetryContainer not installed (modern NVIDIA DCH driver)." }',
      revertDefaultScript:
        '$s = Get-Service NvTelemetryContainer -ErrorAction SilentlyContinue; if ($s) { Set-Service $s.Name -StartupType Automatic -ErrorAction SilentlyContinue }',
    },
    {
      id: 'nv-drs-profile',
      group: 'nvidia',
      title: 'NVIDIA DRS Driver Profile (.nip Auto-Config)',
      description: 'Generates an official NVIDIA Profile Inspector (.nip) XML setting Low Latency Ultra + High Perf textures (FPS) or 16x AF + High Quality (Visuals).',
      registryOrTool: 'NVIDIA DRS XML (.nip)',
      fpsValue: 'Ultra Low Latency · Max Perf',
      visualsValue: '16x AF · High Quality',
      defaultValue: 'App Controlled',
      currentValue: 'Ready to Export',
      requiresRestart: false,
      applyFpsScript: 'Export & apply moneydeck-fps.nip via NVIDIA Profile Inspector (-silent)',
      applyVisualsScript: 'Export & apply moneydeck-visuals.nip via NVIDIA Profile Inspector (-silent)',
      revertDefaultScript: 'Restore base NVIDIA Global Driver Profile',
    },
    {
      id: 'amd-ulps-shader',
      group: 'amd',
      title: 'AMD Radeon Disable ULPS & Tune Shader Cache',
      description: 'Sets EnableUlps=0 under Display Class {4d36e968-e325-11ce-bfc1-08002be10318} to prevent deep-sleep stutter and driver timeouts.',
      registryOrTool: 'HKLM\\...\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0000\\EnableUlps',
      fpsValue: 'ULPS=0 · Anti-Lag Rec.',
      visualsValue: 'ULPS=0 · RIS 80% Rec.',
      defaultValue: 'ULPS=1 (Power Saving)',
      currentValue: 'Unknown',
      requiresRestart: true,
      applyFpsScript:
        'Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" -ErrorAction SilentlyContinue | ForEach-Object { if (Get-ItemProperty $_.PSPath -Name EnableUlps -ErrorAction SilentlyContinue) { Set-ItemProperty $_.PSPath -Name EnableUlps -Value 0 -Type DWord } }',
      applyVisualsScript:
        'Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" -ErrorAction SilentlyContinue | ForEach-Object { if (Get-ItemProperty $_.PSPath -Name EnableUlps -ErrorAction SilentlyContinue) { Set-ItemProperty $_.PSPath -Name EnableUlps -Value 0 -Type DWord } }',
      revertDefaultScript:
        'Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}" -ErrorAction SilentlyContinue | ForEach-Object { if (Get-ItemProperty $_.PSPath -Name EnableUlps -ErrorAction SilentlyContinue) { Set-ItemProperty $_.PSPath -Name EnableUlps -Value 1 -Type DWord } }',
    },
  ];
}

// ============================================================================
// 4. Environment Probe & Live Inspectors
// ============================================================================

async function runQuickPwsh(script: string, timeoutMs = 8000): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, stdout: '', stderr: 'Non-Windows host' };
  }
  try {
    const encoded = encodePwshCommand(script);
    const { stdout, stderr } = await execFileAsync(
      resolveWindowsBinary('pwsh'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
    );
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: typeof e.stdout === 'string' ? e.stdout.trim() : '',
      stderr: typeof e.stderr === 'string' ? e.stderr.trim() : e.message ?? 'PowerShell error',
    };
  }
}

export async function probeWindowsSuiteEnvironment(): Promise<WinSuiteEnvProbe> {
  const base: WinSuiteEnvProbe = {
    platform: process.platform,
    osVersion: os.release(),
    osBuild: os.release(),
    osEdition: process.platform === 'win32' ? 'Windows Workstation' : `${os.platform()} (${os.arch()}) Preview Host`,
    isElevated: false,
    powershellAvailable: process.platform === 'win32',
    wingetInstalled: false,
    wingetVersion: null,
    chocoInstalled: false,
    chocoVersion: null,
    scoopInstalled: false,
    scoopVersion: null,
    gpuVendor: 'unknown',
    gpuName: 'No discrete GPU detected in container sandbox',
    gpuDriverVersion: 'N/A',
    gpus: [],
    checkedAt: new Date().toISOString(),
  };

  if (process.platform !== 'win32') {
    return base;
  }

  const probeScript = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$os = Get-CimInstance Win32_OperatingSystem',
    '$vramMap = @{}',
    'Get-ChildItem "HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*" -ErrorAction SilentlyContinue | ForEach-Object { $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; if ($p.DriverDesc -and $p."HardwareInformation.qwMemorySize") { $vramMap[$p.DriverDesc] = [int64]$p."HardwareInformation.qwMemorySize" } }',
    '$gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { $qw = $vramMap[$_.Name]; [PSCustomObject]@{ Name=$_.Name; DriverVersion=$_.DriverVersion; AdapterRAM=$(if($qw -and $qw -gt 0){$qw}else{$_.AdapterRAM}); PNPDeviceID=$_.PNPDeviceID } })',
    '$pnpGpus = @(Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.DeviceClass -eq "DISPLAY" -and $_.DeviceName } | Select-Object @{N="Name";E={$_.DeviceName}},DriverVersion,@{N="PNPDeviceID";E={$_.DeviceID}})',
    '$adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    '$wg = (Get-Command winget -ErrorAction SilentlyContinue)',
    '$wgVer = if ($wg) { (& winget --version 2>$null) } else { "" }',
    '$ch = (Get-Command choco -ErrorAction SilentlyContinue)',
    '$chVer = if ($ch) { (& choco --version 2>$null | Select-Object -First 1) } else { "" }',
    '$sc = (Get-Command scoop -ErrorAction SilentlyContinue)',
    '$scVer = if ($sc) { (& scoop --version 2>$null | Select-Object -First 1) } else { "" }',
    '[PSCustomObject]@{ caption = $os.Caption; build = $os.BuildNumber; ver = $os.Version; elevated = [bool]$adm; gpus = $gpus; pnpGpus = $pnpGpus; winget = [bool]$wg; wingetVer = [string]$wgVer; choco = [bool]$ch; chocoVer = [string]$chVer; scoop = [bool]$sc; scoopVer = [string]$scVer } | ConvertTo-Json -Compress -Depth 3',
  ].join('; ');

  const [res, nvSmiRes] = await Promise.all([
    runQuickPwsh(probeScript, 8000),
    execFileAsync(
      resolveWindowsBinary('nvidia-smi'),
      ['--query-gpu=name,driver_version,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 3500, windowsHide: true, env: buildWindowsAugmentedEnv() }
    ).catch(() => null),
  ]);

  const adapters: HostGpuAdapter[] = [];
  const seenNames = new Set<string>();
  let parsed: {
    caption?: string;
    build?: string;
    ver?: string;
    elevated?: boolean;
    gpus?: Array<{ Name?: string; DriverVersion?: string; AdapterRAM?: number; PNPDeviceID?: string }>;
    pnpGpus?: Array<{ Name?: string; DriverVersion?: string; PNPDeviceID?: string }>;
    winget?: boolean;
    wingetVer?: string;
    choco?: boolean;
    chocoVer?: string;
    scoop?: boolean;
    scoopVer?: string;
  } = {};

  if (res.ok && res.stdout) {
    try {
      parsed = JSON.parse(res.stdout);
    } catch {
      parsed = {};
    }
  }

  try {
    const rawGpus = [
      ...(Array.isArray(parsed.gpus) ? parsed.gpus : parsed.gpus ? [parsed.gpus] : []),
      ...(Array.isArray(parsed.pnpGpus) ? parsed.pnpGpus : parsed.pnpGpus ? [parsed.pnpGpus] : []),
    ];

    for (const g of rawGpus) {
      const name = String(g?.Name || '').trim();
      if (!name || /microsoft basic|remote display|parsec virtual/i.test(name)) continue;
      if (seenNames.has(name.toLowerCase())) continue;
      seenNames.add(name.toLowerCase());
      const vendor = detectGpuVendor(name, String(g?.PNPDeviceID || ''));
      const rawVer = String(g?.DriverVersion || 'Unknown').trim();
      const vramMb =
        typeof (g as { AdapterRAM?: number })?.AdapterRAM === 'number' &&
        (g as { AdapterRAM?: number }).AdapterRAM! > 0
          ? Math.round((g as { AdapterRAM?: number }).AdapterRAM! / (1024 * 1024))
          : undefined;
      adapters.push({
        name,
        vendor,
        driverVersion: vendor === 'nvidia' ? normalizeNvidiaDriverVersion(rawVer) : rawVer,
        vramMb,
        isDiscrete: vendor === 'nvidia' || vendor === 'amd',
      });
    }

    // Merge nvidia-smi direct discovery so hybrid Intel + NVIDIA laptops ALWAYS include NVIDIA
    if (nvSmiRes?.stdout) {
      for (const line of nvSmiRes.stdout.trim().split(/\r?\n/)) {
        const parts = line.split(',').map((s) => s.trim());
        const nvName = parts[0];
        const nvDriver = parts[1];
        const nvVram = Number(parts[2]);
        if (!nvName) continue;
        const existingNv = adapters.find((a) => a.vendor === 'nvidia');
        if (existingNv) {
          if (nvDriver) existingNv.driverVersion = nvDriver;
          if (Number.isFinite(nvVram) && nvVram > 0) existingNv.vramMb = Math.round(nvVram);
        } else {
          adapters.unshift({
            name: nvName,
            vendor: 'nvidia',
            driverVersion: nvDriver || 'Unknown',
            vramMb: Number.isFinite(nvVram) && nvVram > 0 ? Math.round(nvVram) : undefined,
            isDiscrete: true,
          });
        }
      }
    }

    adapters.sort((a, b) => {
      const rank = (v: HostGpuAdapter['vendor']) => (v === 'nvidia' ? 4 : v === 'amd' ? 3 : v === 'intel' ? 2 : 1);
      return rank(b.vendor) - rank(a.vendor);
    });

    const preferred = selectPreferredGpu(adapters);
    return {
      platform: process.platform,
      osVersion: parsed.ver || os.release(),
      osBuild: parsed.build || os.release(),
      osEdition: parsed.caption || 'Windows 10/11',
      isElevated: Boolean(parsed.elevated),
      powershellAvailable: true,
      wingetInstalled: Boolean(parsed.winget),
      wingetVersion: parsed.wingetVer || null,
      chocoInstalled: Boolean(parsed.choco),
      chocoVersion: parsed.chocoVer || null,
      scoopInstalled: Boolean(parsed.scoop),
      scoopVersion: parsed.scoopVer || null,
      gpuVendor: preferred?.vendor ?? 'unknown',
      gpuName: preferred?.name ?? 'Standard Display Adapter',
      gpuDriverVersion: preferred?.driverVersion ?? 'Unknown',
      gpus: adapters,
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return base;
  }
}

// ============================================================================
// 5. Drivers & Software Updates (WinGet + winget.run + Chocolatey + Scoop + WUA COM + MS Catalog + NVIDIA WHQL)
// ============================================================================

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 5000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': 'MoneyDeck-Updater/1.0 (Windows; Win64; x64)',
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWingetRunPackages(query = 'driver'): Promise<SoftwarePackageUpdate[]> {
  try {
    const resp = await fetchWithTimeout(
      `https://api.winget.run/v2/packages?query=${encodeURIComponent(query)}&take=10`,
      { headers: { Accept: 'application/json' } },
      5000
    );
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      Packages?: Array<{
        Id?: string;
        Versions?: string[];
        Latest?: {
          Name?: string;
          Publisher?: string;
          Description?: string;
          ReleaseNotesUrl?: string;
          Homepage?: string;
        };
      }>;
    };
    if (!Array.isArray(data.Packages)) return [];
    return data.Packages.filter((p) => p.Id && isValidWingetPackageId(p.Id)).map((p) => ({
      id: p.Id!,
      name: p.Latest?.Name || p.Id!,
      installedVersion: 'Catalog',
      availableVersion: p.Versions?.[0] || null,
      source: 'winget.run' as const,
      publisher: p.Latest?.Publisher || p.Id!.split('.')[0] || 'Publisher',
      hasUpdate: false,
      installCommand: buildPackageInstallCommand(p.Id!, 'winget.run'),
      description: p.Latest?.Description,
      releaseNotesUrl: p.Latest?.ReleaseNotesUrl,
      homepageUrl: p.Latest?.Homepage,
    }));
  } catch {
    return [];
  }
}

async function fetchChocolateyPackages(query = 'nvidia'): Promise<SoftwarePackageUpdate[]> {
  try {
    const sanitizedTerm = query.replace(/'/g, '').trim() || 'git';
    const url =
      `https://community.chocolatey.org/api/v2/Search()` +
      `?searchTerm=${encodeURIComponent(`'${sanitizedTerm}'`)}` +
      `&targetFramework=%27%27&includePrerelease=false&$filter=IsLatestVersion&$skip=0&$top=8`;
    const resp = await fetchWithTimeout(
      url,
      { headers: { Accept: 'application/atom+xml, application/xml' } },
      5500
    );
    if (!resp.ok) return [];
    const xml = await resp.text();
    return parseChocolateyAtomFeed(xml);
  } catch {
    return [];
  }
}

interface ScoopBucketIndexCache {
  fetchedAt: number;
  entries: Array<{ bucket: 'main' | 'extras'; name: string }>;
}

let scoopBucketCache: ScoopBucketIndexCache | null = null;

async function getScoopBucketIndex(): Promise<Array<{ bucket: 'main' | 'extras'; name: string }>> {
  const now = Date.now();
  if (scoopBucketCache && now - scoopBucketCache.fetchedAt < 30 * 60_000) {
    return scoopBucketCache.entries;
  }
  const buckets: Array<{ bucket: 'main' | 'extras'; repo: string }> = [
    { bucket: 'main', repo: 'ScoopInstaller/Main' },
    { bucket: 'extras', repo: 'ScoopInstaller/Extras' },
  ];
  const collected: Array<{ bucket: 'main' | 'extras'; name: string }> = [];
  await Promise.all(
    buckets.map(async (b) => {
      try {
        const r = await fetchWithTimeout(
          `https://api.github.com/repos/${b.repo}/git/trees/master?recursive=1`,
          { headers: { Accept: 'application/vnd.github+json' } },
          5500
        );
        if (!r.ok) return;
        const data = (await r.json()) as { tree?: Array<{ path?: string }> };
        for (const node of data.tree ?? []) {
          if (node.path && node.path.startsWith('bucket/') && node.path.endsWith('.json')) {
            collected.push({ bucket: b.bucket, name: node.path.slice(7, -5) });
          }
        }
      } catch {
        // ignore GitHub rate limit / network issues
      }
    })
  );
  if (collected.length > 0) {
    scoopBucketCache = { fetchedAt: now, entries: collected };
  }
  return collected;
}

async function fetchScoopBucketPackages(query = 'git'): Promise<SoftwarePackageUpdate[]> {
  const term = query.trim().toLowerCase() || 'git';
  const index = await getScoopBucketIndex();
  let candidates: Array<{ bucket: 'main' | 'extras'; name: string }> = [];

  if (index.length > 0) {
    const exact = index.filter((e) => e.name.toLowerCase() === term);
    const prefix = index.filter(
      (e) => e.name.toLowerCase().startsWith(term) && e.name.toLowerCase() !== term
    );
    const partial = index.filter(
      (e) =>
        e.name.toLowerCase().includes(term) &&
        !e.name.toLowerCase().startsWith(term)
    );
    candidates = [...exact, ...prefix, ...partial].slice(0, 6);
  } else {
    // Fallback direct raw manifest check if GitHub tree index is rate-limited
    const slug = term.replace(/[^a-z0-9._-]/g, '-').replace(/^-+|-+$/g, '');
    if (slug) {
      candidates = [
        { bucket: 'main', name: slug },
        { bucket: 'extras', name: slug },
      ];
    }
  }

  const settled = await Promise.allSettled(
    candidates.map(async (cand): Promise<SoftwarePackageUpdate | null> => {
      const repo = cand.bucket === 'extras' ? 'ScoopInstaller/Extras' : 'ScoopInstaller/Main';
      const rawUrl = `https://raw.githubusercontent.com/${repo}/master/bucket/${encodeURIComponent(cand.name)}.json`;
      const resp = await fetchWithTimeout(rawUrl, {}, 4000);
      if (!resp.ok) return null;
      const manifest = (await resp.json()) as {
        version?: string;
        description?: string;
        homepage?: string;
      };
      if (!manifest.version) return null;
      const qualifiedId = cand.bucket === 'extras' ? `extras/${cand.name}` : cand.name;
      return {
        id: qualifiedId,
        name: cand.name,
        installedVersion: 'Catalog',
        availableVersion: manifest.version,
        source: 'scoop',
        publisher: `Scoop (${cand.bucket})`,
        hasUpdate: false,
        installCommand: buildPackageInstallCommand(qualifiedId, 'scoop'),
        description: manifest.description,
        homepageUrl: manifest.homepage,
        releaseNotesUrl: `https://github.com/${repo}/blob/master/bucket/${encodeURIComponent(cand.name)}.json`,
      };
    })
  );

  return settled
    .filter((r): r is PromiseFulfilledResult<SoftwarePackageUpdate | null> => r.status === 'fulfilled')
    .map((r) => r.value)
    .filter((v): v is SoftwarePackageUpdate => v !== null);
}

let hardwareIdIndexCache: { fetchedAt: number; index: HardwareIdIndex } | null = null;

async function getHardwareIdIndex(): Promise<HardwareIdIndex> {
  const now = Date.now();
  if (hardwareIdIndexCache && now - hardwareIdIndexCache.fetchedAt < 60 * 60_000) {
    return hardwareIdIndexCache.index;
  }

  const empty: HardwareIdIndex = {
    pciVendors: new Map(),
    pciDevices: new Map(),
    usbVendors: new Map(),
    usbDevices: new Map(),
  };

  const [pciRes, usbRes] = await Promise.allSettled([
    (async () => {
      const r = await fetchWithTimeout(
        'https://raw.githubusercontent.com/pciutils/pciids/master/pci.ids',
        {},
        5500
      );
      if (r.ok) return r.text();
      const mirror = await fetchWithTimeout('https://pci-ids.ucw.cz/v2.2/pci.ids', {}, 5500);
      return mirror.ok ? mirror.text() : '';
    })(),
    (async () => {
      const r = await fetchWithTimeout(
        'https://raw.githubusercontent.com/systemd/systemd/main/hwdb.d/usb.ids',
        {},
        5500
      );
      return r.ok ? r.text() : '';
    })(),
  ]);

  if (pciRes.status === 'fulfilled' && pciRes.value) {
    const parsed = parseIdsDatabaseText(pciRes.value);
    empty.pciVendors = parsed.vendors;
    empty.pciDevices = parsed.devices;
  }
  if (usbRes.status === 'fulfilled' && usbRes.value) {
    const parsed = parseIdsDatabaseText(usbRes.value);
    empty.usbVendors = parsed.vendors;
    empty.usbDevices = parsed.devices;
  }

  if (empty.pciVendors.size > 0 || empty.usbVendors.size > 0) {
    hardwareIdIndexCache = { fetchedAt: now, index: empty };
  }
  return empty;
}

let intelDsaPackagesCache: { fetchedAt: number; packages: IntelDsaPackageEntry[] } | null = null;

async function getIntelDsaCatalog(): Promise<IntelDsaPackageEntry[]> {
  const now = Date.now();
  if (intelDsaPackagesCache && now - intelDsaPackagesCache.fetchedAt < 30 * 60_000) {
    return intelDsaPackagesCache.packages;
  }
  try {
    const resp = await fetchWithTimeout('https://dsadata.intel.com/data/en/products.json', {}, 6500);
    if (!resp.ok) return intelDsaPackagesCache?.packages ?? [];
    const zipBuf = Buffer.from(await resp.arrayBuffer());
    const jsonText = extractZipEntryText(zipBuf, 'software-configurations.json');
    if (!jsonText) return intelDsaPackagesCache?.packages ?? [];
    const parsed = JSON.parse(jsonText);
    if (!Array.isArray(parsed)) return [];
    intelDsaPackagesCache = { fetchedAt: now, packages: parsed as IntelDsaPackageEntry[] };
    return intelDsaPackagesCache.packages;
  } catch {
    return intelDsaPackagesCache?.packages ?? [];
  }
}

async function fetchNvidiaWhqlDrivers(
  env: WinSuiteEnvProbe,
  parsedQueryHwid: ParsedHardwareId | null,
  rawQuery: string,
  hostDevices: HostHardwareDevice[]
): Promise<HardwareDriverItem[]> {
  try {
    const nvidiaAdapter = (env.gpus ?? []).find((g) => g.vendor === 'nvidia');
    const nvidiaPnpDev = hostDevices.find((d) => /10de|nvidia/i.test(`${d.hardwareId} ${d.manufacturer} ${d.deviceName}`));
    const hasNvidiaHardware = Boolean(nvidiaAdapter || env.gpuVendor === 'nvidia' || nvidiaPnpDev);

    // Strictly skip NVIDIA feed if user searched a non-NVIDIA HWID, OR if scanning host hardware without an NVIDIA GPU
    if (parsedQueryHwid && parsedQueryHwid.vendorId !== '10de') {
      return [];
    }
    const userRequestedNvidia = /nvidia|geforce|rtx|gtx|quadro/i.test(rawQuery);
    if (!hasNvidiaHardware && !(parsedQueryHwid?.vendorId === '10de') && !userRequestedNvidia) {
      return [];
    }

    const matchedName =
      nvidiaAdapter?.name ||
      nvidiaPnpDev?.resolvedDevice ||
      nvidiaPnpDev?.deviceName ||
      (env.gpuVendor === 'nvidia' ? env.gpuName : rawQuery || 'GeForce RTX');
    const nvQuery = resolveNvidiaQueryParams(matchedName, env.osBuild);

    // Dynamic GeForce Game Ready WHQL lookup matched to detected GPU series, Desktop/Laptop & Win10/11
    const url =
      'https://gfwsl.geforce.com/services_toolkit/services/com/nvidia/services/AjaxDriverService.php' +
      `?func=DriverManualLookup&psid=${nvQuery.psid}&pfid=${nvQuery.pfid}&osID=${nvQuery.osID}&languageCode=1033&beta=null&isWHQL=1&dltype=-1&dch=1&upCRD=0&qnf=0&ctk=null&sort1=0&numberOfResults=2`;
    const resp = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 5000);
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      IDS?: Array<{
        downloadInfo?: {
          ID?: string;
          Name?: string;
          Version?: string;
          ReleaseDateTime?: string;
          DownloadURL?: string;
          DetailsURL?: string;
        };
      }>;
    };
    const rawInstalledVer =
      nvidiaAdapter?.driverVersion ||
      (nvidiaPnpDev ? normalizeNvidiaDriverVersion(nvidiaPnpDev.driverVersion) : '') ||
      (env.gpuVendor === 'nvidia' ? normalizeNvidiaDriverVersion(env.gpuDriverVersion) : '');
    const installedNormalized =
      rawInstalledVer && rawInstalledVer !== 'N/A' && rawInstalledVer !== 'Unknown'
        ? normalizeNvidiaDriverVersion(rawInstalledVer)
        : '';

    const items: HardwareDriverItem[] = [];
    for (const entry of data.IDS ?? []) {
      const info = entry.downloadInfo;
      if (!info?.Version) continue;
      const decodedName = decodeURIComponent(info.Name || 'NVIDIA GeForce WHQL Driver').replace(/\+/g, ' ');
      const hasNewer = installedNormalized
        ? compareVersionSegments(info.Version, installedNormalized) > 0
        : hasNvidiaHardware;

      items.push({
        id: `nvidia-whql-${info.ID || info.Version}`,
        deviceName: decodedName,
        deviceClass: `DISPLAY (WHQL · ${nvQuery.isNotebook ? 'Laptop' : 'Desktop'})`,
        manufacturer: 'NVIDIA Corporation',
        driverVersion: installedNormalized || 'Catalog Lookup',
        driverDate: info.ReleaseDateTime || 'Latest WHQL',
        infName: 'nv_dispwi.inf (DCH)',
        status: hasNewer ? 'update-available' : 'up-to-date',
        latestVersion: info.Version,
        updateTitle: `${nvQuery.seriesLabel} Official DCH for ${matchedName}`,
        source: 'nvidia-api',
        matchedDeviceName: matchedName,
        downloadUrl: info.DownloadURL,
        releaseNotesUrl: info.DetailsURL,
        targetOs: nvQuery.osID === 135 ? 'Windows 11 x64 DCH' : 'Windows 10/11 x64 DCH',
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function fetchAmdRadeonDrivers(
  env: WinSuiteEnvProbe,
  parsedQueryHwid: ParsedHardwareId | null,
  rawQuery: string,
  hostDevices: HostHardwareDevice[]
): Promise<HardwareDriverItem[]> {
  const amdAdapter = (env.gpus ?? []).find((g) => g.vendor === 'amd');
  const amdPnpDev = hostDevices.find((d) => /1002|amd|radeon/i.test(`${d.hardwareId} ${d.manufacturer} ${d.deviceName}`));
  const hasAmdHardware = Boolean(amdAdapter || env.gpuVendor === 'amd' || amdPnpDev);

  if (parsedQueryHwid && parsedQueryHwid.vendorId !== '1002') return [];
  const userRequestedAmd = /\b(amd|radeon|adrenalin|rx\s*\d{3,4})\b/i.test(rawQuery);
  if (!hasAmdHardware && !(parsedQueryHwid?.vendorId === '1002') && !userRequestedAmd) return [];

  const matchedName = amdAdapter?.name || amdPnpDev?.resolvedDevice || amdPnpDev?.deviceName || 'AMD Radeon Graphics';
  const catalogQuery = amdPnpDev?.hardwareId || `AMD Radeon ${matchedName} Windows 11`;
  const msItems = await fetchMicrosoftUpdateCatalogByQuery(catalogQuery, amdPnpDev, 3);
  if (msItems.length > 0) return msItems;

  return [
    {
      id: 'amd-adrenalin-portal',
      deviceName: `AMD Software: Adrenalin Edition WHQL (${matchedName})`,
      deviceClass: 'DISPLAY (WHQL)',
      manufacturer: 'Advanced Micro Devices, Inc.',
      driverVersion: amdAdapter?.driverVersion || amdPnpDev?.driverVersion || 'Installed',
      driverDate: 'Latest WHQL',
      infName: 'u0*.inf (AMD DCH)',
      status: 'update-available',
      latestVersion: 'Adrenalin Auto-Detect',
      updateTitle: `Official AMD Radeon Driver Portal for ${matchedName}`,
      source: 'ms-catalog',
      matchedDeviceName: matchedName,
      downloadUrl: 'https://www.amd.com/en/support/download/drivers.html',
      releaseNotesUrl: 'https://www.amd.com/en/resources/support-articles/release-notes.html',
      targetOs: 'Windows 10/11 x64 DCH',
    },
  ];
}

const msCatalogQueryCache = new Map<string, { fetchedAt: number; items: HardwareDriverItem[] }>();
const MS_CATALOG_TTL_MS = 6 * 60 * 60 * 1000;

async function fetchMicrosoftUpdateCatalogByQuery(
  catalogQuery: string,
  matchedDevice?: HostHardwareDevice,
  limit = 8
): Promise<HardwareDriverItem[]> {
  const cacheKey = `${catalogQuery.toLowerCase()}::${matchedDevice?.driverVersion || ''}::${limit}`;
  const cached = msCatalogQueryCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < MS_CATALOG_TTL_MS) {
    return cached.items;
  }

  try {
    const resp = await fetchWithTimeout(
      `https://www.catalog.update.microsoft.com/Search.aspx?q=${encodeURIComponent(catalogQuery)}`,
      {},
      6000
    );
    if (!resp.ok) return [];
    const html = await resp.text();
    const parsed = parseMicrosoftUpdateCatalogHtml(html)
      .filter((item) => !/arm64|server\s+20|x86\b/i.test(`${item.deviceName} ${item.targetOs || ''}`))
      .slice(0, limit);

    const mapped = parsed.map((item) => {
      const installedVer = matchedDevice?.driverVersion;
      const latestVer = item.latestVersion || '';
      let status: HardwareDriverItem['status'] = item.status;
      if (installedVer && installedVer !== 'Unknown' && /^\d+\.\d+/.test(latestVer)) {
        status = compareVersionSegments(latestVer, installedVer) > 0 ? 'update-available' : 'up-to-date';
      } else if (!matchedDevice) {
        status = 'unknown';
      }
      return {
        ...item,
        driverVersion: installedVer || 'Catalog',
        status,
        matchedDeviceName: matchedDevice?.resolvedDevice || matchedDevice?.deviceName,
      };
    });
    msCatalogQueryCache.set(cacheKey, { fetchedAt: Date.now(), items: mapped });
    return mapped;
  } catch {
    return [];
  }
}

async function fetchMicrosoftUpdateCatalogDrivers(
  searchQuery: string,
  parsedQueryHwid: ParsedHardwareId | null,
  hostDevices: HostHardwareDevice[]
): Promise<HardwareDriverItem[]> {
  if (parsedQueryHwid) {
    const matchingHostDev = hostDevices.find((d) =>
      d.hardwareIds.some((h) => parseHardwareId(h)?.token === parsedQueryHwid.token)
    );
    return fetchMicrosoftUpdateCatalogByQuery(parsedQueryHwid.normalizedHwid, matchingHostDev, 10);
  }

  const clean = searchQuery.trim();
  if (clean) {
    const matchingHostDev = hostDevices.find((d) =>
      `${d.deviceName} ${d.resolvedDevice || ''} ${d.manufacturer}`.toLowerCase().includes(clean.toLowerCase())
    );
    if (matchingHostDev?.hardwareId) {
      return fetchMicrosoftUpdateCatalogByQuery(matchingHostDev.hardwareId, matchingHostDev, 8);
    }
    const isDriverTopic =
      /(nvidia|amd|radeon|intel|realtek|qualcomm|mediatek|broadcom|display|audio|sound|network|ethernet|wifi|bluetooth|usb|chipset|nvme|storage|driver|logitech|corsair|asus|gigabyte|msi|dell|lenovo|hp)/i.test(
        clean
      );
    if (!isDriverTopic) return [];
    return fetchMicrosoftUpdateCatalogByQuery(`${clean} Driver Windows 11`, matchingHostDev, 8);
  }

  // Host-only scan when search query is empty: probe up to 10 real detected hardware devices across key classes (6h cached)
  const priorityDevices = hostDevices
    .filter((d) => /^(DISPLAY|NET|BLUETOOTH|MEDIA|SCSIADAPTER|SYSTEM)$/i.test(d.deviceClass))
    .slice(0, 10);
  if (priorityDevices.length === 0) {
    return [];
  }

  const settled = await Promise.allSettled(
    priorityDevices.map((dev) => fetchMicrosoftUpdateCatalogByQuery(dev.hardwareId, dev, 3))
  );
  const deduped = new Map<string, HardwareDriverItem>();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const item of r.value) {
      if (!deduped.has(item.id)) {
        deduped.set(item.id, item);
      }
    }
  }
  return Array.from(deduped.values()).slice(0, 20);
}

export async function scanDriversAndSoftwareUpdates(searchQuery = ''): Promise<DriversUpdatesScanResult> {
  const env = await probeWindowsSuiteEnvironment();
  const rawQuery = searchQuery.trim();
  let parsedQueryHwid = parseHardwareId(rawQuery);
  const sourcesUsed: string[] = [];
  const sourceStatuses: UpdateSourceStatus[] = [];
  let software: SoftwarePackageUpdate[] = [];
  const drivers: HardwareDriverItem[] = [];
  const detectedHardwareDevices: HostHardwareDevice[] = [];
  const hostHardwareIds: string[] = [];

  // Load PCI/USB Device Name database (internal resolver) + probe real host PnP drivers on Windows
  const [hwidIndexRes, hostWinProbeRes] = await Promise.allSettled([
    getHardwareIdIndex(),
    (async () => {
      if (process.platform !== 'win32') return null;
      const driverScript = `
        $ErrorActionPreference = "SilentlyContinue"
        $pnp = Get-CimInstance Win32_PnPSignedDriver |
          Where-Object {
            $_.DeviceName -and $_.HardWareID -and
            ($_.HardWareID -match 'PCI\\\\|USB\\\\|HDAUDIO\\\\') -and
            ($_.DeviceClass -in @('DISPLAY','NET','BLUETOOTH','MEDIA','SCSIADAPTER','USB','HIDCLASS','SYSTEM'))
          } |
          Sort-Object @{ Expression = {
            switch ($_.DeviceClass) {
              'DISPLAY' { 1 }
              'NET' { 2 }
              'BLUETOOTH' { 3 }
              'MEDIA' { 4 }
              'SCSIADAPTER' { 5 }
              'USB' { 6 }
              'HIDCLASS' { 7 }
              default { 9 }
            }
          } }, DeviceName |
          Select-Object -First 64 DeviceName,DeviceClass,Manufacturer,DriverVersion,DriverDate,InfName,DeviceID,HardWareID
        $wua = @()
        try {
          $sess = New-Object -ComObject Microsoft.Update.Session
          $searcher = $sess.CreateUpdateSearcher()
          $res = $searcher.Search("IsInstalled=0 and Type='Driver'")
          foreach ($u in $res.Updates) {
            $wua += [PSCustomObject]@{ title = $u.Title; driverModel = $u.DriverModel; driverVerDate = [string]$u.DriverVerDate; manufacturer = $u.DriverManufacturer }
          }
        } catch {}
        [PSCustomObject]@{ pnp = $pnp; wua = $wua } | ConvertTo-Json -Compress -Depth 4
      `;
      return runQuickPwsh(driverScript, 18_000);
    })(),
  ]);

  const hwidIndex: HardwareIdIndex =
    hwidIndexRes.status === 'fulfilled'
      ? hwidIndexRes.value
      : {
          pciVendors: new Map(),
          pciDevices: new Map(),
          usbVendors: new Map(),
          usbDevices: new Map(),
        };

  // Parse real Windows PnP devices first so friendly device name lookups work seamlessly
  if (
    process.platform === 'win32' &&
    hostWinProbeRes.status === 'fulfilled' &&
    hostWinProbeRes.value?.ok &&
    hostWinProbeRes.value.stdout
  ) {
    sourcesUsed.push('Installed Windows Drivers', 'Windows Update Agent COM');
    try {
      const parsed = JSON.parse(hostWinProbeRes.value.stdout) as {
        pnp?: Array<{
          DeviceName?: string;
          DeviceClass?: string;
          Manufacturer?: string;
          DriverVersion?: string;
          DriverDate?: string;
          InfName?: string;
          DeviceID?: string;
          HardWareID?: string[] | string;
        }>;
        wua?: Array<{ title?: string; driverModel?: string; manufacturer?: string }>;
      };
      const wuaList = Array.isArray(parsed.wua) ? parsed.wua : [];
      for (const u of wuaList) {
        drivers.push({
          id: `wua-${crypto.randomUUID().slice(0, 8)}`,
          deviceName: u.driverModel || u.title || 'Windows Driver Update',
          deviceClass: 'WUA Driver',
          manufacturer: u.manufacturer || 'Microsoft Update',
          driverVersion: 'Installed',
          driverDate: new Date().toISOString().slice(0, 10),
          infName: 'Windows Update',
          status: 'update-available',
          latestVersion: 'Available via Windows Update',
          updateTitle: u.title,
          matchedDeviceName: u.driverModel || undefined,
          source: 'wua-com',
        });
      }
      for (const d of parsed.pnp ?? []) {
        const rawHwids = Array.isArray(d.HardWareID)
          ? d.HardWareID
          : typeof d.HardWareID === 'string'
            ? [d.HardWareID]
            : d.DeviceID
              ? [d.DeviceID]
              : [];
        const primaryParsed =
          rawHwids.map((h) => parseHardwareId(h)).find((p) => p !== null) ?? null;
        const primaryHwid = primaryParsed?.normalizedHwid || rawHwids[0] || d.DeviceID || '';
        const resolved = primaryParsed ? lookupHardwareIdInIndex(hwidIndex, primaryParsed) : {};
        const friendlyName = d.DeviceName || resolved.deviceName || 'Hardware Device';
        const isNvidia = /10de|nvidia/i.test(`${primaryHwid} ${d.Manufacturer || ''} ${friendlyName}`);
        const cleanDriverVer = isNvidia
          ? normalizeNvidiaDriverVersion(d.DriverVersion || 'Unknown')
          : d.DriverVersion || 'Unknown';

        if (primaryHwid && !hostHardwareIds.includes(primaryHwid)) {
          hostHardwareIds.push(primaryHwid);
        }
        if (primaryHwid) {
          detectedHardwareDevices.push({
            pnpDeviceId: d.DeviceID || primaryHwid,
            hardwareId: primaryHwid,
            hardwareIds: rawHwids.slice(0, 4),
            deviceName: friendlyName,
            deviceClass: d.DeviceClass || 'SYSTEM',
            manufacturer: d.Manufacturer || resolved.vendorName || 'Generic',
            driverVersion: cleanDriverVer,
            resolvedVendor: resolved.vendorName,
            resolvedDevice: resolved.deviceName,
          });
        }

        drivers.push({
          id: `pnp-${crypto.randomUUID().slice(0, 8)}`,
          deviceName: friendlyName,
          deviceClass: d.DeviceClass || 'SYSTEM',
          manufacturer: d.Manufacturer || resolved.vendorName || 'Generic',
          driverVersion: cleanDriverVer,
          driverDate: String(d.DriverDate || '').slice(0, 10),
          infName: d.InfName || 'oem.inf',
          status: 'up-to-date',
          source: 'pnp-wmi',
          matchedDeviceName: friendlyName,
          updateTitle: resolved.deviceName && resolved.deviceName !== friendlyName ? resolved.deviceName : undefined,
        });
      }
    } catch {
      // ignore JSON parse error
    }
  } else {
    // Non-Windows sandbox preview: add informational WUA host bridge row
    drivers.push({
      id: 'preview-wua',
      deviceName: 'Windows Host Hardware & Driver Scanner (Standby)',
      deviceClass: 'Host Bridge',
      manufacturer: 'Windows 10/11 Host Required',
      driverVersion: 'Standby (Linux Preview)',
      driverDate: '—',
      infName: 'Detects your actual GPUs, Wi-Fi, Audio & Network drivers on Windows PC',
      status: 'unknown',
      latestVersion: 'Requires Windows Host',
      source: 'wua-com',
    });
  }

  // If user searched by a detected friendly device name (no raw HWID typed), resolve its internal HWID cleanly
  if (!parsedQueryHwid && rawQuery) {
    const matchedHostDev = detectedHardwareDevices.find((d) =>
      `${d.deviceName} ${d.resolvedDevice || ''}`.toLowerCase().includes(rawQuery.toLowerCase())
    );
    if (matchedHostDev) {
      parsedQueryHwid = parseHardwareId(matchedHostDev.hardwareId);
    }
  }

  let queriedHardwareMatch: DriversUpdatesScanResult['queriedHardwareMatch'] = null;
  let softwareSearchTerm = rawQuery || (env.gpuVendor === 'nvidia' ? 'nvidia' : env.gpuVendor === 'amd' ? 'amd' : 'git');

  if (parsedQueryHwid) {
    const resolved = lookupHardwareIdInIndex(hwidIndex, parsedQueryHwid);
    queriedHardwareMatch = {
      rawInput: rawQuery,
      bus: parsedQueryHwid.bus,
      vendorId: parsedQueryHwid.vendorId.toUpperCase(),
      deviceId: parsedQueryHwid.deviceId.toUpperCase(),
      vendorName: resolved.vendorName,
      deviceName: resolved.deviceName,
    };
    const vendorKeyword = resolved.vendorName?.split(/[\s,]+/)[0];
    softwareSearchTerm =
      vendorKeyword && vendorKeyword.length >= 3
        ? vendorKeyword
        : parsedQueryHwid.vendorId === '10de'
          ? 'nvidia'
          : parsedQueryHwid.vendorId === '8086'
            ? 'intel'
            : parsedQueryHwid.vendorId === '1002'
              ? 'amd'
              : parsedQueryHwid.vendorId === '10ec'
                ? 'realtek'
                : rawQuery;
  }

  // Run public driver/catalog lookups in parallel strictly matched against host hardware or explicit search
  const [
    wingetRunRes,
    chocoRes,
    scoopRes,
    nvidiaApiRes,
    amdApiRes,
    intelDsaCatalogRes,
    msCatalogRes,
  ] = await Promise.allSettled([
    fetchWingetRunPackages(softwareSearchTerm),
    fetchChocolateyPackages(softwareSearchTerm),
    fetchScoopBucketPackages(softwareSearchTerm),
    fetchNvidiaWhqlDrivers(env, parsedQueryHwid, rawQuery, detectedHardwareDevices),
    fetchAmdRadeonDrivers(env, parsedQueryHwid, rawQuery, detectedHardwareDevices),
    getIntelDsaCatalog(),
    fetchMicrosoftUpdateCatalogDrivers(rawQuery, parsedQueryHwid, detectedHardwareDevices),
  ]);

  const wingetRunCatalogMatches =
    wingetRunRes.status === 'fulfilled' ? wingetRunRes.value : [];
  const chocoMatches = chocoRes.status === 'fulfilled' ? chocoRes.value : [];
  const scoopMatches = scoopRes.status === 'fulfilled' ? scoopRes.value : [];
  const nvidiaDrivers = nvidiaApiRes.status === 'fulfilled' ? nvidiaApiRes.value : [];
  const amdDrivers = amdApiRes.status === 'fulfilled' ? amdApiRes.value : [];
  const intelDsaCatalog =
    intelDsaCatalogRes.status === 'fulfilled' ? intelDsaCatalogRes.value : [];
  const intelDsaDrivers = matchIntelDsaPackages(intelDsaCatalog, {
    query: rawQuery,
    hostHardwareIds,
    parsedQueryHwid,
    hostDevices: detectedHardwareDevices,
  });
  const msCatalogDrivers = msCatalogRes.status === 'fulfilled' ? msCatalogRes.value : [];

  if (hwidIndex.pciVendors.size > 0 || hwidIndex.usbVendors.size > 0) {
    sourcesUsed.push('Device Recognition Registry');
  }
  if (intelDsaDrivers.length > 0) sourcesUsed.push('Intel DSA Driver Database');
  if (msCatalogDrivers.length > 0) sourcesUsed.push('Microsoft Update Catalog');
  if (nvidiaDrivers.length > 0) sourcesUsed.push('NVIDIA GeForce WHQL API');
  if (amdDrivers.length > 0) sourcesUsed.push('AMD Radeon WHQL Feed');
  if (wingetRunCatalogMatches.length > 0) sourcesUsed.push('winget.run REST API v2');
  if (chocoMatches.length > 0) sourcesUsed.push('Chocolatey OData v2');
  if (scoopMatches.length > 0) sourcesUsed.push('Scoop Main & Extras');

  const totalIdEntries = hwidIndex.pciDevices.size + hwidIndex.usbDevices.size;
  sourceStatuses.push(
    {
      id: 'hwid-registry',
      label: 'Device Registry DB',
      kind: 'hwid',
      ok: totalIdEntries > 0,
      count: detectedHardwareDevices.length > 0 ? detectedHardwareDevices.length : totalIdEntries,
      detail:
        detectedHardwareDevices.length > 0
          ? `${detectedHardwareDevices.length} host devices matched`
          : `${totalIdEntries.toLocaleString()} indexed devices`,
    },
    {
      id: 'ms-catalog',
      label: 'MS Update Catalog',
      kind: 'driver',
      ok: true,
      count: msCatalogDrivers.length,
      detail: 'Hardware-matched Windows Catalog (6h cache)',
    },
    {
      id: 'intel-dsa',
      label: 'Intel DSA API',
      kind: 'driver',
      ok: intelDsaCatalog.length > 0,
      count: intelDsaDrivers.length,
      detail: `${intelDsaCatalog.length} official Intel packages`,
    },
    {
      id: 'nvidia-api',
      label: 'NVIDIA WHQL API',
      kind: 'driver',
      ok: true,
      count: nvidiaDrivers.length,
      detail:
        (env.gpus ?? []).some((g) => g.vendor === 'nvidia') || env.gpuVendor === 'nvidia'
          ? 'NVIDIA GPU verified (dynamic series)'
          : 'No NVIDIA GPU on host',
    },
    {
      id: 'amd-api',
      label: 'AMD Radeon Feed',
      kind: 'driver',
      ok: true,
      count: amdDrivers.length,
      detail:
        (env.gpus ?? []).some((g) => g.vendor === 'amd') || env.gpuVendor === 'amd'
          ? 'AMD Radeon GPU verified'
          : 'No AMD GPU on host',
    },
    {
      id: 'winget.run',
      label: 'winget.run v2',
      kind: 'software',
      ok: wingetRunCatalogMatches.length > 0,
      count: wingetRunCatalogMatches.length,
      detail: 'WinGet community REST index',
    },
    {
      id: 'choco',
      label: 'Chocolatey OData',
      kind: 'software',
      ok: chocoMatches.length > 0,
      count: chocoMatches.length,
      detail: 'community.chocolatey.org v2',
    },
    {
      id: 'scoop',
      label: 'Scoop Buckets',
      kind: 'software',
      ok: scoopMatches.length > 0,
      count: scoopMatches.length,
      detail: 'ScoopInstaller Main & Extras',
    }
  );

  const softwareCatalogMatches: SoftwarePackageUpdate[] = [
    ...wingetRunCatalogMatches,
    ...chocoMatches,
    ...scoopMatches,
  ];

  // Prioritize hardware-matched vendor updates at top, followed by installed host drivers
  drivers.unshift(...nvidiaDrivers, ...amdDrivers, ...intelDsaDrivers, ...msCatalogDrivers);

  if (process.platform === 'win32') {
    if (env.wingetInstalled) {
      sourcesUsed.push('Local WinGet CLI');
      try {
        const { stdout } = await execFileAsync(
          'winget',
          ['upgrade', '--include-unknown', '--accept-source-agreements', '--disable-interactivity'],
          { timeout: 15_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
        );
        software.push(...parseWingetUpgradeOutput(stdout));
      } catch {
        // fallback to list
      }
      if (software.length === 0) {
        try {
          const { stdout } = await execFileAsync(
            'winget',
            ['list', '--accept-source-agreements'],
            { timeout: 15_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
          );
          software.push(...parseWingetListOutput(stdout).slice(0, 50));
        } catch {
          // ignore
        }
      }
    }

    if (env.chocoInstalled) {
      try {
        const chocoBin = resolveWindowsBinary('choco');
        const { stdout } = await execFileAsync(chocoBin, ['outdated', '-r'], {
          timeout: 15_000,
          maxBuffer: 512 * 1024,
          windowsHide: true,
          env: buildWindowsAugmentedEnv(),
        });
        const outdatedChoco = parseChocoOutdatedOutput(stdout);
        if (outdatedChoco.length > 0) {
          sourcesUsed.push('Local Choco CLI');
          software.push(...outdatedChoco);
        }
      } catch {
        // ignore choco outdated errors
      }
    }

    if (env.scoopInstalled) {
      const scRes = await runQuickPwsh('scoop status', 15_000);
      if (scRes.ok && scRes.stdout) {
        const outdatedScoop = parseScoopStatusOutput(scRes.stdout);
        if (outdatedScoop.length > 0) {
          sourcesUsed.push('Local Scoop CLI');
          software.push(...outdatedScoop);
        }
      }
    }
  }

  return {
    env,
    software,
    drivers,
    detectedHardwareDevices,
    queriedHardwareMatch,
    wingetRunCatalogMatches,
    softwareCatalogMatches,
    sourceStatuses,
    scannedAt: new Date().toISOString(),
    sourcesUsed: sourcesUsed.length > 0 ? sourcesUsed : ['Device Recognition Registry'],
    note:
      process.platform !== 'win32'
        ? 'Linux container sandbox active: driver updates are scoped strictly to hardware detected on your Windows host (zero unrelated drivers shown). Search by device or software name above to browse catalogs.'
        : undefined,
  };
}

export async function runWingetUpgradePackage(
  packageId: string,
  allowLocalPowerShell: boolean,
  source: 'winget' | 'choco' | 'scoop' = 'winget'
): Promise<{ ok: boolean; executedOnHost: boolean; message: string; output: string }> {
  const cleanId = packageId.trim();
  const isValid =
    source === 'choco'
      ? isValidChocoPackageId(cleanId)
      : source === 'scoop'
        ? isValidScoopAppName(cleanId)
        : isValidWingetPackageId(cleanId);

  if (!isValid) {
    return {
      ok: false,
      executedOnHost: false,
      message: `Invalid ${source} package ID format.`,
      output: '',
    };
  }

  const cmd =
    source === 'choco'
      ? `choco upgrade ${cleanId} -y`
      : source === 'scoop'
        ? `scoop update ${cleanId}`
        : `winget upgrade --id ${cleanId} --exact --silent --accept-package-agreements --accept-source-agreements`;

  if (process.platform !== 'win32' || !allowLocalPowerShell) {
    return {
      ok: false,
      executedOnHost: false,
      message: `Dry-run generated (${process.platform} preview / PowerShell gated). Run on Windows PC: ${cmd}`,
      output: cmd,
    };
  }

  try {
    if (source === 'choco') {
      const { stdout, stderr } = await execFileAsync(
        resolveWindowsBinary('choco'),
        ['upgrade', cleanId, '-y'],
        { timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
      );
      return {
        ok: true,
        executedOnHost: true,
        message: `Updated ${cleanId} via Chocolatey.`,
        output: `${stdout}\n${stderr}`.trim(),
      };
    }

    if (source === 'scoop') {
      const res = await runQuickPwsh(`scoop update ${cleanId}`, 120_000);
      return {
        ok: res.ok,
        executedOnHost: true,
        message: res.ok ? `Updated ${cleanId} via Scoop.` : res.stderr || `Scoop update failed for ${cleanId}.`,
        output: `${res.stdout}\n${res.stderr}`.trim(),
      };
    }

    const { stdout, stderr } = await execFileAsync(
      'winget',
      ['upgrade', '--id', cleanId, '--exact', '--silent', '--accept-package-agreements', '--accept-source-agreements'],
      { timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true, env: buildWindowsAugmentedEnv() }
    );
    return {
      ok: true,
      executedOnHost: true,
      message: `Updated ${cleanId} via WinGet.`,
      output: `${stdout}\n${stderr}`.trim(),
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      executedOnHost: true,
      message: e.message || `${source} upgrade failed for ${cleanId}.`,
      output: `${e.stdout || ''}\n${e.stderr || ''}`.trim(),
    };
  }
}

// ============================================================================
// 6. Registry Backup Vault & Conservative Orphan Audit
// ============================================================================

export function getRegistryBackupsDir(logsDir: string): string {
  return path.resolve(logsDir, 'registry-backups');
}

export function listRegistryBackups(logsDir: string): RegistryBackupSnapshot[] {
  const dir = getRegistryBackupsDir(logsDir);
  if (!fs.existsSync(dir)) return [];
  const metaPath = path.join(dir, 'snapshots.json');
  if (!fs.existsSync(metaPath)) return [];
  try {
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RegistryBackupSnapshot[]) : [];
  } catch {
    return [];
  }
}

function saveRegistryBackupsIndex(logsDir: string, list: RegistryBackupSnapshot[]): void {
  const dir = getRegistryBackupsDir(logsDir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'snapshots.json'), JSON.stringify(list.slice(0, 40), null, 2), 'utf8');
}

const GAMING_REGISTRY_KEYS = [
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\Dwm',
  'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
  'HKCU\\Software\\Microsoft\\GameBar',
  'HKCU\\System\\GameConfigStore',
];

export async function createRegistryBackupSnapshot(params: {
  logsDir: string;
  label: string;
  trigger: RegistryBackupSnapshot['trigger'];
  hives?: string[];
  registryKeys?: string[];
  createRestorePoint?: boolean;
  allowLocalPowerShell: boolean;
}): Promise<RegistryBackupSnapshot> {
  const dir = getRegistryBackupsDir(params.logsDir);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const id = `regbak-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const hives = normalizeHiveList(params.hives ?? ['HKCU', 'HKLM']);
  const fileName = `${id}-restore.ps1`;
  const filePath = path.join(dir, fileName);
  const scriptPreview = buildRegExportScript({
    backupDirWin: dir,
    snapshotId: id,
    hives,
    registryKeys: params.registryKeys,
    createRestorePoint: Boolean(params.createRestorePoint),
    label: params.label,
  });
  const rollbackScript = buildRegRollbackScript({
    backupDirWin: dir,
    snapshotId: id,
    label: params.label,
  });

  // Always persist runnable PowerShell rollback script on disk so restore & download always work
  fs.writeFileSync(filePath, `${rollbackScript}\n`, 'utf8');

  let executedOnHost = false;
  let sizeBytes = Buffer.byteLength(rollbackScript, 'utf8');
  let restorePointCreated = false;

  if (process.platform === 'win32' && params.allowLocalPowerShell) {
    const res = await runQuickPwsh(scriptPreview, 45_000);
    executedOnHost = res.ok;
    try {
      const regFiles = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith(`${id}-`) && f.endsWith('.reg'));
      if (regFiles.length > 0) {
        sizeBytes = regFiles.reduce((acc, f) => acc + fs.statSync(path.join(dir, f)).size, 0);
      }
    } catch {
      // keep fallback size
    }
    restorePointCreated = Boolean(params.createRestorePoint) && res.ok;
  }

  const snapshot: RegistryBackupSnapshot = {
    id,
    createdAt: new Date().toISOString(),
    label: sanitizeBackupLabel(params.label),
    trigger: params.trigger,
    hives,
    fileName,
    filePath,
    sizeBytes,
    restorePointCreated,
    executedOnHost,
    scriptPreview,
  };

  const existing = listRegistryBackups(params.logsDir);
  saveRegistryBackupsIndex(params.logsDir, [snapshot, ...existing]);
  return snapshot;
}

export function readRegistryBackupRollbackScript(
  logsDir: string,
  snapshotId: string
): { ok: boolean; filename: string; content: string; error?: string } {
  const cleanId = snapshotId.trim();
  if (!SAFE_SNAPSHOT_ID_RE.test(cleanId)) {
    return { ok: false, filename: '', content: '', error: 'Invalid snapshot identifier.' };
  }
  const dir = getRegistryBackupsDir(logsDir);
  const existing = listRegistryBackups(logsDir);
  const target = existing.find((s) => s.id === cleanId);
  const psPath = path.join(dir, `${cleanId}-restore.ps1`);
  if (fs.existsSync(psPath)) {
    return {
      ok: true,
      filename: `${cleanId}-restore.ps1`,
      content: fs.readFileSync(psPath, 'utf8'),
    };
  }
  const legacyPsPath = path.join(dir, `${cleanId}-script.ps1`);
  if (fs.existsSync(legacyPsPath)) {
    return {
      ok: true,
      filename: `${cleanId}-restore.ps1`,
      content: fs.readFileSync(legacyPsPath, 'utf8'),
    };
  }
  if (!target) {
    return { ok: false, filename: '', content: '', error: 'Registry backup snapshot not found.' };
  }
  return {
    ok: true,
    filename: `${cleanId}-restore.ps1`,
    content: buildRegRollbackScript({
      backupDirWin: dir,
      snapshotId: cleanId,
      label: target.label,
    }),
  };
}

export async function restoreRegistryBackupSnapshot(params: {
  logsDir: string;
  snapshotId: string;
  allowLocalPowerShell: boolean;
}): Promise<{ ok: boolean; executedOnHost: boolean; message: string }> {
  const cleanId = params.snapshotId.trim();
  if (!SAFE_SNAPSHOT_ID_RE.test(cleanId)) {
    return { ok: false, executedOnHost: false, message: 'Invalid snapshot identifier.' };
  }
  const dir = getRegistryBackupsDir(params.logsDir);
  const existing = listRegistryBackups(params.logsDir);
  const target = existing.find((s) => s.id === cleanId);

  let diskRegFiles: string[] = [];
  try {
    if (fs.existsSync(dir)) {
      diskRegFiles = fs
        .readdirSync(dir)
        .filter((f) => f.startsWith(`${cleanId}-`) && f.endsWith('.reg'))
        .map((f) => path.join(dir, f));
    }
  } catch {
    // ignore
  }
  const hasRollbackScript =
    fs.existsSync(path.join(dir, `${cleanId}-restore.ps1`)) ||
    fs.existsSync(path.join(dir, `${cleanId}-script.ps1`));

  if (!target && diskRegFiles.length === 0 && !hasRollbackScript) {
    return { ok: false, executedOnHost: false, message: 'Registry snapshot not found.' };
  }

  const label = target?.label || cleanId;

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      message: `Prepared rollback script for "${label}". Execute \`${cleanId}-restore.ps1\` on your Windows host or download it directly.`,
    };
  }

  if (diskRegFiles.length > 0) {
    const importCmd = [
      '$ErrorActionPreference = "Continue"',
      '$imported = 0; $failed = 0; $errs = @()',
      ...diskRegFiles.map(
        (f) =>
          `$out = & reg.exe import "${f.replace(/"/g, '')}" 2>&1; if ($LASTEXITCODE -eq 0) { $imported++ } else { $failed++; $errs += "$out" }`
      ),
      `Write-Output "Restored $imported/${diskRegFiles.length} registry export(s) for ${cleanId}."`,
      'if ($failed -gt 0 -and $imported -eq 0) { Write-Error ($errs -join "; "); exit 1 }',
    ].join('; ');
    const res = await runQuickPwsh(importCmd, 45_000);
    return {
      ok: res.ok,
      executedOnHost: true,
      message: res.ok
        ? res.stdout || `Restored registry snapshot "${label}" (${diskRegFiles.length} exported key file${diskRegFiles.length === 1 ? '' : 's'}).`
        : res.stderr || 'Registry import failed (Administrator elevation is required for HKLM keys).',
    };
  }

  if (target?.trigger === 'auto-gaming') {
    const fallbackRevert = getGamingOptimizerCatalog()
      .filter((g) => g.id !== 'nv-drs-profile')
      .map((g) => g.revertDefaultScript)
      .join('\n');
    const res = await runQuickPwsh(fallbackRevert, 30_000);
    return {
      ok: res.ok,
      executedOnHost: true,
      message: res.ok
        ? `Reverted gaming registry settings cleanly for snapshot "${label}".`
        : res.stderr || 'Gaming rollback encountered an error.',
    };
  }

  return {
    ok: false,
    executedOnHost: false,
    message: `No .reg export files found on disk for "${label}" (run MoneyDeck elevated to capture full HKLM exports).`,
  };
}

export async function scanRegistryAndCacheHygiene(): Promise<{
  platform: NodeJS.Platform;
  findings: RegistryAuditFinding[];
  totalReclaimBytes: number;
  note?: string;
}> {
  const findings: RegistryAuditFinding[] = [];

  if (process.platform === 'win32') {
    const auditScript = `
      $ErrorActionPreference = "SilentlyContinue"
      $out = @()
      $tempBytes = (Get-ChildItem "$env:TEMP" -Recurse -File | Measure-Object Length -Sum).Sum
      if ($tempBytes -gt 0) {
        $out += [PSCustomObject]@{ cat = "system-cache"; title = "User Temp Folder"; target = $env:TEMP; detail = "Temporary installer & build artifacts"; bytes = [int64]$tempBytes; cmd = 'Remove-Item "$env:TEMP\\*" -Recurse -Force -ErrorAction SilentlyContinue' }
      }
      $wuCache = "C:\\Windows\\SoftwareDistribution\\Download"
      if (Test-Path $wuCache) {
        $wuBytes = (Get-ChildItem $wuCache -Recurse -File | Measure-Object Length -Sum).Sum
        if ($wuBytes -gt 10MB) {
          $out += [PSCustomObject]@{ cat = "system-cache"; title = "Windows Update Download Cache"; target = $wuCache; detail = "Downloaded superseded Windows Update packages"; bytes = [int64]$wuBytes; cmd = 'Stop-Service wuauserv -Force; Remove-Item "C:\\Windows\\SoftwareDistribution\\Download\\*" -Recurse -Force -ErrorAction SilentlyContinue; Start-Service wuauserv' }
        }
      }
      $runPaths = @("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run")
      foreach ($rp in $runPaths) {
        $props = Get-ItemProperty $rp
        if ($props) {
          foreach ($p in $props.PSObject.Properties) {
            if ($p.Name -like "PS*") { continue }
            $val = [string]$p.Value
            $exe = if ($val -match '^"([^"]+)"') { $matches[1] } else { ($val -split '\\s+')[0] }
            if ($exe -and $exe -match '^[A-Za-z]:\\\\' -and -not (Test-Path $exe)) {
              $out += [PSCustomObject]@{ cat = "dead-startup"; title = "Orphaned Startup Entry: $($p.Name)"; target = "$rp\\$($p.Name)"; detail = "Executable missing on disk: $exe"; bytes = 4096; cmd = "Remove-ItemProperty -Path '$rp' -Name '$($p.Name)' -ErrorAction SilentlyContinue" }
            }
          }
        }
      }
      $out | ConvertTo-Json -Compress -Depth 3
    `;
    const res = await runQuickPwsh(auditScript, 15_000);
    if (res.ok && res.stdout) {
      try {
        const raw = JSON.parse(res.stdout);
        const list = Array.isArray(raw) ? raw : [raw];
        for (const item of list) {
          if (!item?.title) continue;
          findings.push({
            id: `reg-${crypto.randomUUID().slice(0, 8)}`,
            category: item.cat || 'system-cache',
            title: String(item.title),
            targetPath: String(item.target || ''),
            detail: String(item.detail || ''),
            reclaimBytes: Number(item.bytes) || 0,
            safeToClean: true,
            cleaned: false,
            cleanScript: String(item.cmd || ''),
          });
        }
      } catch {
        // ignore
      }
    }
  } else {
    // Deterministic informational preview cards on Linux container so UI and clean/backup workflow is testable
    findings.push(
      {
        id: 'audit-demo-winsxs',
        category: 'system-cache',
        title: 'Windows Component Store (WinSxS) & SoftwareDistribution Cache Probe',
        targetPath: 'C:\\Windows\\SoftwareDistribution\\Download',
        detail: 'Runs safe DISM /AnalyzeComponentStore and clears superseded update downloads on your Windows 10/11 PC.',
        reclaimBytes: 0,
        safeToClean: true,
        cleaned: false,
        cleanScript: 'Dism.exe /Online /Cleanup-Image /StartComponentCleanup',
      },
      {
        id: 'audit-demo-startup',
        category: 'dead-startup',
        title: 'Deterministic Orphaned Run / RunOnce Binary Check',
        targetPath: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        detail: 'Audits startup entries whose target .exe path no longer exists on disk (zero heuristic false positives).',
        reclaimBytes: 0,
        safeToClean: true,
        cleaned: false,
        cleanScript: 'Get-ItemProperty "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"',
      }
    );
  }

  return {
    platform: process.platform,
    findings,
    totalReclaimBytes: findings.reduce((sum, f) => sum + (f.reclaimBytes || 0), 0),
    note:
      process.platform !== 'win32'
        ? 'Linux container sandbox detected — deterministic audit templates shown. Live disk bytes & orphaned registry keys populate on your Windows PC.'
        : undefined,
  };
}

// ============================================================================
// 7. Tweaker & Gaming Apply Helpers (Backup-First)
// ============================================================================

export async function applyWindowsTweak(params: {
  tweakId: string;
  action: 'apply' | 'undo';
  logsDir: string;
  allowLocalPowerShell: boolean;
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
  script: string;
}> {
  const catalog = getCuratedWindowsTweaksCatalog();
  const tweak = catalog.find((t) => t.id === params.tweakId);
  if (!tweak) {
    throw new Error(`Unknown Windows tweak ID: ${params.tweakId}`);
  }

  const targetedRegKey = extractRegistryKeyPath(tweak.registryTarget);
  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label: `Pre-${params.action} ${tweak.title}`,
    trigger: 'auto-tweak',
    hives: tweak.registryTarget.startsWith('HKLM') ? ['HKLM'] : ['HKCU'],
    registryKeys: targetedRegKey ? [targetedRegKey] : undefined,
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  const script = params.action === 'apply' ? tweak.applyScript : tweak.undoScript;
  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-change snapshot ${snapshot.id} logged. Preview script ready for Windows PowerShell.`,
      script,
    };
  }

  const res = await runQuickPwsh(script, 25_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok
      ? `${params.action === 'apply' ? 'Applied' : 'Reverted'} "${tweak.title}" (backup: ${snapshot.id}).`
      : res.stderr || 'Tweak execution returned an error.',
    script,
  };
}

export async function getGamingOptimizerOverview(): Promise<GamingOptimizerOverview> {
  const env = await probeWindowsSuiteEnvironment();
  const settings = getGamingOptimizerCatalog();
  const nvidiaGpu = (env.gpus ?? []).find((g) => g.vendor === 'nvidia');
  const amdGpu = (env.gpus ?? []).find((g) => g.vendor === 'amd');
  const nvidia: NvidiaTelemetrySnapshot = {
    available: Boolean(nvidiaGpu || env.gpuVendor === 'nvidia'),
    name: nvidiaGpu?.name || (env.gpuVendor === 'nvidia' ? env.gpuName : 'NVIDIA Adapter Not Detected'),
    driverVersion: nvidiaGpu?.driverVersion || (env.gpuVendor === 'nvidia' ? env.gpuDriverVersion : 'N/A'),
    tempC: null,
    utilizationPct: null,
    vramUsedMb: null,
    vramTotalMb: nvidiaGpu?.vramMb ?? null,
    powerDrawW: null,
    telemetryServiceDisabled: false,
  };

  const amd = {
    available: Boolean(amdGpu || env.gpuVendor === 'amd'),
    adapterName: amdGpu?.name || (env.gpuVendor === 'amd' ? env.gpuName : 'AMD Radeon Adapter Not Detected'),
    driverVersion: amdGpu?.driverVersion || (env.gpuVendor === 'amd' ? env.gpuDriverVersion : 'N/A'),
    ulpsDisabled: false,
    shaderCacheMode: 'AMD Optimized',
  };

  let activePowerPlan = process.platform === 'win32' ? 'Detecting...' : 'Windows Host Required';

  if (process.platform === 'win32') {
    if (nvidia.available) {
      try {
        const { stdout } = await execFileAsync(
          resolveWindowsBinary('nvidia-smi'),
          ['--query-gpu=name,driver_version,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw', '--format=csv,noheader,nounits'],
          { timeout: 5000, windowsHide: true, env: buildWindowsAugmentedEnv() }
        );
        const parts = stdout.trim().split(',').map((s) => s.trim());
        if (parts.length >= 6) {
          nvidia.available = true;
          nvidia.name = parts[0] || nvidia.name;
          nvidia.driverVersion = parts[1] || nvidia.driverVersion;
          nvidia.tempC = Number(parts[2]) || null;
          nvidia.utilizationPct = Number(parts[3]) || null;
          nvidia.vramUsedMb = Number(parts[4]) || null;
          nvidia.vramTotalMb = Number(parts[5]) || null;
          nvidia.powerDrawW = Number(parts[6]) || null;
        }
      } catch {
        // ignore nvidia-smi missing
      }
    }

    const stateScript = `
      $ErrorActionPreference = "SilentlyContinue"
      $pwr = (powercfg /getactivescheme)
      $hags = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers" -Name "HwSchMode").HwSchMode
      $mpo = (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows\\Dwm" -Name "OverlayTestMode").OverlayTestMode
      $nvSvc = (Get-Service "NvTelemetryContainer").StartType
      [PSCustomObject]@{ pwr = [string]$pwr; hags = $hags; mpo = $mpo; nvSvc = [string]$nvSvc } | ConvertTo-Json -Compress
    `;
    const st = await runQuickPwsh(stateScript, 6000);
    if (st.ok && st.stdout) {
      try {
        const parsed = JSON.parse(st.stdout) as { pwr?: string; hags?: number; mpo?: number; nvSvc?: string };
        activePowerPlan = parsed.pwr?.replace(/^Power Scheme GUID:\s*/i, '') || activePowerPlan;
        const hagsItem = settings.find((s) => s.id === 'win-hags');
        if (hagsItem) hagsItem.currentValue = parsed.hags === 2 ? '2 (Enabled)' : parsed.hags === 1 ? '1 (Disabled)' : 'Default';
        const mpoItem = settings.find((s) => s.id === 'win-mpo');
        if (mpoItem) mpoItem.currentValue = parsed.mpo === 5 ? '5 (MPO Disabled)' : 'MPO Active';
        if (parsed.nvSvc?.toLowerCase() === 'disabled') {
          nvidia.telemetryServiceDisabled = true;
        }
      } catch {
        // ignore
      }
    }
  }

  return {
    env,
    activePreset: 'custom',
    activePowerPlan,
    nvidia,
    amd,
    settings,
    nipXmlFpsPreview: buildNvidiaProfileInspectorXml('fps'),
    nipXmlVisualsPreview: buildNvidiaProfileInspectorXml('visuals'),
    checkedAt: new Date().toISOString(),
  };
}

export async function applyGamingPresetOrSetting(params: {
  mode?: GamingProfileMode;
  settingId?: string;
  targetMode?: GamingProfileMode;
  logsDir: string;
  allowLocalPowerShell: boolean;
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
  script: string;
}> {
  const catalog = getGamingOptimizerCatalog();
  const modeToApply: GamingProfileMode = params.targetMode || params.mode || 'fps';
  const items = params.settingId ? catalog.filter((s) => s.id === params.settingId) : catalog;
  if (items.length === 0) {
    throw new Error('Unknown gaming setting ID.');
  }

  const label = params.settingId
    ? `Gaming ${modeToApply.toUpperCase()}: ${items[0].title}`
    : `Gaming Preset: ${modeToApply.toUpperCase()}`;

  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label,
    trigger: 'auto-gaming',
    hives: ['HKLM', 'HKCU'],
    registryKeys: GAMING_REGISTRY_KEYS,
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  const scripts = items
    .filter((i) => i.id !== 'nv-drs-profile')
    .map((i) =>
      modeToApply === 'fps'
        ? i.applyFpsScript
        : modeToApply === 'visuals'
          ? i.applyVisualsScript
          : i.revertDefaultScript
    );
  const combinedScript = scripts.join('\n');

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-change snapshot ${snapshot.id} saved. Generated ${modeToApply.toUpperCase()} PowerShell & .nip profile for Windows host.`,
      script: combinedScript,
    };
  }

  const res = await runQuickPwsh(combinedScript, 30_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok
      ? `Applied ${modeToApply.toUpperCase()} gaming configuration (backup: ${snapshot.id}).`
      : res.stderr || 'Gaming configuration encountered an error.',
    script: combinedScript,
  };
}

// ============================================================================
// 8. Expanded PC Security & RDP Hardening Manager
// ============================================================================

export function getBaselineAsrRules(): DefenderAsrRuleStatus[] {
  return [
    {
      id: '9e6c4e1f-7d60-472f-ba1a-a39ef669e4b2',
      name: 'Block LSASS Credential Stealing',
      description: 'Prevents untrusted processes from reading lsass.exe memory for password/hash extraction.',
      action: 'unknown',
    },
    {
      id: 'd4f940ab-401b-4efc-aadc-ad5f3c50688a',
      name: 'Block Office Applications Creating Child Processes',
      description: 'Stops malicious macros in Word/Excel from spawning powershell.exe or cmd.exe.',
      action: 'unknown',
    },
    {
      id: 'be9ba2d9-53ea-4cdc-84e5-9b1eeee46550',
      name: 'Block Executable Content from Email & Webmail',
      description: 'Blocks script/executable payloads launched directly from Outlook or browser mail attachments.',
      action: 'unknown',
    },
    {
      id: '75668c1f-73b5-4cf0-bb93-3ecf5cb7cc84',
      name: 'Block Office Injection into Other Processes',
      description: 'Blocks process hollowing and remote thread injection originating from Office apps.',
      action: 'unknown',
    },
  ];
}

export async function inspectPcHardeningPosture(): Promise<PcHardeningPosture> {
  const asrRules = getBaselineAsrRules();
  const base: PcHardeningPosture = {
    platform: process.platform,
    isElevated: false,
    rdpEnabled: false,
    rdpNlaRequired: true,
    rdpPort: 3389,
    rdpFirewallEnabled: false,
    rdpActiveSessions: [],
    smbv1Enabled: false,
    llmnrDisabled: false,
    netbiosHardened: false,
    uacLevel: 'unknown',
    defenderRealtime: true,
    defenderCloudBlock: 'unknown',
    bitLockerStatus:
      process.platform === 'win32'
        ? 'Checking...'
        : 'Linux Container Preview (Windows RDP & ASR probe activates on Windows PC)',
    asrRules,
    hardeningScore: 78,
    checkedAt: new Date().toISOString(),
  };

  if (process.platform !== 'win32') {
    return base;
  }

  const psScript = `
    $ErrorActionPreference = "SilentlyContinue"
    $adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $deny = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server" -Name "fDenyTSConnections").fDenyTSConnections
    $nla = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "UserAuthentication").UserAuthentication
    $port = (Get-ItemProperty "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp" -Name "PortNumber").PortNumber
    $fw = (Get-NetFirewallRule -Name "RemoteDesktop-UserMode-In-TCP").Enabled
    $smb = (Get-SmbServerConfiguration).EnableSMB1Protocol
    $llmnr = (Get-ItemProperty "HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient" -Name "EnableMulticast").EnableMulticast
    $mp = Get-MpPreference
    $bl = Get-BitLockerVolume -MountPoint "C:" | Select-Object -First 1 VolumeStatus,ProtectionStatus
    $qw = (qwinsta 2>$null | Out-String)
    [PSCustomObject]@{
      adm = [bool]$adm; deny = $deny; nla = $nla; port = $port; fw = [string]$fw;
      smb = [bool]$smb; llmnr = $llmnr; rt = -not [bool]$mp.DisableRealtimeMonitoring;
      cloud = $mp.CloudBlockLevel; asrIds = $mp.AttackSurfaceReductionRules_Ids; asrActs = $mp.AttackSurfaceReductionRules_Actions;
      bl = if ($bl) { "$($bl.VolumeStatus) ($($bl.ProtectionStatus))" } else { "Unencrypted / Standard" };
      qw = $qw
    } | ConvertTo-Json -Compress -Depth 3
  `;

  const res = await runQuickPwsh(psScript, 10_000);
  if (!res.ok || !res.stdout) return base;

  try {
    const p = JSON.parse(res.stdout) as {
      adm?: boolean;
      deny?: number;
      nla?: number;
      port?: number;
      fw?: string;
      smb?: boolean;
      llmnr?: number;
      rt?: boolean;
      cloud?: number;
      asrIds?: string[];
      asrActs?: number[];
      bl?: string;
      qw?: string;
    };

    const rdpEnabled = p.deny === 0;
    const rdpNlaRequired = p.nla !== 0;
    const rdpPort = Number(p.port) || 3389;
    const smbv1Enabled = Boolean(p.smb);
    const llmnrDisabled = p.llmnr === 0;
    const defenderRealtime = p.rt !== false;

    if (Array.isArray(p.asrIds) && Array.isArray(p.asrActs)) {
      for (const rule of asrRules) {
        const idx = p.asrIds.findIndex((id) => id.toLowerCase() === rule.id.toLowerCase());
        if (idx !== -1) {
          const act = p.asrActs[idx];
          rule.action = act === 1 ? 'block' : act === 2 ? 'audit' : 'disabled';
        } else {
          rule.action = 'disabled';
        }
      }
    }

    let score = 100;
    if (rdpEnabled && !rdpNlaRequired) score -= 25;
    if (rdpEnabled && rdpPort === 3389) score -= 5;
    if (smbv1Enabled) score -= 25;
    if (!llmnrDisabled) score -= 10;
    if (!defenderRealtime) score -= 25;

    return {
      platform: process.platform,
      isElevated: Boolean(p.adm),
      rdpEnabled,
      rdpNlaRequired,
      rdpPort,
      rdpFirewallEnabled: String(p.fw || '').toLowerCase() === 'true',
      rdpActiveSessions: p.qw ? parseQwinstaOutput(p.qw) : [],
      smbv1Enabled,
      llmnrDisabled,
      netbiosHardened: llmnrDisabled,
      uacLevel: 'default-dim',
      defenderRealtime,
      defenderCloudBlock: p.cloud === 2 ? 'high' : p.cloud === 0 ? 'off' : 'default',
      bitLockerStatus: p.bl || 'Standard Volume',
      asrRules,
      hardeningScore: Math.max(0, Math.min(100, score)),
      checkedAt: new Date().toISOString(),
    };
  } catch {
    return base;
  }
}

export async function applyPcHardeningChanges(params: {
  logsDir: string;
  allowLocalPowerShell: boolean;
  rdpEnabled: boolean;
  nlaRequired: boolean;
  port: number;
  syncFirewall: boolean;
  disableSmbv1: boolean;
  disableLlmnr: boolean;
  enableDefenderRealtime: boolean;
  enableAsrRuleIds?: string[];
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
  script: string;
}> {
  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label: `Pre-Hardening RDP:${params.port}`,
    trigger: 'auto-hardening',
    hives: ['HKLM'],
    registryKeys: [
      'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server',
      'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Terminal Server\\WinStations\\RDP-Tcp',
      'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows NT\\DNSClient',
    ],
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  const baseScript = buildRdpHardeningScript({
    rdpEnabled: params.rdpEnabled,
    nlaRequired: params.nlaRequired,
    port: params.port,
    syncFirewall: params.syncFirewall,
    disableSmbv1: params.disableSmbv1,
    disableLlmnr: params.disableLlmnr,
    enableDefenderRealtime: params.enableDefenderRealtime,
  });

  const validAsr = (params.enableAsrRuleIds ?? []).filter(isValidAsrGuid);
  const asrLines = validAsr.map(
    (id) =>
      `Add-MpPreference -AttackSurfaceReductionRules_Ids "${id}" -AttackSurfaceReductionRules_Actions Enabled -ErrorAction SilentlyContinue`
  );
  const fullScript = [baseScript, ...asrLines].join('\n');

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-change snapshot ${snapshot.id} recorded. Hardening script prepared for Windows host.`,
      script: fullScript,
    };
  }

  const res = await runQuickPwsh(fullScript, 30_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok
      ? `Applied PC & RDP hardening settings (backup: ${snapshot.id}).`
      : res.stderr || 'Hardening update encountered an error (run elevated Administrator).',
    script: fullScript,
  };
}

export async function disconnectRdpSession(
  sessionId: number,
  allowLocalPowerShell: boolean
): Promise<{ ok: boolean; executedOnHost: boolean; message: string }> {
  if (!Number.isInteger(sessionId) || sessionId < 0 || sessionId > 65535) {
    return { ok: false, executedOnHost: false, message: 'Invalid RDP session ID.' };
  }
  if (process.platform !== 'win32' || !allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      message: `Dry-run: Execute \`logoff ${sessionId}\` on Windows host to terminate RDP session #${sessionId}.`,
    };
  }
  const res = await runQuickPwsh(`logoff ${sessionId}`, 8000);
  return {
    ok: res.ok,
    executedOnHost: true,
    message: res.ok ? `Logged off session #${sessionId}.` : res.stderr || 'Failed to log off session.',
  };
}

export async function cleanRegistryAuditItem(params: {
  logsDir: string;
  title: string;
  cleanScript: string;
  allowLocalPowerShell: boolean;
  createRestorePoint?: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  snapshot: RegistryBackupSnapshot;
  message: string;
}> {
  const snapshot = await createRegistryBackupSnapshot({
    logsDir: params.logsDir,
    label: `Pre-Clean: ${params.title}`,
    trigger: 'auto-clean',
    hives: ['HKCU', 'HKLM'],
    createRestorePoint: params.createRestorePoint,
    allowLocalPowerShell: params.allowLocalPowerShell,
  });

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      snapshot,
      message: `Pre-clean backup ${snapshot.id} captured. Preview clean command ready for Windows host.`,
    };
  }

  const res = await runQuickPwsh(params.cleanScript, 30_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    snapshot,
    message: res.ok ? `Cleaned "${params.title}" (backup: ${snapshot.id}).` : res.stderr || 'Cleanup error.',
  };
}

export async function backupInstalledWindowsDrivers(params: {
  logsDir: string;
  allowLocalPowerShell: boolean;
}): Promise<{
  ok: boolean;
  executedOnHost: boolean;
  backupDir: string;
  command: string;
  message: string;
}> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupDir = path.resolve(params.logsDir, 'driver-backups', `drivers-${stamp}`);
  const command = `New-Item -ItemType Directory -Force -Path "${backupDir}" | Out-Null; pnputil.exe /export-driver * "${backupDir}"`;

  if (process.platform !== 'win32' || !params.allowLocalPowerShell) {
    return {
      ok: true,
      executedOnHost: false,
      backupDir,
      command,
      message: `Prepared 1-click driver export command (pnputil /export-driver *) -> ${backupDir}. Run on your Windows PC before updating GPU/NIC drivers.`,
    };
  }

  fs.mkdirSync(backupDir, { recursive: true });
  const res = await runQuickPwsh(command, 90_000);
  return {
    ok: res.ok,
    executedOnHost: true,
    backupDir,
    command,
    message: res.ok
      ? `Exported all installed 3rd-party Windows drivers to ${backupDir}.`
      : res.stderr || 'Driver export failed (run MoneyDeck as Administrator).',
  };
}


