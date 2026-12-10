import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildIisWebConfig,
  buildLocalIisSetupScript,
  buildLocalPcIisSetupMarkdown,
  buildNssmNodeServiceScript,
  buildUpgradeMoneyDeckScript,
} from '../lib/advancedSetupDoc.ts';
import { buildWindowsLauncherScript } from '../lib/policyEngine.ts';

export interface ZipEntry {
  name: string;
  data: Buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pure Node.js standard PKZIP (DEFLATE) archive builder.
 * Compatible with Windows Explorer, PowerShell Expand-Archive, 7-Zip, and unzip.
 */
export function createZipBuffer(entries: ZipEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) for clean deterministic archives
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const normalizedName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    const nameBuf = Buffer.from(normalizedName, 'utf8');
    const uncompressed = entry.data;
    const compressed = zlib.deflateRawSync(uncompressed, { level: 6 });
    const checksum = crc32(uncompressed);

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // Compression method: 8 = DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory signature
    centralHeader.writeUInt16LE(20, 4); // Version made by
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra length
    centralHeader.writeUInt16LE(0, 32); // Comment length
    centralHeader.writeUInt16LE(0, 34); // Disk start
    centralHeader.writeUInt16LE(0, 36); // Internal attrs
    centralHeader.writeUInt32LE(0, 38); // External attrs
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // Disk number
  eocd.writeUInt16LE(0, 6); // Disk with central dir
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDir, eocd]);
}

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.playwright-cli',
  '.aistudio',
  'aistudio',
  'logs',
  'backups',
  'tmp',
]);

const EXCLUDED_FILES = new Set([
  '.env',
  '.env.local',
  '.moneydeck-state.json',
  '.commanddeck-state.json',
  '.DS_Store',
  'Thumbs.db',
  'package-lock.json',
  'bun.lock',
]);

function walkCleanFiles(rootDir: string, currentDir: string, out: ZipEntry[]): void {
  const dirEntries = fs.readdirSync(currentDir, { withFileTypes: true });
  dirEntries.sort((a, b) => a.name.localeCompare(b.name));

  for (const dirent of dirEntries) {
    const fullPath = path.join(currentDir, dirent.name);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRS.has(dirent.name)) continue;
      walkCleanFiles(rootDir, fullPath, out);
    } else if (dirent.isFile()) {
      if (EXCLUDED_FILES.has(dirent.name)) continue;
      if (dirent.name.endsWith('.zip') || dirent.name.endsWith('.log')) continue;
      if (dirent.name.endsWith('.test.ts')) continue;
      if (relPath === 'MONEYDECK-IIS-LOCAL-SETUP.md') continue; // Written fresh below
      out.push({
        name: `MoneyDeck/${relPath}`,
        data: fs.readFileSync(fullPath),
      });
    }
  }
}

export function buildQuickInstallReadme(): string {
  return `MONEYDECK — CLEAN LOCAL WINDOWS PC + IIS INSTALL PACKAGE
========================================================

What is inside this clean archive:
- MoneyDeck/                                Clean source code (no node_modules, no secrets, no saved state)
- MoneyDeck/MONEYDECK-IIS-LOCAL-SETUP.md    Full step-by-step PC & Microsoft IIS manual
- MoneyDeck/iis-setup/web.config            IIS reverse-proxy config (with SSE unbuffered streaming)
- MoneyDeck/iis-setup/setup-local-iis.ps1   Creates loopback 127.0.0.1 IIS site + trusted HTTPS + hosts
- MoneyDeck/iis-setup/install-node-service.ps1  Installs Node.js Windows Service via NSSM (X:\\MD-Workspace)
- MoneyDeck/iis-setup/upgrade-moneydeck.ps1 In-place upgrade script (preserves .env & state, rebuilds & restarts)
- MoneyDeck/iis-setup/start-moneydeck.ps1   Manual local PowerShell launcher for quick testing

UPGRADING FROM A PREVIOUS INSTALL (NO EXTRA SOFTWARE NEEDED):
- No new Windows software or runtimes are needed (Node.js 22 LTS, PowerShell 7, IIS + URL Rewrite/ARR, NSSM stay the same).
- Copy the updated files into C:\\MoneyDeck (keep your existing .env and .moneydeck-state.json), then run:
    pwsh -NoProfile -ExecutionPolicy Bypass -File C:\\MoneyDeck\\iis-setup\\upgrade-moneydeck.ps1

FRESH 5-STEP INSTALL ON YOUR WINDOWS PC:
1. Extract the 'MoneyDeck' folder to C:\\MoneyDeck
2. Install prerequisites (Node.js 22 LTS from https://nodejs.org/ and PowerShell 7 from https://github.com/PowerShell/PowerShell/releases/latest, or if winget is available: winget install --id OpenJS.NodeJS.LTS -e && winget install --id Microsoft.PowerShell -e).
   Also install Microsoft URL Rewrite 2.1 and ARR 3.0 from iis.net.
3. Build MoneyDeck and configure C:\\MoneyDeck\\.env (set GEMINI_API_KEY and WORKSPACE_ROOT=X:\\MD-Workspace):
     cd C:\\MoneyDeck
     npm install
     npm run build
4. Configure local-only IIS + trusted HTTPS (127.0.0.1 only):
     pwsh -NoProfile -ExecutionPolicy Bypass -File C:\\MoneyDeck\\iis-setup\\setup-local-iis.ps1
     Copy-Item C:\\MoneyDeck\\iis-setup\\web.config C:\\inetpub\\moneydeck\\web.config -Force
5. Register and start the local Windows Service:
     pwsh -NoProfile -ExecutionPolicy Bypass -File C:\\MoneyDeck\\iis-setup\\install-node-service.ps1
   Then open https://moneydeck.local in your browser and set your local vault passphrase.
`;
}

export function collectCleanInstallEntries(projectRoot: string): ZipEntry[] {
  const entries: ZipEntry[] = [];
  walkCleanFiles(projectRoot, projectRoot, entries);

  // Add fresh local IIS manual & ready-to-run Windows setup scripts
  entries.push(
    {
      name: 'MoneyDeck/README-INSTALL.txt',
      data: Buffer.from(buildQuickInstallReadme(), 'utf8'),
    },
    {
      name: 'MoneyDeck/MONEYDECK-IIS-LOCAL-SETUP.md',
      data: Buffer.from(buildLocalPcIisSetupMarkdown(), 'utf8'),
    },
    {
      name: 'MoneyDeck/iis-setup/web.config',
      data: Buffer.from(buildIisWebConfig(3000), 'utf8'),
    },
    {
      name: 'MoneyDeck/iis-setup/setup-local-iis.ps1',
      data: Buffer.from(buildLocalIisSetupScript('C:\\inetpub\\moneydeck', 'moneydeck.local'), 'utf8'),
    },
    {
      name: 'MoneyDeck/iis-setup/install-node-service.ps1',
      data: Buffer.from(buildNssmNodeServiceScript('C:\\MoneyDeck', 'X:\\MD-Workspace'), 'utf8'),
    },
    {
      name: 'MoneyDeck/iis-setup/upgrade-moneydeck.ps1',
      data: Buffer.from(buildUpgradeMoneyDeckScript('C:\\MoneyDeck', 'MoneyDeck'), 'utf8'),
    },
    {
      name: 'MoneyDeck/iis-setup/start-moneydeck.ps1',
      data: Buffer.from(buildWindowsLauncherScript(3000, 'X:\\MD-Workspace'), 'utf8'),
    }
  );

  return entries;
}

export function buildCleanInstallZip(projectRoot: string): Buffer {
  return createZipBuffer(collectCleanInstallEntries(projectRoot));
}
