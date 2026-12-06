import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/** Analysis chart kit: a card per question, a measured width, one tooltip per chart that follows hover and keyboard focus. */

export const DAY = 86_400_000;

/** A share 0…1 as "37%", "<1%" for a sliver, ">99%" for nearly all (never "100%" while something else has a share), "0%" for nothing. */
export function pctShare(v: number): string {
  const x = v * 100;
  if (x <= 0) return '0%';
  if (x < 1) return '<1%';
  if (x > 99 && x < 100) return '>99%';
  return `${x < 9.95 ? x.toFixed(1).replace(/\.0$/, '') : Math.round(x)}%`;
}
/** Points of a limit's %: "12.3%", "<0.1%" */
export function pctPts(v: number): string {
  if (v <= 0) return '0%';
  if (v < 0.1) return '<0.1%';
  return `${v < 10 ? v.toFixed(1).replace(/\.0$/, '') : Math.round(v)}%`;
}
/** Exact points for a tooltip: "31.5%" */
export const pctExact = (v: number) => (v > 0 && v < 0.1 ? '<0.1%' : `${v.toFixed(1)}%`);
/** "2 h 05 m", "45 m", "30 s" */
export function dur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} m`;
  const h = Math.floor(m / 60);
  return `${h} h ${String(m % 60).padStart(2, '0')} m`;
}
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Tue 24 Nov" for a YYYY-MM-DD local day */
export function dayName(day: string, weekday = true): string {
  const d = new Date(day + 'T00:00:00Z');
  return `${weekday ? WD[d.getUTCDay()] + ' ' : ''}${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
}
/** "Tue 24 Nov, 14:05" in the browser's zone */
export function when(ts: number, withTime = true): string {
  const d = new Date(ts);
  return `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${withTime ? `, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : ''}`;
}

/** The chart's drawable width: the container's real width, so charts fill the card at 1024 and 1280 alike. */
export function useWidth(min = 260, initial = 640) {
  // a callback ref: the measured element may appear only after the data loads
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, min]);
  return [ref, w] as const;
}

/** One card, one question: the question is the heading, a muted line says how it is computed. */
/** the Period switch at the top of Analysis (days); cards that follow it show it next to their question */
/** how the charts that follow the Period switch name it: "Last 30 days" or a custom range "23–27 Nov" */
export const PeriodContext = createContext<string | null>(null);

export function ChartCard({ id, question, how, span = 12, tools, children, busy, periodBound }: { id: string; question: string; how: ReactNode; span?: number; tools?: ReactNode; children: ReactNode; busy?: boolean;
  /** this chart follows the Period switch: say which period it shows */
  periodBound?: boolean }) {
  const [open, setOpen] = useState(false);
  const periodLabel = useContext(PeriodContext);
  return (
    <section className={`card acard${busy ? ' busy' : ''}`} style={{ gridColumn: `span ${span}` }} aria-labelledby={`aq-${id}`} data-chart={id}>
      <div className="ahead">
        <div className="aq">
          <h3 id={`aq-${id}`}>{question}<button type="button" className="ainfo" aria-label={`How this is computed: ${question}`} aria-expanded={open} aria-controls={`ah-${id}`} onClick={() => setOpen(o => !o)}>ⓘ</button>{periodBound && periodLabel !== null && <span className="aperiod">{periodLabel}</span>}</h3>
          <p className="how" id={`ah-${id}`} hidden={!open}>{how}</p>
        </div>
        {tools && <div className="atools">{tools}</div>}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="aempty" role="note">{children}</div>;
}

/** A segmented single choice (the app's .seg radiogroup). */
export function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; label: string; disabled?: boolean; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(o => <button key={String(o.v)} type="button" role="radio" aria-checked={value === o.v} className={value === o.v ? 'on' : ''} disabled={o.disabled} title={o.title} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  );
}

/** Tooltip content: the value leads, the label follows. */
export interface TipText { value: string; label: string; extra?: string[] }
const flat = (t: TipText) => [t.value, t.label, ...(t.extra ?? [])].join(' · ');

/**
 * One tooltip for a chart. `mark(text)` spreads hover + focus handlers and an accessible name onto a mark;
 * marks are one tab stop (the first), the arrow keys move between them (Left / Right jump `across`, Up / Down `cols`).
 */
export function useTips(cols?: number, across = 1) {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ t: TipText; x: number; y: number; edge: '' | 'start' | 'end' } | null>(null);
  const place = useCallback((el: Element, t: TipText) => {
    const host = box.current, b = host?.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (!host || !b) return;
    // the page may be zoomed (CSS zoom): rects are in screen px, left / top in the box's own px
    const k = host.offsetWidth ? b.width / host.offsetWidth : 1, w = b.width / k;
    const x = (r.left + r.width / 2 - b.left) / k;
    // near an edge the tooltip opens inwards (centred it would be cut off)
    setTip({ t, x, y: (r.top - b.top) / k, edge: x < 110 ? 'start' : x > w - 110 ? 'end' : '' });
  }, []);
  let first = true;
  const mark = (t: TipText) => {
    const tab = first ? 0 : -1;
    first = false;
    return {
      tabIndex: tab, 'data-mark': '', role: 'img', 'aria-label': flat(t),
      onMouseEnter: (e: React.MouseEvent) => place(e.currentTarget, t),
      onFocus: (e: React.FocusEvent) => place(e.currentTarget, t),
      onMouseLeave: () => setTip(null), onBlur: () => setTip(null),
    };
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? across : e.key === 'ArrowLeft' ? -across : e.key === 'ArrowDown' ? (cols ?? 1) : e.key === 'ArrowUp' ? -(cols ?? 1) : 0;
    const edge = e.key === 'Home' ? -1 : e.key === 'End' ? 1 : 0; // the first / the last mark (today)
    if ((!step && !edge) || !box.current) return;
    const marks = [...box.current.querySelectorAll<HTMLElement | SVGElement>('[data-mark]')];
    const i = marks.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    const next = edge ? marks[edge < 0 ? 0 : marks.length - 1] : marks[Math.min(marks.length - 1, Math.max(0, i + step))];
    (next as HTMLElement).focus();
  };
  const layer = (
    tip && <div className={`atip${tip.edge ? ` ${tip.edge}` : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
      <b>{tip.t.value}</b><span>{tip.t.label}</span>{tip.t.extra?.map(x => <span key={x} className="ax">{x}</span>)}
    </div>
  );
  return { box, mark, onKeyDown, layer };
}

/** Round axis steps from 0 to a top that covers max. */
export function ticks(max: number, target = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const p = 10 ** Math.floor(Math.log10(max / target));
  const step = [1, 2, 2.5, 5, 10, 20].map(m => m * p).find(x => Math.ceil(max / x - 1e-9) <= target + 1)!;
  const out: number[] = [];
  for (let v = 0; v < max + step - 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** "Thu 3 Dec, 16:52–22:09" on one day, "Thu 3 Dec, 21:00 – Fri 4 Dec, 08:00" across days */
export function whenRange(a: number, b: number): string {
  const da = new Date(a), db = new Date(b);
  if (da.toDateString() !== db.toDateString()) return `${when(a)} – ${when(b)}`;
  return `${when(a)}–${String(db.getHours()).padStart(2, '0')}:${String(db.getMinutes()).padStart(2, '0')}`;
}
