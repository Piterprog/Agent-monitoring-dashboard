import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ModesReader } from '../src/ingest/modes.js';

describe('ModesReader', () => {
  it('reports each session mode once per change and ignores junk', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-modes-'));
    const r = new ModesReader(dir);
    fs.writeFileSync(path.join(dir, 'S1.json'), JSON.stringify({ mode: 'auto', ts: 10 }));
    fs.writeFileSync(path.join(dir, 'bad.json'), '{');
    fs.writeFileSync(path.join(dir, '.tmp.123'), 'x');
    expect(r.poll()).toEqual([{ sessionId: 'S1', mode: 'auto', ts: 10 }]);
    expect(r.poll()).toEqual([]);
    fs.writeFileSync(path.join(dir, 'S1.json'), JSON.stringify({ mode: 'plan', ts: 20 }));
    const t = new Date(Date.now() + 5000); fs.utimesSync(path.join(dir, 'S1.json'), t, t);
    expect(r.poll()).toEqual([{ sessionId: 'S1', mode: 'plan', ts: 20 }]);
    expect(new ModesReader(path.join(dir, 'missing')).poll()).toEqual([]);
  });
});
