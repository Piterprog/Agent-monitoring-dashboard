import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { useRef } from 'react';
import type { AvEvent } from '@av/shared';
import { createTicker, easeOut, tweenAt } from './ticker';
import { traceBuckets, tracePath, traceMode, traceY, TRACE_N, TRACE_B, TRACE_H } from './trace';
import { Trace } from './LiveTrace';
import { trackState, trackSeen, trackDone } from './track';
import { staggerDelay } from './intro';
import { Num, plusDelta } from './Num';
import { TickerText } from './TickerText';
import { CtxRing, ringOffset, RING_C } from './CtxRing';
import { flipDeltas, useFlip } from './useFlip';
import { motionAllowed } from './env';

const setReduced = (on: boolean) => { window.matchMedia = ((q: string) => ({ matches: on && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia; };
afterEach(() => { setReduced(false); });

describe('shared ticker', () => {
  it('runs one frame loop for all jobs and stops when none is left', () => {
    const frames: ((t: number) => void)[] = [];
    const raf = vi.fn((f: (t: number) => void) => { frames.push(f); return frames.length; });
    const tk = createTicker(raf);
    let a = 0, b = 0;
    tk.add(() => ++a < 3); tk.add(() => ++b < 1);
    expect(raf).toHaveBeenCalledTimes(1); // two jobs, one loop
    frames.shift()!(16); expect([a, b]).toEqual([1, 1]); expect(tk.size()).toBe(1);
    frames.shift()!(32); frames.shift()!(48);
    expect(a).toBe(3); expect(tk.size()).toBe(0); expect(frames).toHaveLength(0);
  });
  it('a removed job never runs again', () => {
    const frames: ((t: number) => void)[] = [];
    const tk = createTicker(f => { frames.push(f); return 1; });
    let n = 0; const off = tk.add(() => { n++; return true; });
    off(); frames.shift()?.(16);
    expect(n).toBe(0);
  });
  it('eases out and ends exactly on the target', () => {
    expect(easeOut(0)).toBe(0); expect(easeOut(1)).toBe(1); expect(easeOut(.5)).toBeGreaterThan(.5);
    expect(tweenAt(0, 100, 1000, 1000, 600)).toEqual({ v: 0, done: false });
    expect(tweenAt(0, 100, 1000, 1700, 600)).toEqual({ v: 100, done: true });
  });
});

describe('live trace', () => {
  const ev = (sessionId: string, ts: number, kind: AvEvent['kind'] = 'tool_call'): AvEvent => ({ id: `${sessionId}${ts}${kind}`, ts, sessionId, agentId: 'main', kind });
  it('counts actions per 10 s bucket over ~3 min, aligned to the clock, newest last; each session up to its own end', () => {
    const t = 1_000_000_000 + 4_000; // 4 s into a bucket
    const ends = new Map([['A', t], ['W', t - 60_000]]);
    const out = traceBuckets(ends, [ev('A', t - 1000), ev('A', t - 3000), ev('A', t - 5000), ev('A', t - 30_000), ev('A', t - 1000, 'tool_result'), ev('A', t - 10 * 60_000), ev('W', t - 61_000), ev('W', t - 1000)]);
    const a = out.get('A')!;
    expect(a).toHaveLength(TRACE_N);
    expect(a[TRACE_N - 1]).toBe(2); // t-1s, t-3s: this bucket (4 s in)
    expect(a[TRACE_N - 2]).toBe(1); // t-5s: previous bucket
    expect(a.reduce((x, y) => x + y)).toBe(4); // results and old actions do not count
    const w = out.get('W')!; // waiting: frozen at the moment it started to wait — later actions are not drawn
    expect(w[TRACE_N - 1]).toBe(1); expect(w.reduce((x, y) => x + y)).toBe(1);
  });
  it('draws a smooth path that never leaves the strip, with a flat run-out past the right edge', () => {
    const d = tracePath([0, 4, 0, 2], 4, 10, TRACE_H);
    expect(d.startsWith('M0 ')).toBe(true);
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const ys = nums.filter((_, i) => i % 2 === 1);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(1); expect(Math.max(...ys)).toBeLessThanOrEqual(TRACE_H - 1);
    expect(d.endsWith(`L50 ${traceY(2, 4)}`)).toBe(true); // two flat run-out steps at the newest value
    expect(traceY(0, 4)).toBeGreaterThan(traceY(4, 4)); // more activity is higher
  });
  it('maps every card state to one trace mode', () => {
    expect(traceMode('working')).toBe('live');
    expect(traceMode('approval')).toBe('held');
    expect(traceMode('turn')).toBe('cool');
    expect(traceMode('noresponse')).toBe('stalled');
    expect(traceMode('inactive')).toBe('flat');
    expect(traceMode('closed')).toBe('off');
  });
  it('a thin bar in the state colour, a sweeping highlight only while working (pure CSS: nothing redraws on new events); says the count for screen readers', () => {
    const vals = Array.from({ length: TRACE_N }, (_, i) => (i % 4 === 0 ? 3 : 0));
    const live = render(<Trace values={vals} max={3} mode="live" t={0} />).container.querySelector('.trace')!;
    expect(live.classList.contains('m-live')).toBe(true);
    expect(live.querySelector('.tbar')).not.toBeNull();
    expect(live.querySelector('svg')).toBeNull();
    expect(live.getAttribute('aria-label')).toMatch(/actions in the last 3 min/);
    const css = (require('node:fs') as typeof import('node:fs')).readFileSync(require('node:path').join(__dirname, '../styles/motion.css'), 'utf8');
    expect(css).toMatch(/\.trace\.m-live \.tbar::after\{[^}]*animation:tsweep/);
    expect(css).toMatch(/prefers-reduced-motion:reduce\)\{\.trace\.m-live \.tbar::after\{animation:none/);
  });
});

describe('what changed since the last render', () => {
  it('a state is "entered" only on an observed change, never on first sight, and stays entered until the next change', () => {
    const m = new Map();
    expect(trackState(m, 'a', 'working')).toBe(false);
    expect(trackState(m, 'a', 'working')).toBe(false);
    expect(trackState(m, 'a', 'approval')).toBe(true);
    expect(trackState(m, 'a', 'approval')).toBe(true); // a re-render keeps the class, so the one-time animation is not cut
  });
  it('a row is new only when its parent was already on screen, and only for a moment', () => {
    const m = new Map<string, number>();
    expect(trackSeen(m, 'S/a', 1000, false)).toBe(false); // first render: everything is just there
    expect(trackSeen(m, 'S/b', 2000, true)).toBe(true);
    expect(trackSeen(m, 'S/b', 2300, true)).toBe(true);
    expect(trackSeen(m, 'S/b', 3000, true)).toBe(false);
  });
  it('a sub-agent seen running then done lingers briefly; one already done on first sight does not', () => {
    const prev = new Map<string, string>(), at = new Map<string, number>();
    expect(trackDone(prev, at, 'x', 'done', 0)).toBeUndefined();
    trackDone(prev, at, 'y', 'running', 0);
    expect(trackDone(prev, at, 'y', 'done', 5000)).toBe(5000);
    expect(trackDone(prev, at, 'y', 'done', 5400)).toBe(5000);
  });
  it('first-load stagger: 30 ms a tile, capped at 500 ms', () => {
    expect(staggerDelay(0)).toBe(0); expect(staggerDelay(3)).toBe(90); expect(staggerDelay(40)).toBe(500);
  });
});

describe('rolling numbers', () => {
  it('shows the final value as text; a rise flashes the delta; reduced motion is instant and flashes nothing', () => {
    const { container, rerender } = render(<Num value={1000} format={n => `${n}`} delta={plusDelta(n => `${n}`)} />);
    expect(container.textContent).toBe('1000');
    rerender(<Num value={1500} format={n => `${n}`} delta={plusDelta(n => `${n}`)} />);
    expect(container.querySelector('.mdelta')?.textContent).toBe('+500');
    setReduced(true);
    rerender(<Num value={1800} format={n => `${n}`} delta={plusDelta(n => `${n}`)} />);
    expect(container.querySelector('.mdelta')).toBeNull();
    expect(container.querySelector('b')!.firstChild!.nodeValue).toBe('1800');
  });
  it('while tokens keep coming the delta rests between flashes, so the label under the number shows again; the rest is summed into the next flash', () => {
    vi.useFakeTimers();
    try {
      const f = (n: number) => `${n}`, d = plusDelta(f);
      const { container, rerender } = render(<Num value={1000} format={f} delta={d} />);
      const delta = () => container.querySelector('.mdelta')?.textContent ?? null;
      rerender(<Num value={1500} format={f} delta={d} />);
      expect(delta()).toBe('+500');
      act(() => { vi.advanceTimersByTime(500); });
      rerender(<Num value={1600} format={f} delta={d} />); // a rise during the flash does not restart it
      expect(delta()).toBe('+500');
      act(() => { vi.advanceTimersByTime(1000); });
      expect(delta()).toBeNull(); // the flash is over: the label is back
      rerender(<Num value={1650} format={f} delta={d} />); // still resting
      expect(delta()).toBeNull();
      act(() => { vi.advanceTimersByTime(3000); });
      rerender(<Num value={1660} format={f} delta={d} />);
      expect(delta()).toBe('+160'); // everything since the last flash
    } finally { vi.useRealTimers(); }
  });
  it('no delta for a fall or a tiny change', () => {
    const f = plusDelta(n => `${n}`);
    expect(f(-5)).toBeNull(); expect(f(0)).toBeNull(); expect(f(7)).toBe('+7');
  });
  it('motion is off with reduced motion or a hidden page', () => {
    setReduced(true); expect(motionAllowed()).toBe(false);
    setReduced(false);
    const hid = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    expect(motionAllowed()).toBe(false); hid.mockRestore();
  });
});

describe('current action ticker', () => {
  it('a new text slides in over the old one, which is gone afterwards; the same text never animates', () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<TickerText text="Bash make" />);
    expect(container.querySelector('.mtk-out')).toBeNull();
    rerender(<TickerText text="Bash make" />);
    expect(container.querySelector('.mtk-out')).toBeNull();
    rerender(<TickerText text="Read a.ts" />);
    expect(container.querySelector('.mtk-in')!.textContent).toBe('Read a.ts');
    expect(container.querySelector('.mtk-out')!.textContent).toBe('Bash make');
    expect(container.querySelector('.mtk-out')!.getAttribute('aria-hidden')).toBe('true');
    act(() => { vi.advanceTimersByTime(400); });
    expect(container.querySelector('.mtk-out')).toBeNull();
    vi.useRealTimers();
  });
});

describe('context ring', () => {
  it('fills by the % used; full and low get their tone; compacted shows the ↺ mark', () => {
    expect(ringOffset(0)).toBeCloseTo(RING_C); expect(ringOffset(100)).toBeCloseTo(0); expect(ringOffset(150)).toBeCloseTo(0);
    const { container, rerender } = render(<CtxRing pct={40} />);
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    rerender(<CtxRing pct={97} tone="full" />);
    expect(container.querySelector('.ring')!.classList.contains('full')).toBe(true);
    rerender(<CtxRing tone="compact" compactAt={5} />);
    expect(container.querySelector('.ring .rc')!.classList.contains('spin')).toBe(true); // a compaction arrived while on screen
    const fresh = render(<CtxRing tone="compact" compactAt={5} />);
    expect(fresh.container.querySelector('.ring .rc')!.classList.contains('spin')).toBe(false); // already compacted on first sight
    fresh.rerender(<CtxRing tone="compact" compactAt={5} />);
    expect(fresh.container.querySelector('.ring .rc')!.classList.contains('spin')).toBe(false);
    fresh.rerender(<CtxRing tone="compact" compactAt={9} />);
    expect(fresh.container.querySelector('.ring .rc')!.classList.contains('spin')).toBe(true);
  });
});

describe('FLIP', () => {
  it('deltas are old minus new position, in the element\'s own (unscaled) pixels; unmoved and new ones are skipped', () => {
    const before = new Map([['a', { left: 0, top: 0 }], ['b', { left: 100, top: 0 }]]);
    const after = new Map([['a', { left: 100, top: 0 }], ['b', { left: 100, top: 0 }], ['c', { left: 0, top: 0 }]]);
    expect(flipDeltas(before, after, 2)).toEqual([{ id: 'a', dx: -50, dy: 0 }]);
  });
  it('animates moved children with a transform (WAAPI), not with React state', () => {
    const anim = vi.fn();
    // a child's place is its index in the list (the DOM order), 300 px a row
    const top = (el: HTMLElement) => [...el.parentElement!.children].indexOf(el) * 300;
    function List({ order }: { order: string[] }) {
      const ref = useRef<HTMLDivElement>(null);
      useFlip(ref, order.join());
      return <div ref={ref}>{order.map(id => <div key={id} data-flip={id} ref={el => { if (el) { el.getBoundingClientRect = () => ({ left: 0, top: top(el), width: 10, height: 10 }) as DOMRect; Object.defineProperty(el, 'offsetWidth', { configurable: true, value: 10 }); el.animate = anim as unknown as HTMLElement['animate']; } }} />)}</div>;
    }
    const { rerender } = render(<List order={['a', 'b']} />);
    rerender(<List order={['b', 'a']} />);
    expect(anim).toHaveBeenCalledTimes(2);
    expect(anim.mock.calls.map(c => c[0][0].transform).sort()).toEqual(['translate(0px, -300px)', 'translate(0px, 300px)']);
    setReduced(true); anim.mockClear();
    rerender(<List order={['a', 'b']} />);
    expect(anim).not.toHaveBeenCalled();
  });
});

describe('trace head', () => {
  it('only a session that waits for you shows the (amber) head dot — not a working or finished one', () => {
    const vals = Array.from({ length: TRACE_N }, () => 1);
    expect(render(<Trace values={vals} max={3} mode="live" t={0} />).container.querySelector('.trace-h')).toBeNull();
    expect(render(<Trace values={vals} max={3} mode="cool" t={0} />).container.querySelector('.trace-h')).toBeNull();
    // no dot at the end of the line in any state: the card's pill and border already say it waits
    expect(render(<Trace values={vals} max={3} mode="held" t={0} />).container.querySelector('.trace-h')).toBeNull();
    expect(render(<Trace values={vals} max={3} mode="stalled" t={0} />).container.querySelector('.trace-h')).toBeNull();
  });
});
