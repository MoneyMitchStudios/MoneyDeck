import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnsiSegments, stripAnsi, ansiTokenToClassName } from './ansiParser';

test('parseAnsiSegments parses SGR foreground, bold, and reset sequences', () => {
  const raw = 'Normal \u001b[1;32mPASS\u001b[0m and \u001b[31mFAIL\u001b[0m';
  const segs = parseAnsiSegments(raw);
  assert.equal(segs.length, 4);
  assert.equal(segs[0].text, 'Normal ');
  assert.equal(segs[0].fg, 'default');
  assert.equal(segs[1].text, 'PASS');
  assert.equal(segs[1].fg, 'green');
  assert.equal(segs[1].bold, true);
  assert.equal(segs[2].text, ' and ');
  assert.equal(segs[2].fg, 'default');
  assert.equal(segs[3].text, 'FAIL');
  assert.equal(segs[3].fg, 'red');
});

test('stripAnsi strips CSI and OSC control codes cleanly', () => {
  const raw = '\u001b]0;WindowTitle\u0007\u001b[36mHello\u001b[0m \u001b[2KWorld';
  assert.equal(stripAnsi(raw), 'Hello World');
});

test('ansiTokenToClassName maps colors to dual-theme contrast classes', () => {
  const cls = ansiTokenToClassName({
    text: 'ERR',
    fg: 'bright-red',
    bold: true,
    dim: false,
    underline: false,
  });
  assert.ok(cls.includes('font-bold'));
  assert.ok(cls.includes('dark:text-[#F85149]'));
});
