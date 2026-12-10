import fs from 'node:fs';
import path from 'node:path';
import type { AuditEntry, WorkspaceEntry, WorkspaceFileContent } from '../types/moneydeck.ts';

const MAX_READ_BYTES = 200 * 1024; // 200 KB text preview/edit limit
const MAX_WRITE_BYTES = 256 * 1024; // 256 KB write cap

const HIDDEN_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '.playwright-cli',
  '.aistudio',
  '.workspaces',
  'dist',
]);

const PROTECTED_FILE_NAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.moneydeck-state.json',
  '.commanddeck-state.json',
]);

export class WorkspaceFsError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function normalizeRelativeInput(input?: string): string {
  if (!input) return '';
  if (input.includes('\0')) {
    throw new WorkspaceFsError('Invalid path characters.', 400);
  }
  return input.replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function isProtectedFilePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').toLowerCase();
  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    if (HIDDEN_DIR_NAMES.has(seg)) return true;
    if (PROTECTED_FILE_NAMES.has(seg)) return true;
    if (seg.startsWith('.env.')) return true;
  }
  return false;
}

/**
 * Resolves a relative path strictly inside workspaceRoot using path.resolve
 * and a trailing path.sep boundary check, plus realpath validation when possible.
 */
export function resolveConfinedWorkspacePath(
  workspaceRoot: string,
  relativeInput = '',
  options: { allowRoot?: boolean } = {}
): { fullPath: string; relativePath: string } {
  const base = path.resolve(workspaceRoot);
  const rel = normalizeRelativeInput(relativeInput);

  if (!rel || rel === '.') {
    if (!options.allowRoot) {
      throw new WorkspaceFsError('File path is required.', 400);
    }
    return { fullPath: base, relativePath: '' };
  }

  if (isProtectedFilePath(rel)) {
    throw new WorkspaceFsError('Access to secret, state, or internal build files is blocked.', 403);
  }

  const candidate = path.resolve(base, rel);
  const isInside = candidate === base || candidate.startsWith(base + path.sep);
  if (!isInside) {
    throw new WorkspaceFsError('Path escapes the confined workspace root.', 403);
  }

  // Symlink escape guard when base and target (or parent) already exist on disk
  if (fs.existsSync(base)) {
    const realBase = fs.realpathSync(base);
    const checkTarget = fs.existsSync(candidate) ? candidate : path.dirname(candidate);
    if (fs.existsSync(checkTarget)) {
      const realTarget = fs.realpathSync(checkTarget);
      if (realTarget !== realBase && !realTarget.startsWith(realBase + path.sep)) {
        throw new WorkspaceFsError('Symlink path escapes the confined workspace root.', 403);
      }
    }
  }

  const normalizedRel = path.relative(base, candidate).replace(/\\/g, '/');
  if (normalizedRel === '..' || normalizedRel.startsWith('../')) {
    throw new WorkspaceFsError('Path escapes the confined workspace root.', 403);
  }

  return { fullPath: candidate, relativePath: normalizedRel };
}

export function listWorkspaceDirectory(
  workspaceRoot: string,
  relativeDir = ''
): { currentDir: string; entries: WorkspaceEntry[] } {
  const { fullPath, relativePath } = resolveConfinedWorkspacePath(workspaceRoot, relativeDir, {
    allowRoot: true,
  });

  if (!fs.existsSync(fullPath)) {
    return { currentDir: relativePath, entries: [] };
  }

  const stat = fs.statSync(fullPath);
  if (!stat.isDirectory()) {
    throw new WorkspaceFsError('Requested path is not a directory.', 400);
  }

  const dirents = fs.readdirSync(fullPath, { withFileTypes: true });
  const entries: WorkspaceEntry[] = [];

  for (const dirent of dirents) {
    const entryRel = relativePath ? `${relativePath}/${dirent.name}` : dirent.name;
    if (isProtectedFilePath(entryRel)) continue;
    if (dirent.isDirectory() && HIDDEN_DIR_NAMES.has(dirent.name)) continue;
    if (dirent.isFile() && (dirent.name.endsWith('.zip') || dirent.name === 'Thumbs.db' || dirent.name === '.DS_Store')) {
      continue;
    }

    try {
      const entryFull = path.join(fullPath, dirent.name);
      const entryStat = fs.statSync(entryFull);
      entries.push({
        name: dirent.name,
        relativePath: entryRel,
        type: dirent.isDirectory() ? 'directory' : 'file',
        size: dirent.isDirectory() ? 0 : entryStat.size,
        modifiedAt: entryStat.mtime.toISOString(),
      });
    } catch {
      // Skip unreadable entries
    }
  }

  entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return { currentDir: relativePath, entries: entries.slice(0, 200) };
}

export function readWorkspaceFile(
  workspaceRoot: string,
  relativeFile: string
): WorkspaceFileContent {
  const { fullPath, relativePath } = resolveConfinedWorkspacePath(workspaceRoot, relativeFile);

  if (!fs.existsSync(fullPath)) {
    throw new WorkspaceFsError('File not found in workspace.', 404);
  }
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    throw new WorkspaceFsError('Requested path is a directory, not a file.', 400);
  }

  const fd = fs.openSync(fullPath, 'r');
  try {
    const bytesToRead = Math.min(stat.size, MAX_READ_BYTES);
    const buf = Buffer.alloc(bytesToRead);
    if (bytesToRead > 0) {
      fs.readSync(fd, buf, 0, bytesToRead, 0);
    }
    // Reject obvious binary files (NUL byte in first 4 KB)
    const sampleLen = Math.min(buf.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (buf[i] === 0) {
        throw new WorkspaceFsError('Binary files cannot be opened in the text inspector.', 415);
      }
    }
    return {
      relativePath,
      name: path.basename(fullPath),
      content: buf.toString('utf8'),
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      truncated: stat.size > MAX_READ_BYTES,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function writeWorkspaceFile(
  workspaceRoot: string,
  relativeFile: string,
  content: string
): WorkspaceFileContent {
  const { fullPath, relativePath } = resolveConfinedWorkspacePath(workspaceRoot, relativeFile);
  const byteLen = Buffer.byteLength(content, 'utf8');
  if (byteLen > MAX_WRITE_BYTES) {
    throw new WorkspaceFsError('File content exceeds the 256 KB editor limit.', 413);
  }

  const parentDir = path.dirname(fullPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  fs.writeFileSync(fullPath, content, 'utf8');
  const stat = fs.statSync(fullPath);

  return {
    relativePath,
    name: path.basename(fullPath),
    content,
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    truncated: false,
  };
}

export function createWorkspaceDirectory(
  workspaceRoot: string,
  relativeDir: string
): { relativePath: string } {
  const { fullPath, relativePath } = resolveConfinedWorkspacePath(workspaceRoot, relativeDir);
  if (fs.existsSync(fullPath)) {
    throw new WorkspaceFsError('A file or folder with that name already exists.', 409);
  }
  fs.mkdirSync(fullPath, { recursive: true });
  return { relativePath };
}

export function createWorkspaceFile(
  workspaceRoot: string,
  relativeFile: string,
  content = ''
): WorkspaceFileContent {
  const { fullPath } = resolveConfinedWorkspacePath(workspaceRoot, relativeFile);
  if (fs.existsSync(fullPath)) {
    throw new WorkspaceFsError('A file or folder with that name already exists.', 409);
  }
  return writeWorkspaceFile(workspaceRoot, relativeFile, content);
}

export function renameWorkspaceEntry(
  workspaceRoot: string,
  fromRelative: string,
  toRelative: string
): { relativePath: string } {
  const src = resolveConfinedWorkspacePath(workspaceRoot, fromRelative);
  const dst = resolveConfinedWorkspacePath(workspaceRoot, toRelative);
  if (!fs.existsSync(src.fullPath)) {
    throw new WorkspaceFsError('Source file or folder not found.', 404);
  }
  if (fs.existsSync(dst.fullPath)) {
    throw new WorkspaceFsError('A file or folder already exists at the destination name.', 409);
  }
  const parentDir = path.dirname(dst.fullPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  fs.renameSync(src.fullPath, dst.fullPath);
  return { relativePath: dst.relativePath };
}

export function deleteWorkspaceEntry(
  workspaceRoot: string,
  relativeTarget: string
): { deletedPath: string } {
  const { fullPath, relativePath } = resolveConfinedWorkspacePath(workspaceRoot, relativeTarget);
  if (!relativePath) {
    throw new WorkspaceFsError('Cannot delete workspace root.', 403);
  }
  if (!fs.existsSync(fullPath)) {
    throw new WorkspaceFsError('File or folder not found.', 404);
  }
  const stat = fs.lstatSync(fullPath);
  if (stat.isDirectory()) {
    fs.rmSync(fullPath, { recursive: true, force: false });
  } else {
    fs.unlinkSync(fullPath);
  }
  return { deletedPath: relativePath };
}

export function searchWorkspaceFiles(
  workspaceRoot: string,
  query: string,
  maxHits = 80
): { matches: Array<{ relativePath: string; lineNumber: number; lineText: string }>; truncated: boolean } {
  const q = query.trim().toLowerCase();
  if (!q || q.length < 2) {
    return { matches: [], truncated: false };
  }
  const rootResolved = path.resolve(workspaceRoot);
  const matches: Array<{ relativePath: string; lineNumber: number; lineText: string }> = [];
  let truncated = false;
  let filesScanned = 0;

  function walk(dir: string, depth: number) {
    if (depth > 5 || filesScanned >= 300 || matches.length >= maxHits) {
      if (matches.length >= maxHits) truncated = true;
      return;
    }
    let dirents: fs.Dirent[] = [];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of dirents) {
      if (filesScanned >= 300 || matches.length >= maxHits) {
        if (matches.length >= maxHits) truncated = true;
        break;
      }
      const full = path.join(dir, d.name);
      const rel = path.relative(rootResolved, full).replace(/\\/g, '/');
      if (isProtectedFilePath(rel)) continue;
      if (d.isDirectory()) {
        if (HIDDEN_DIR_NAMES.has(d.name)) continue;
        walk(full, depth + 1);
        continue;
      }
      if (!d.isFile()) continue;
      if (d.name.endsWith('.zip') || d.name.endsWith('.png') || d.name.endsWith('.jpg') || d.name.endsWith('.exe')) {
        continue;
      }
      filesScanned++;
      try {
        const stat = fs.statSync(full);
        if (stat.size > 160 * 1024) continue;
        const buf = fs.readFileSync(full);
        let isBinary = false;
        const sample = Math.min(buf.length, 2048);
        for (let i = 0; i < sample; i++) {
          if (buf[i] === 0) {
            isBinary = true;
            break;
          }
        }
        if (isBinary) continue;
        const lines = buf.toString('utf8').split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(q)) {
            matches.push({
              relativePath: rel,
              lineNumber: i + 1,
              lineText: lines[i].trim().slice(0, 180),
            });
            if (matches.length >= maxHits) {
              truncated = true;
              return;
            }
          }
        }
      } catch {
        // Skip unreadable files
      }
    }
  }

  walk(rootResolved, 0);
  return { matches, truncated };
}

export function serializeAuditLogToCsv(entries: AuditEntry[]): string {
  const header = [
    'id',
    'timestamp',
    'actor',
    'decision',
    'riskTier',
    'exitCode',
    'durationMs',
    'matchedAppName',
    'command',
    'summary',
  ];
  const escapeCsv = (val: unknown): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = entries.map((e) =>
    [
      e.id,
      e.timestamp,
      e.actor,
      e.decision,
      e.riskTier,
      e.exitCode ?? '',
      e.durationMs,
      e.matchedAppName ?? '',
      e.command,
      e.summary,
    ]
      .map(escapeCsv)
      .join(',')
  );

  return [header.join(','), ...rows].join('\n');
}

const BLOCKED_WINDOWS_PREFIXES = [
  'c:/windows',
  'c:/program files',
  'c:/program files (x86)',
  'c:/programdata',
  'c:/system volume information',
];

const BLOCKED_POSIX_PREFIXES = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/root',
  '/bin',
  '/sbin',
  '/usr',
  '/var',
];

export function validateAndResolveWorkspaceProfilePath(
  defaultBaseRoot: string,
  requestedPath: string,
  options: { createIfMissing?: boolean } = {}
): { displayPath: string; resolvedPath: string } {
  const raw = (requestedPath ?? '').trim();
  if (!raw) {
    throw new WorkspaceFsError('Workspace folder path cannot be empty.', 400);
  }
  if (raw.includes('\0') || /[<>|?*]/.test(raw)) {
    throw new WorkspaceFsError('Workspace path contains invalid characters.', 400);
  }

  const normalizedSlashes = raw.replace(/\\/g, '/').replace(/\/+$/, '');
  const lower = normalizedSlashes.toLowerCase();

  // Reject bare filesystem roots like "/" or "C:" or "X:"
  if (lower === '/' || /^[a-z]:$/i.test(lower)) {
    throw new WorkspaceFsError(
      'Cannot mount an entire OS root drive as a workspace. Specify a subfolder (e.g., X:\\MD-Workspace\\ProjectA).',
      403
    );
  }

  // Reject parent traversal segments
  const segments = normalizedSlashes.split('/').filter(Boolean);
  if (segments.some((s) => s === '..')) {
    throw new WorkspaceFsError('Parent directory traversal (..) is not allowed in workspace paths.', 403);
  }

  // Block critical Windows system directories
  for (const blocked of BLOCKED_WINDOWS_PREFIXES) {
    if (lower === blocked || lower.startsWith(`${blocked}/`)) {
      throw new WorkspaceFsError(`System directory "${raw}" cannot be registered as a workspace.`, 403);
    }
  }

  // Block critical POSIX system directories
  for (const blocked of BLOCKED_POSIX_PREFIXES) {
    if (lower === blocked || lower.startsWith(`${blocked}/`)) {
      throw new WorkspaceFsError(`OS system directory "${raw}" cannot be registered as a workspace.`, 403);
    }
  }

  const isWindowsDrivePath = /^[a-zA-Z]:\//.test(normalizedSlashes);
  let resolvedPath: string;

  if (isWindowsDrivePath) {
    if (process.platform === 'win32') {
      resolvedPath = path.resolve(raw);
    } else {
      // Running in Linux container preview: map Windows drive path into a sandboxed mirror directory inside defaultBaseRoot/.workspaces/
      const safeSlug = normalizedSlashes
        .replace(/^[a-zA-Z]:\//, (m) => `${m[0].toLowerCase()}-drive-`)
        .replace(/[^a-zA-Z0-9._-]/g, '-');
      resolvedPath = path.resolve(defaultBaseRoot, '.workspaces', safeSlug);
    }
  } else if (path.isAbsolute(raw)) {
    const baseResolved = path.resolve(defaultBaseRoot);
    const candidate = path.resolve(raw);
    if (candidate !== baseResolved && !candidate.startsWith(baseResolved + path.sep)) {
      throw new WorkspaceFsError(
        'Custom POSIX paths must reside inside the primary workspace root or use a Windows drive path (e.g., X:\\Projects\\App).',
        403
      );
    }
    resolvedPath = candidate;
  } else {
    // Relative sub-workspace inside defaultBaseRoot
    const { fullPath } = resolveConfinedWorkspacePath(defaultBaseRoot, raw);
    resolvedPath = fullPath;
  }

  if (options.createIfMissing && !fs.existsSync(resolvedPath)) {
    fs.mkdirSync(resolvedPath, { recursive: true });
  }

  return {
    displayPath: raw,
    resolvedPath,
  };
}

