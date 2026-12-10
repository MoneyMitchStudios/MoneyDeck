export type AnsiColorToken =
  | 'default'
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white'
  | 'bright-black'
  | 'bright-red'
  | 'bright-green'
  | 'bright-yellow'
  | 'bright-blue'
  | 'bright-magenta'
  | 'bright-cyan'
  | 'bright-white';

export interface AnsiSegment {
  text: string;
  fg: AnsiColorToken;
  bold: boolean;
  dim: boolean;
  underline: boolean;
}

const SGR_COLOR_MAP: Record<number, AnsiColorToken> = {
  30: 'black',
  31: 'red',
  32: 'green',
  33: 'yellow',
  34: 'blue',
  35: 'magenta',
  36: 'cyan',
  37: 'white',
  90: 'bright-black',
  91: 'bright-red',
  92: 'bright-green',
  93: 'bright-yellow',
  94: 'bright-blue',
  95: 'bright-magenta',
  96: 'bright-cyan',
  97: 'bright-white',
};

// Matches ANSI CSI sequences (especially SGR m sequences) and strips non-SGR control codes safely.
const ANSI_REGEX = /\u001b\[([0-9;]*)([A-Za-z])/g;

export function stripAnsi(input: string): string {
  if (!input) return '';
  return input.replace(ANSI_REGEX, '').replace(/\u001b\][^\u0007]*\u0007/g, '');
}

export function parseAnsiSegments(input: string): AnsiSegment[] {
  if (!input) return [];
  const cleaned = input.replace(/\u001b\][^\u0007]*\u0007/g, '');
  const segments: AnsiSegment[] = [];

  let fg: AnsiColorToken = 'default';
  let bold = false;
  let dim = false;
  let underline = false;
  let lastIndex = 0;

  ANSI_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = ANSI_REGEX.exec(cleaned);
  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: cleaned.slice(lastIndex, match.index),
        fg,
        bold,
        dim,
        underline,
      });
    }

    const paramsRaw = match[1];
    const finalChar = match[2];

    if (finalChar === 'm') {
      const codes = paramsRaw === '' ? [0] : paramsRaw.split(';').map((n) => Number(n));
      for (const code of codes) {
        if (Number.isNaN(code) || code === 0) {
          fg = 'default';
          bold = false;
          dim = false;
          underline = false;
        } else if (code === 1) {
          bold = true;
        } else if (code === 2) {
          dim = true;
        } else if (code === 4) {
          underline = true;
        } else if (code === 22) {
          bold = false;
          dim = false;
        } else if (code === 24) {
          underline = false;
        } else if (code === 39) {
          fg = 'default';
        } else if (SGR_COLOR_MAP[code]) {
          fg = SGR_COLOR_MAP[code];
        }
      }
    }

    lastIndex = ANSI_REGEX.lastIndex;
    match = ANSI_REGEX.exec(cleaned);
  }

  if (lastIndex < cleaned.length) {
    segments.push({
      text: cleaned.slice(lastIndex),
      fg,
      bold,
      dim,
      underline,
    });
  }

  return segments;
}

export function ansiTokenToClassName(seg: AnsiSegment): string {
  const parts: string[] = [];
  if (seg.bold) parts.push('font-bold');
  if (seg.dim) parts.push('opacity-65');
  if (seg.underline) parts.push('underline');

  switch (seg.fg) {
    case 'black':
    case 'bright-black':
      parts.push('text-[#64748B] dark:text-[#8B98A5]');
      break;
    case 'red':
    case 'bright-red':
      parts.push('text-[#DC2626] dark:text-[#F85149]');
      break;
    case 'green':
    case 'bright-green':
      parts.push('text-[#15803D] dark:text-[#3FB950]');
      break;
    case 'yellow':
    case 'bright-yellow':
      parts.push('text-[#B45309] dark:text-[#FFB347]');
      break;
    case 'blue':
    case 'bright-blue':
      parts.push('text-[#0369A1] dark:text-[#58A6FF]');
      break;
    case 'magenta':
    case 'bright-magenta':
      parts.push('text-[#9333EA] dark:text-[#D2A8FF]');
      break;
    case 'cyan':
    case 'bright-cyan':
      parts.push('text-[#0E7490] dark:text-[#39C5CF]');
      break;
    case 'white':
    case 'bright-white':
      parts.push('text-[#0F172A] dark:text-[#F8FAFC]');
      break;
    default:
      break;
  }

  return parts.join(' ');
}
