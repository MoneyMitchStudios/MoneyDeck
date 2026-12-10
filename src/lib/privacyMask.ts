/**
 * Pure, deterministic Privacy Mode redaction helpers for MoneyDeck.
 * Masks IP addresses, MAC/BSSID addresses, Wi-Fi SSIDs, hostnames,
 * filesystem paths, device serials, and sensitive tokens when Private Mode is active.
 */

export function maskIp(value: string | null | undefined, isPrivate: boolean): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-') return trimmed;

  // Handle CIDR subnet e.g. 192.168.1.0/24 or 192.168.1.x
  if (trimmed.includes('/')) {
    const [, prefix] = trimmed.split('/');
    return `•••.•••.•••.0/${prefix ? '••' : ''}`;
  }
  // Handle IPv4:port e.g. 127.0.0.1:3000 or 192.168.1.25:5555
  const ipv4Port = trimmed.match(/^(\d{1,3}\.){3}\d{1,3}:(\d+)$/);
  if (ipv4Port) {
    return '•••.•••.•••.•••:••••';
  }
  // Handle IPv6 with brackets or bare IPv6
  if (trimmed.includes(':')) {
    return '••••:••••::••••';
  }
  return '•••.•••.•••.•••';
}

export function maskEndpoint(
  address: string | null | undefined,
  port: number | string | null | undefined,
  isPrivate: boolean
): string {
  const addr = address ?? '';
  const portStr = port !== null && port !== undefined && String(port) !== '' ? `:${port}` : '';
  if (!isPrivate) return `${addr}${portStr}`;
  const maskedAddr = maskIp(addr, true);
  return portStr ? `${maskedAddr}:••••` : maskedAddr;
}

export function maskMac(value: string | null | undefined, isPrivate: boolean): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-') return trimmed;
  return '••:••:••:••:••:••';
}

export function maskSsid(value: string | null | undefined, isPrivate: boolean, indexHint?: number): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  const suffix = typeof indexHint === 'number' ? String(indexHint + 1).padStart(2, '0') : '••';
  return `SSID-${suffix}`;
}

export function maskHost(value: string | null | undefined, isPrivate: boolean): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-') return trimmed;
  return 'HOST-••••';
}

export function maskPath(value: string | null | undefined, isPrivate: boolean): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z]:\\/.test(trimmed)) {
    return '•:\\••••••••';
  }
  if (trimmed.startsWith('/')) {
    return '/•••/••••••';
  }
  return '•••/••••';
}

export function maskSerial(value: string | null | undefined, isPrivate: boolean): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.includes(':')) {
    return '•••.•••.•••.•••:••••';
  }
  return 'DEV-••••••';
}

const IPV4_REGEX = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d{1,5})?(?:\/\d{1,2})?\b/g;
const MAC_REGEX = /\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\b/g;
const IPV6_REGEX = /\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}\b/g;
const WIN_USER_PATH_REGEX = /\b[A-Za-z]:\\Users\\[^\\\s"'`]+/gi;
const UNIX_USER_PATH_REGEX = /\/(?:home|Users)\/[^/\s"'`]+/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SECRET_TOKEN_REGEX = /\b(?:AIza[0-9A-Za-z\-_]{16,}|sk-[A-Za-z0-9\-_]{16,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._\-]{12,})\b/g;

/**
 * Scrubs free-form commands, terminal output, and audit entries when Private Mode is enabled.
 */
export function maskSensitiveText(value: string | null | undefined, isPrivate: boolean): string {
  if (!value) return value ?? '';
  if (!isPrivate) return value;
  return value
    .replace(SECRET_TOKEN_REGEX, '[REDACTED-TOKEN]')
    .replace(EMAIL_REGEX, '•••@••••.••')
    .replace(MAC_REGEX, '••:••:••:••:••:••')
    .replace(IPV4_REGEX, '•••.•••.•••.•••')
    .replace(IPV6_REGEX, '••••:••••::••••')
    .replace(WIN_USER_PATH_REGEX, 'C:\\Users\\••••')
    .replace(UNIX_USER_PATH_REGEX, '/home/••••');
}
