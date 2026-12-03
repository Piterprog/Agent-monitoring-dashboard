import { describe, it, expect } from 'vitest';
import { openDb, schemaVersion } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-03T12:00:00Z');
const fresh = () => new Repo(openDb(':memory:'));

describe('tip state (schema v5)', () => {
  it('the schema has the tip tables', () => {
    const db = openDb(':memory:');
    expect(schemaVersion(db)).toBeGreaterThanOrEqual(5);
    const names = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(r => r.name);
    expect(names).toEqual(expect.arrayContaining(['tip_state', 'tip_rest']));
  });

  it('a tip state round-trips; shown only sets shown_at', () => {
    const r = fresh();
    r.setTipState('ctx-high:s1:0', 'ctx-high', 'snoozed', NOW, NOW + DAY);
    r.setTipState('ctx-high:s1:0', 'ctx-high', 'shown', NOW + 5);
    const st = r.tipStates().get('ctx-high:s1:0')!;
    expect(st).toMatchObject({ rule: 'ctx-high', state: 'snoozed', until: NOW + DAY, firstAt: NOW, shownAt: NOW + 5 });
    r.setTipState('ctx-high:s1:0', 'ctx-high', 'dismissed', NOW + 10);
    expect(r.tipStates().get('ctx-high:s1:0')!.state).toBe('dismissed');
  });

  it('acted records acted_at', () => {
    const r = fresh();
    r.setTipState('k', 'plan-mode', 'acted', NOW);
    expect(r.tipStates().get('k')).toMatchObject({ state: 'acted', actedAt: NOW });
  });

  it('rests per rule and subject; clear removes one', () => {
    const r = fresh();
    r.setTipRest('allow-rule', 'npm test', NOW + 7 * DAY, 'acted');
    r.setTipRest('model-mix', '*', null, 'muted');
    expect(r.tipRests()).toEqual(expect.arrayContaining([
      { rule: 'allow-rule', subject: 'npm test', until: NOW + 7 * DAY, reason: 'acted' },
      { rule: 'model-mix', subject: '*', until: null, reason: 'muted' }]));
    r.clearTipRest('model-mix', '*');
    expect(r.tipRests().map(x => x.rule)).toEqual(['allow-rule']);
  });

  it('pruneTipState keeps mutes and live rows, drops old finished ones', () => {
    const r = fresh();
    r.setTipState('old', 'ctx-high', 'dismissed', NOW - 100 * DAY);
    r.setTipState('recent', 'ctx-high', 'dismissed', NOW - 10 * DAY);
    r.setTipRest('model-mix', '*', null, 'muted');
    r.setTipRest('allow-rule', 'git', NOW - 95 * DAY, 'acted');
    r.pruneTipState(NOW);
    expect([...r.tipStates().keys()]).toEqual(['recent']);
    expect(r.tipRests().map(x => x.rule)).toEqual(['model-mix']);
  });

  it('pruneTipState keeps an old row whose tip still fires (it must not pop up again)', () => {
    const r = fresh();
    r.setTipState('ctx-high:s1:0', 'ctx-high', 'shown', NOW - 100 * DAY);
    r.setTipState('gone', 'ctx-high', 'shown', NOW - 100 * DAY);
    r.pruneTipState(NOW, ['ctx-high:s1:0']);
    expect([...r.tipStates().keys()]).toEqual(['ctx-high:s1:0']);
  });

  it('the retention purge leaves tip rows alone', () => {
    const r = fresh();
    r.setTipState('k', 'ctx-high', 'dismissed', NOW - 20 * DAY);
    r.setTipRest('model-mix', '*', null, 'muted');
    r.purgeBefore(NOW);
    expect(r.tipStates().size).toBe(1);
    expect(r.tipRests()).toHaveLength(1);
  });
});
