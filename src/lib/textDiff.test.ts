import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLineDiff } from './textDiff';

test('computeLineDiff identifies added, removed, and unchanged lines', () => {
  const before = 'line1\nline2\nline3';
  const after = 'line1\nline2-edited\nline3\nline4';
  const diff = computeLineDiff(before, after);
  assert.equal(diff.unchangedCount, 2);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 2);
  assert.ok(diff.lines.some((l) => l.type === 'remove' && l.text === 'line2'));
  assert.ok(diff.lines.some((l) => l.type === 'add' && l.text === 'line2-edited'));
  assert.ok(diff.lines.some((l) => l.type === 'add' && l.text === 'line4'));
});

test('computeLineDiff handles identical text with zero changes', () => {
  const diff = computeLineDiff('a\nb', 'a\nb');
  assert.equal(diff.addedCount, 0);
  assert.equal(diff.removedCount, 0);
  assert.equal(diff.unchangedCount, 2);
});
