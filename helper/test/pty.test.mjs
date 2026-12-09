// a real pseudo-terminal (claude --cloud starts a cloud session only from one): script on macOS / Linux, python3 where
// script is missing; the arguments reach the program as they are, never through a shell
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { runPty, ptyArgvPython } from '../bridge.mjs';

const has = c => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
const PROBE = ['-c', 'test -t 1 && printf "tty:%s" "$1"', 'x', "it's $(echo bad) `echo bad`"];

test('script: the program sees a terminal and its arguments as they are', { skip: !has('script') }, async () => {
  const r = await runPty(PROBE, process.cwd(), '/bin/sh', { timeout: 10_000 });
  assert.equal(r.code, 0);
  assert.match(r.out, /tty:it's \$\(echo bad\) `echo bad`/);
});
test('python3 where script is missing: the same', { skip: !has('python3') }, async () => {
  const r = await runPty(PROBE, process.cwd(), '/bin/sh', { timeout: 10_000, argv: ptyArgvPython });
  assert.equal(r.code, 0);
  assert.match(r.out, /tty:it's \$\(echo bad\) `echo bad`/);
});
test('neither: a plain error, never a crash', async () => {
  const r = await runPty(PROBE, process.cwd(), '/bin/sh', { timeout: 10_000, argv: () => ['av-no-such-program', []] });
  assert.equal(r.code, 1);
  assert.equal(r.missing, true);
});
