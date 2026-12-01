import { describe, it, expect } from 'vitest';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { purgeExpired } from '../src/retention.js';

describe('purgeExpired', () => {
  it('deletes rows older than the retention window', () => {
    const repo = new Repo(openDb(':memory:'));
    const now = 100 * 86_400_000;
    repo.updateSettings({ retentionDays: 7 });
    repo.insertEvents([{ id: 'a', ts: now - 8 * 86_400_000, sessionId: 'S', agentId: 'main', kind: 'prompt' }, { id: 'b', ts: now - 6 * 86_400_000, sessionId: 'S', agentId: 'main', kind: 'prompt' }]);
    expect(purgeExpired(repo, now).events).toBe(1);
    expect(repo.listEvents({ limit: 5 }).map(e => e.id)).toEqual(['b']);
  });
});
