import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readStops } from '../src/ingest/stops.js';

const SID = '11111111-2222-3333-4444-555555555555';
describe('readStops: the stops the chat helper keeps for the hook', () => {
  it('reads each session file; old, odd and foreign entries are left out', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'av-stops-'));
    fs.writeFileSync(path.join(d, `${SID}.json`), JSON.stringify({ tasks: [
      { id: 'j1', via: 'cron', prompt: 'p', at: 1000, until: 9000 },
      { id: 'old', via: 'cron', prompt: 'p', at: 10, until: 4000 },
      { id: 'bad id!', via: 'cron', at: 1000, until: 9000 },
      'junk',
    ] }));
    fs.writeFileSync(path.join(d, 'not-a-session.json'), JSON.stringify({ tasks: [{ id: 'x', at: 1, until: 9000 }] }));
    fs.writeFileSync(path.join(d, `${SID.replace('1', '9')}.json`), '{oops');
    expect(readStops(d, 5000)).toEqual([{ sessionId: SID, id: 'j1', at: 1000 }]);
  });
  it('no folder: none', () => {
    expect(readStops(path.join(os.tmpdir(), 'av-no-such-dir-x'), 0)).toEqual([]);
  });
});
