export interface DiffLine {
  type: 'equal' | 'add' | 'remove';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffSummary {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

/**
 * Pure TypeScript Myers-style LCS line diff (capped safely for huge files)
 * used by the Files & Editor "Diff Before Save" view and Backup Restore Preview.
 */
export function computeLineDiff(before: string, after: string): DiffSummary {
  const a = before === '' ? [] : before.replace(/\r\n/g, '\n').split('\n');
  const b = after === '' ? [] : after.replace(/\r\n/g, '\n').split('\n');

  // Guard against O(N*M) explosion on gigantic files (>600 lines): use prefix/suffix trim + line compare
  if (a.length * b.length > 250_000) {
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix++;
    }
    const lines: DiffLine[] = [];
    for (let i = 0; i < prefix; i++) {
      lines.push({ type: 'equal', text: a[i], oldLine: i + 1, newLine: i + 1 });
    }
    for (let i = prefix; i < a.length - suffix; i++) {
      lines.push({ type: 'remove', text: a[i], oldLine: i + 1 });
    }
    for (let i = prefix; i < b.length - suffix; i++) {
      lines.push({ type: 'add', text: b[i], newLine: i + 1 });
    }
    for (let i = 0; i < suffix; i++) {
      const oldIdx = a.length - suffix + i;
      const newIdx = b.length - suffix + i;
      lines.push({ type: 'equal', text: a[oldIdx], oldLine: oldIdx + 1, newLine: newIdx + 1 });
    }
    return summarizeDiff(lines);
  }

  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'equal', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'remove', text: a[i], oldLine: i + 1 });
      i++;
    } else {
      lines.push({ type: 'add', text: b[j], newLine: j + 1 });
      j++;
    }
  }
  while (i < n) {
    lines.push({ type: 'remove', text: a[i], oldLine: i + 1 });
    i++;
  }
  while (j < m) {
    lines.push({ type: 'add', text: b[j], newLine: j + 1 });
    j++;
  }

  return summarizeDiff(lines);
}

function summarizeDiff(lines: DiffLine[]): DiffSummary {
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;
  for (const line of lines) {
    if (line.type === 'add') addedCount++;
    else if (line.type === 'remove') removedCount++;
    else unchangedCount++;
  }
  return { lines, addedCount, removedCount, unchangedCount };
}
