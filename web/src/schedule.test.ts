import { describe, it, expect } from 'vitest';
import type { ScheduleInfo } from '@av/shared';
import { cronMatches, nextRun, scheduleWhat, nextText, schedulesLine } from './schedule';

const at = (h: number, m: number, s = 0, d = 3) => new Date(2026, 11, d, h, m, s).getTime(); // local time, Dec 3 2026
const job = (p: Partial<ScheduleInfo>): ScheduleInfo => ({ id: 'j1', via: 'cron', recurring: true, createdAt: at(8, 0), fires: 0, ...p });

describe('cron (local time, 5 fields)', () => {
  it('matches steps, ranges, lists and weekdays', () => {
    expect(cronMatches('*/5 * * * *', new Date(at(9, 20)))).toBe(true);
    expect(cronMatches('*/5 * * * *', new Date(at(9, 21)))).toBe(false);
    expect(cronMatches('0 9-17 * * 1-5', new Date(at(10, 0)))).toBe(true); // Dec 3 2026 is a Thursday
    expect(cronMatches('0 9-17 * * 0,6', new Date(at(10, 0)))).toBe(false);
    expect(cronMatches('30 9 3 12 *', new Date(at(9, 30)))).toBe(true);
    expect(cronMatches('bad cron', new Date(at(9, 30)))).toBe(false);
  });
});

describe('nextRun', () => {
  it('a recurring job: the next cron time after now, keeping the offset Claude Code gave its first run', () => {
    // */30 that first ran at :10:47 runs at :10:47 and :40:47
    const j = job({ cron: '*/30 * * * *', firstAt: at(8, 10, 47) });
    expect(nextRun(j, at(9, 12))).toBe(at(9, 40, 47));
    expect(nextRun(j, at(9, 41))).toBe(at(10, 10, 47));
    expect(nextRun(job({ cron: '*/5 * * * *' }), at(9, 21, 30))).toBe(at(9, 25));
  });
  it('after two runs, the next one follows the gap Claude Code actually keeps (it runs a bit early each time)', () => {
    // fired 09:46:27 and 09:51:12: every 4m45s, so next 09:55:57 — not 09:52 from the cron and the first offset
    const j = job({ cron: '*/5 * * * *', firstAt: at(9, 27, 26), fires: 6, lastFireAt: at(9, 51, 12), gapMs: 285_000 });
    expect(nextRun(j, at(9, 51, 40))).toBe(at(9, 55, 57));
    // a run that is late (Claude Code waits while the session is busy): due, until one whole gap has passed
    expect(nextRun(j, at(9, 56, 30))).toBe(at(9, 55, 57));
    expect(nextText(nextRun(j, at(9, 56, 30))!, at(9, 56, 30))).toBe('due now');
    // a run missed (the machine slept): the next step of the same rhythm after now
    expect(nextRun(j, at(10, 3))).toBe(at(10, 5, 27));
    // the first run not done yet: the time Claude Code announced
    expect(nextRun(job({ cron: '*/5 * * * *', firstAt: at(9, 27, 26) }), at(9, 23))).toBe(at(9, 27, 26));
  });
  it('a /loop wake-up and a one-shot job: the time Claude Code said; unknown otherwise', () => {
    expect(nextRun(job({ via: 'loop', id: 'loop', nextAt: at(9, 50) }), at(9, 0))).toBe(at(9, 50));
    expect(nextRun(job({ recurring: false, nextAt: at(9, 30) }), at(9, 0))).toBe(at(9, 30));
    expect(nextRun(job({ cron: 'nonsense' }), at(9, 0))).toBeUndefined();
  });
});

describe('words', () => {
  it('what a job is: Claude Code\'s own words, or the cron; a /loop says so', () => {
    expect(scheduleWhat(job({ human: 'Every 5 minutes', cron: '*/5 * * * *' }))).toBe('Every 5 minutes');
    expect(scheduleWhat(job({ cron: '0 9 * * 1-5' }))).toBe('cron 0 9 * * 1-5');
    expect(scheduleWhat(job({ via: 'loop', id: 'loop' }))).toBe('/loop');
    expect(scheduleWhat(job({ recurring: false, human: 'Once at 9:30' }))).toBe('Once at 9:30');
  });
  it('when the next run is: clock time and how soon', () => {
    expect(nextText(at(9, 20), at(9, 17))).toBe('09:20 · in 3m');
    expect(nextText(at(10, 40), at(9, 17))).toBe('10:40 · in 1h 23m');
    expect(nextText(at(9, 17, 20), at(9, 17))).toBe('09:17 · in 20s');
    expect(nextText(at(9, 16), at(9, 17))).toBe('due now');
    expect(nextText(at(9, 0, 0, 4), at(9, 17))).toBe('Dec 4, 09:00 · in 23h 43m');
  });
  it('the card line: the soonest job first, how many there are', () => {
    const now = at(9, 17);
    expect(schedulesLine([job({ human: 'Every 5 minutes', cron: '*/5 * * * *' })], now)).toMatchObject({ text: 'Every 5 minutes · next 09:20 · in 3m', soonest: at(9, 20) });
    expect(schedulesLine([job({ id: 'a', human: 'Every hour', cron: '0 * * * *' }), job({ id: 'loop', via: 'loop', nextAt: at(9, 30) })], now))
      .toMatchObject({ text: '2 scheduled tasks · next 09:30 · in 13m', soonest: at(9, 30) });
    expect(schedulesLine([], now)).toBeNull();
    // the card's chip: the soonest time, and how many jobs when more than one
    expect(schedulesLine([job({ human: 'Every 5 minutes', cron: '*/5 * * * *' })], now)!.chip).toBe('⏱ 09:20');
    expect(schedulesLine([job({ id: 'a', human: 'Every hour', cron: '0 * * * *' }), job({ id: 'loop', via: 'loop', nextAt: at(9, 30) })], now)!.chip).toBe('⏱ 2 · 09:30');
    expect(schedulesLine([job({ via: 'loop', id: 'loop', nextAt: at(9, 0) })], now)!.chip).toBe('⏱ due now');
    expect(schedulesLine([job({ cron: 'nonsense' })], now)!.chip).toBe('⏱ scheduled');
  });
});
