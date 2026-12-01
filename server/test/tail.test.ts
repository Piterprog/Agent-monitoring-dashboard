import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readNewLines } from '../src/ingest/tail.js';

let dir: string;
let f: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tail-')); f = path.join(dir, 'x.jsonl'); });

describe('readNewLines', () => {
  it('reads complete lines and advances', async () => {
    fs.writeFileSync(f, 'a\nb\n');
    const r = await readNewLines(f, null);
    expect(r.lines).toEqual(['a', 'b']);
    expect(r.offset).toBe(4);
  });

  it('holds back a partial line until its newline arrives', async () => {
    fs.writeFileSync(f, 'a\n');
    let st = await readNewLines(f, null);
    fs.appendFileSync(f, 'c');
    const r1 = await readNewLines(f, st);
    expect(r1.lines).toEqual([]);
    expect(r1.offset).toBe(st.offset);
    fs.appendFileSync(f, '\n');
    const r2 = await readNewLines(f, r1);
    expect(r2.lines).toEqual(['c']);
  });

  it('restarts from 0 when the file was truncated/replaced', async () => {
    fs.writeFileSync(f, 'aaaa\nbbbb\n');
    const st = await readNewLines(f, null);
    fs.writeFileSync(f, 'x\n');
    expect((await readNewLines(f, st)).lines).toEqual(['x']);
  });

  it('missing file returns empty', async () => {
    expect(await readNewLines(path.join(dir, 'nope'), null)).toEqual({ lines: [], offset: 0, size: 0 });
  });

  it('reads only the tail of a large file quickly', async () => {
    const big = ('{"x":"' + 'y'.repeat(1000) + '"}\n').repeat(50_000); // ~50 MB
    fs.writeFileSync(f, big);
    const size = fs.statSync(f).size;
    fs.appendFileSync(f, 'tail\n');
    const t0 = Date.now();
    const r = await readNewLines(f, { offset: size, size });
    expect(r.lines).toEqual(['tail']);
    expect(Date.now() - t0).toBeLessThan(process.env.CI ? 2000 : 200); // CI runners are slower
  });

  it('handles multibyte UTF-8 split across chunk boundary', async () => {
    const line = 'é'.repeat(700_000); // 1.4 MB > 1 MB chunk
    fs.writeFileSync(f, line + '\n');
    const r = await readNewLines(f, null);
    expect(r.lines[0]).toBe(line);
  });

  it('caps bytes per call so huge backfills stream in pieces', async () => {
    fs.writeFileSync(f, ('z'.repeat(99) + '\n').repeat(1000)); // 100 KB
    let st = { offset: 0, size: 0 }, n = 0, calls = 0;
    do { const r = await readNewLines(f, st, 10_000); n += r.lines.length; st = r; calls++; } while (st.offset < st.size);
    expect(n).toBe(1000);
    expect(calls).toBeGreaterThanOrEqual(10);
  });
});
