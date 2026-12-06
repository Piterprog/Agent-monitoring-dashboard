import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { LimitsBar, limitRows, resetLabel } from './LimitsBar';
import { valueLine } from '../plan';

const at = (h: number, m: number) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.getTime(); };
const NOW = at(14, 48), RESET = at(18, 0);

describe('LimitsBar', () => {
  it('used %, when it resets and in how long', () => {
    const { container } = render(<LimitsBar label="5-hour" window={{ usedPct: 42, resetsAt: RESET }} now={NOW} />);
    expect(container.textContent).toContain('42% used');
    expect(container.textContent).toContain('Resets 18:00 (in 3h 12m)');
  });
  it('forecast: runs out before the reset', () => {
    const { container } = render(<LimitsBar label="5-hour" window={{ usedPct: 60, resetsAt: RESET }} forecast={{ ratePctPerHour: 22, runsOutAt: at(16, 40), beforeReset: true }} now={NOW} />);
    expect(container.textContent).toContain('runs out ≈16:40 — before the reset');
    expect(container.textContent).not.toContain('at this pace');
  });
  it('forecast: lasts until the reset; not enough data yet', () => {
    expect(render(<LimitsBar label="w" window={{ usedPct: 10, resetsAt: RESET }} forecast={{ ratePctPerHour: 1, runsOutAt: at(23, 0), beforeReset: false }} now={NOW} />).container.textContent).toContain('lasts until the reset');
    expect(render(<LimitsBar label="w" window={{ usedPct: 10, resetsAt: RESET }} forecast={{ insufficient: true }} now={NOW} />).container.textContent).toContain('not enough data yet');
  });
  it('a forecast or reset on another day shows the weekday', () => {
    const wd = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short' });
    const dayAt = (days: number, h: number, m: number) => { const d = new Date(NOW); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
    const out = dayAt(2, 7, 13), reset = dayAt(6, 18, 0);
    const { container } = render(<LimitsBar label="weekly" window={{ usedPct: 70, resetsAt: reset }} forecast={{ ratePctPerHour: 2, runsOutAt: out, beforeReset: true }} now={NOW} />);
    expect(container.textContent).toContain(`runs out ≈${wd(out)} 07:13 — before the reset`);
    expect(container.textContent).toContain(`Resets ${wd(reset)} 18:00 (in 6d`);
  });
  it('colour: ≥ 80% warn, ≥ 95% hot', () => {
    expect(render(<LimitsBar label="w" window={{ usedPct: 81, resetsAt: RESET }} now={NOW} />).container.querySelector('.limbar')!.className).toContain('warn');
    expect(render(<LimitsBar label="w" window={{ usedPct: 96, resetsAt: RESET }} now={NOW} />).container.querySelector('.limbar')!.className).toContain('hot');
  });
});

describe('LimitsBar after the reset', () => {
  it('a window whose reset has passed says so instead of showing the old percentage', () => {
    const { container } = render(<LimitsBar label="5-hour" window={{ usedPct: 85, resetsAt: NOW - 60_000 }} now={NOW} />);
    expect(container.textContent).toContain('reset — waiting for a new reading');
    expect(container.textContent).not.toContain('85%');
  });
});

describe('valueLine', () => {
  it('30 kept days: API-equivalent against the plan price', () => {
    expect(valueLine(841, 200, 30)).toBe('last 30 days at API prices $841 = 4.2× your plan ($200 / month)');
  });
  it('fewer kept days: the plan price is prorated and it says so', () => {
    expect(valueLine(390, 200, 14)).toBe('last 14 days at API prices $390 vs $93 of your plan');
  });
  it('no price (Team without a seat price, API key): no line', () => {
    expect(valueLine(841, null, 30)).toBeNull();
  });
  it('says "last day" for 1-day retention and "last N days" otherwise', () => {
    expect(valueLine(30, 200, 1)).toBe('last day at API prices $30 vs $7 of your plan');
    expect(valueLine(60, 200, 7)).toMatch(/^last 7 days at API prices /);
  });
});

describe('LimitsBar at 100%', () => {
  it('says the limit is reached, not that it runs out now "before the reset"', () => {
    const { container } = render(<LimitsBar label="5-hour" window={{ usedPct: 100, resetsAt: RESET }} forecast={{ ratePctPerHour: 30, runsOutAt: NOW, beforeReset: true }} now={NOW} />);
    expect(container.textContent).toContain('limit reached — until the reset');
    expect(container.textContent).not.toContain('runs out');
  });
});

describe('LimitsBar rounding', () => {
  it('99.6% is not shown as 100% or "limit reached"; the % never runs ahead of the warnings (floor)', () => {
    const c = render(<LimitsBar label="5-hour" window={{ usedPct: 99.6, resetsAt: RESET }} forecast={{ ratePctPerHour: 1, runsOutAt: RESET + 3_600_000, beforeReset: false }} now={NOW} />).container;
    expect(c.textContent).toContain('99%');
    expect(c.textContent).not.toContain('limit reached');
    expect(c.querySelector('.limbar')!.className).toContain('hot');
    const w = render(<LimitsBar label="w" window={{ usedPct: 94.6, resetsAt: RESET }} now={NOW} />).container;
    expect(w.textContent).toContain('94%');
    expect(w.querySelector('.limbar')!.className).toContain('warn');
    expect(w.querySelector('.limbar')!.className).not.toContain('hot');
    expect(render(<LimitsBar label="w" window={{ usedPct: 79.9, resetsAt: RESET }} now={NOW} />).container.querySelector('.limbar')!.className).not.toContain('warn');
  });
});

describe('LimitsBar: reading the limit against the clock', () => {
  const H = 3_600_000;
  it('lasting until the reset says where it ends up at this pace', () => {
    // 10% used, 2%/h, reset in 3h12m → ≈ 16% by then
    const c = render(<LimitsBar label="w" window={{ usedPct: 10, resetsAt: RESET }} forecast={{ ratePctPerHour: 2, runsOutAt: RESET + 40 * H, beforeReset: false }} now={NOW} />).container;
    expect(c.textContent).toContain('lasts until the reset (≈16%)');
  });
  it('a marker on the bar shows how much of the window has passed; the detail is the bar\'s tooltip (keyboard-reachable), not a line', () => {
    // 5-hour window, reset in 3h12m → 1h48m gone = 36%
    const c = render(<LimitsBar label="5-hour" window={{ usedPct: 15, resetsAt: RESET }} lengthMs={5 * H} now={NOW} />).container;
    const mark = c.querySelector('.lb-now') as HTMLElement;
    expect(mark.style.left).toBe('36%');
    const bar = c.querySelector('.lbar') as HTMLElement;
    expect(bar.title).toContain('36% of the window gone, 15% used');
    expect(bar.tabIndex).toBe(0);
    expect(bar.getAttribute('role')).toBe('meter');
    expect(bar.getAttribute('aria-valuenow')).toBe('15');
    expect(c.textContent).not.toContain('of the window gone');
  });
  it('weekly: what is left per day until the reset, in the bar\'s tooltip', () => {
    const reset = NOW + 5 * 24 * H; // 2 of 7 days gone
    const c = render(<LimitsBar label="week" window={{ usedPct: 25, resetsAt: reset }} lengthMs={7 * 24 * H} now={NOW} />).container;
    expect((c.querySelector('.lbar') as HTMLElement).title).toContain('29% of the window gone, 25% used · 75% left ≈ 15% a day');
  });
  it('the API-equivalent $ of this window and what 1% of the limit cost: a tooltip on the % (focusable), not a line', () => {
    const c = render(<LimitsBar label="week" window={{ usedPct: 25, resetsAt: NOW + 5 * 24 * H }} lengthMs={7 * 24 * H} costUsd={150} now={NOW} />).container;
    const pct = c.querySelector('.lb-pct') as HTMLElement;
    expect(pct.title).toContain('$150.00 at API prices in Claude Code this window ≈ $6.00 per 1%');
    expect(pct.tabIndex).toBe(0);
    expect(c.textContent).not.toContain('per 1%');
  });
  it('no $ tooltip under 1% used or without a cost', () => {
    const tip = (el: Element) => (el.querySelector('.lb-pct') as HTMLElement).title;
    expect(tip(render(<LimitsBar label="w" window={{ usedPct: 0.5, resetsAt: RESET }} costUsd={3} now={NOW} />).container)).not.toContain('per 1%');
    expect(tip(render(<LimitsBar label="w" window={{ usedPct: 30, resetsAt: RESET }} now={NOW} />).container)).not.toContain('per 1%');
  });
  it('one compact meta line under the bar: reset and forecast', () => {
    const c = render(<LimitsBar label="5-hour" window={{ usedPct: 10, resetsAt: RESET }} forecast={{ ratePctPerHour: 2, runsOutAt: null, beforeReset: false }} lengthMs={5 * H} costUsd={20} now={NOW} />).container;
    const subs = c.querySelectorAll('.lb-sub');
    expect(subs).toHaveLength(1);
    expect(subs[0].textContent).toBe('Resets 18:00 (in 3h 12m) · lasts until the reset (≈16%)');
  });
  it('an info note on the label is a focusable tooltip', () => {
    const c = render(<LimitsBar label="5-hour" info="The whole account" window={{ usedPct: 10, resetsAt: RESET }} now={NOW} />).container;
    const i = c.querySelector('.lb-info') as HTMLElement;
    expect(i.title).toBe('The whole account');
    expect(i.getAttribute('aria-label')).toBe('The whole account');
    expect(i.tabIndex).toBe(0);
  });
});

describe('LimitsBar forecast colour follows severity', () => {
  const H = 3_600_000;
  const fcClass = (usedPct: number, runsOutIn: number, resetsIn = 6 * 24 * H) =>
    render(<LimitsBar label="weekly" window={{ usedPct, resetsAt: NOW + resetsIn }} forecast={{ ratePctPerHour: 1, runsOutAt: NOW + runsOutIn, beforeReset: true }} now={NOW} />)
      .container.querySelector('.lb-fc')!.className;
  it('below 50% used and more than a day to go: informational (note), not red', () => {
    const c = fcClass(25, 3 * 24 * H);
    expect(c).toContain('note');
    expect(c).not.toContain('bad');
  });
  it('from 50% used (the early-warning threshold): red', () => {
    const c = fcClass(50, 3 * 24 * H);
    expect(c).toContain('bad');
    expect(c).not.toContain('note');
  });
  it('24 h or less before running out: red even below 50%', () => {
    expect(fcClass(25, 24 * H)).toContain('bad');
    expect(fcClass(25, 5 * H, 2 * 24 * H)).toContain('bad');
  });
  it('the wording stays the same in both tones', () => {
    const t = render(<LimitsBar label="weekly" window={{ usedPct: 25, resetsAt: NOW + 6 * 24 * H }} forecast={{ ratePctPerHour: 1, runsOutAt: NOW + 3 * 24 * H, beforeReset: true }} now={NOW} />).container.textContent;
    expect(t).toMatch(/runs out ≈.* — before the reset/);
  });
  it('lasts until the reset: neither tone', () => {
    const c = render(<LimitsBar label="w" window={{ usedPct: 25, resetsAt: RESET }} forecast={{ ratePctPerHour: 1, runsOutAt: null, beforeReset: false }} now={NOW} />).container.querySelector('.lb-fc')!.className;
    expect(c).not.toContain('note');
    expect(c).not.toContain('bad');
  });
});

describe('Claude Code /usage wording', () => {
  it('the session row resets at a time; week rows always with the date ("Resets Dec 4, 3:00")', () => {
    const d = new Date(2026, 11, 4, 3, 0).getTime(), now = new Date(2026, 11, 1, 10, 0).getTime();
    expect(resetLabel(d, true, now)).toBe('Resets Dec 4, 3:00');
    expect(resetLabel(new Date(2026, 11, 1, 13, 30).getTime(), false, now)).toBe('Resets 13:30');
    expect(resetLabel(new Date(2026, 11, 1, 13, 30).getTime(), true, now)).toBe('Resets Dec 1, 13:30');
  });
  it('a week bar shows "N% used" and the date in its reset', () => {
    const reset = new Date(NOW + 3 * 86_400_000); reset.setHours(3, 0, 0, 0);
    const c = render(<LimitsBar label="Current week (all models)" window={{ usedPct: 33.9, resetsAt: reset.getTime() }} lengthMs={7 * 86_400_000} now={NOW} />).container;
    expect(c.querySelector('.lb-pct')!.textContent).toBe('33% used');
    expect(c.querySelector('.lb-sub')!.textContent).toMatch(new RegExp(`^Resets ${reset.toLocaleDateString('en-US', { month: 'short' })} ${reset.getDate()}, 3:00 \\(in `));
  });
  it('limitRows: the rows Claude Code shows, in its order and names, only those with data', () => {
    const R = NOW + 86_400_000;
    const rows = limitRows({ ts: NOW, stale: false, fiveHour: { usedPct: 10, resetsAt: R }, sevenDay: { usedPct: 20, resetsAt: R }, sevenDaySonnet: { usedPct: 5, resetsAt: R },
      modelScoped: [{ name: 'Fable', usedPct: 1, resetsAt: R }], forecast: { fiveHour: { insufficient: true } } });
    expect(rows.map(r => [r.key, r.title, r.week])).toEqual([
      ['fiveHour', 'Current session', false], ['sevenDay', 'Current week (all models)', true], ['sevenDaySonnet', 'Current week (Sonnet only)', true], ['model:Fable', 'Current week (Fable)', true]]);
    expect(rows[0].forecast).toEqual({ insufficient: true });
    expect(rows[0].lengthMs).toBe(5 * 3_600_000);
    expect(limitRows({ ts: NOW, stale: false, sevenDay: { usedPct: 3, resetsAt: R } }).map(r => r.key)).toEqual(['sevenDay']);
    // after an early reset the window runs from the reset: the marker says how much of THAT has passed
    expect(limitRows({ ts: NOW, stale: false, sevenDay: { usedPct: 3, resetsAt: R }, earlyReset: { sevenDay: { at: NOW - 3_600_000, fromPct: 99 } } })[0]!.lengthMs).toBe(R - (NOW - 3_600_000));
    // an Opus-only week from the older field, unless model_scoped already names Opus
    expect(limitRows({ ts: NOW, stale: false, sevenDayOpus: { usedPct: 3, resetsAt: R } }).map(r => r.title)).toEqual(['Current week (Opus only)']);
    expect(limitRows({ ts: NOW, stale: false, sevenDayOpus: { usedPct: 3, resetsAt: R }, modelScoped: [{ name: 'Opus', usedPct: 3, resetsAt: R }] }).map(r => r.title)).toEqual(['Current week (Opus)']);
  });
});
