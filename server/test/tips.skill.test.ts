import { describe, it, expect } from 'vitest';
import type { HabitState, LibraryEntry } from '@av/shared';
import { SKILL_RANKS } from '@av/shared';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { skillScore } from '../src/tips/skill.js';

const e = (id: string, level: LibraryEntry['level'], habit: string, kind: LibraryEntry['kind'] = 'guide'): LibraryEntry => ({ id, kind, level, topic: 'workflow', title: id, body: '', habit, docUrl: '', verified: '' });
const lib = [e('b1', 'basics', 'h-b1'), e('b2', 'basics', 'h-b2'), e('d1', 'daily', 'h-d1'), e('p1', 'power', 'h-p1'), e('r', 'daily', 'h-x', 'recipe')];
const on = (doing: boolean): HabitState => ({ doing, evidence: '' });

describe('skillScore', () => {
  it('weights basics 1, daily 2, power 3, over the habits the dashboard can see (recipes and unknown habits do not count)', () => {
    // seen: b1(1) b2(1) d1(2) p1(3) = 7; doing b1 + d1 = 3 → 43
    const s = skillScore(lib, { 'h-b1': on(true), 'h-b2': on(false), 'h-d1': on(true), 'h-p1': on(false), 'h-x': on(true) }, []);
    expect(s.score).toBe(43);
    expect(s.rank).toBe('practitioner');
  });
  it('ranks: Beginner 0, Practitioner 25, Skilled 50, Pro 75, Expert 90', () => {
    expect(SKILL_RANKS.map(r => [r.id, r.min])).toEqual([['beginner', 0], ['practitioner', 25], ['skilled', 50], ['pro', 75], ['expert', 90]]);
    expect(skillScore(lib, { 'h-b1': on(true), 'h-b2': on(true), 'h-d1': on(true), 'h-p1': on(true) }, []).rank).toBe('expert');
    expect(skillScore(lib, {}, []).score).toBe(0);
  });
  it('the next rank: how many points, and the habits (Next for you first) that get you there', () => {
    const s = skillScore(lib, { 'h-b1': on(true), 'h-b2': on(false), 'h-d1': on(true), 'h-p1': on(false) }, ['p1', 'b2']);
    expect(s.next).toEqual({ rank: 'skilled', min: 50, need: 7, habits: ['p1'] });
  });
  it('no next rank at the top', () => {
    expect(skillScore(lib, { 'h-b1': on(true), 'h-b2': on(true), 'h-d1': on(true), 'h-p1': on(true) }, []).next).toBeUndefined();
  });
});

describe('skill history', () => {
  it('one sample per day (the latest wins), oldest first, only the days asked for', () => {
    const repo = new Repo(openDb(':memory:'));
    repo.recordSkill('2026-12-01', 30, 5, 20);
    repo.recordSkill('2026-12-02', 35, 6, 20);
    repo.recordSkill('2026-12-02', 40, 7, 20);
    repo.recordSkill('2026-12-03', 42, 8, 20);
    expect(repo.skillHistory('2026-12-02')).toEqual([{ day: '2026-12-02', score: 40 }, { day: '2026-12-03', score: 42 }]);
  });
});
