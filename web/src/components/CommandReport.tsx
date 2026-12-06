import type { ReactNode } from 'react';

/** What Claude Code's own commands print (/usage, /context …) comes as plain text in a chat; read it back into
 *  bars and lists, as Claude Code draws it in the terminal. Anything that does not look like such a report is left as text. */
export type ReportBlock =
  | { t: 'meter'; label: string; pct: number; reset?: string }
  | { t: 'share'; pct: number; text: string; hint?: string }
  | { t: 'tops'; label: string; items: { name: string; pct: number }[] }
  | { t: 'head'; text: string; sub?: string }
  | { t: 'text'; text: string };

const METER = /^(.{1,80}?):\s+(\d{1,3}(?:\.\d+)?)%\s+used(?:\s+·\s+resets\s+(.+))?$/i;
const SHARE = /^\s*(\d{1,3}(?:\.\d+)?)%\s{1,}(.+?)(?:\s+·\s+(.+))?$/;
const TOPS = /^\s*(Top [^:]{1,40}):\s+(.+)$/;
const ITEM = /^(.+?)\s+(\d{1,3}(?:\.\d+)?)%$/;

export function parseReport(text: string): ReportBlock[] | null {
  if (text.length > 20_000) return null;
  const out: ReportBlock[] = [];
  let meters = 0, shares = 0;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.trim().match(METER))) { meters++; out.push({ t: 'meter', label: m[1]!, pct: Number(m[2]), ...(m[3] ? { reset: m[3] } : {}) }); continue; }
    if ((m = line.match(TOPS))) {
      const items = m[2]!.split(/,\s+/).map(x => x.trim().match(ITEM)).filter((x): x is RegExpMatchArray => !!x).map(x => ({ name: x[1]!, pct: Number(x[2]) }));
      if (items.length) { out.push({ t: 'tops', label: m[1]!, items }); continue; }
    }
    if ((m = line.match(SHARE))) { shares++; out.push({ t: 'share', pct: Number(m[1]), text: m[2]!, ...(m[3] ? { hint: m[3] } : {}) }); continue; }
    const prev = out[out.length - 1];
    // the line right under a question heading is its subtitle ("Approximate · …")
    if (prev?.t === 'head' && prev.text.endsWith('?') && !prev.sub) { prev.sub = line.trim(); continue; }
    if (line.trim().endsWith('?') || /^Last \d+\s*\w+\b/.test(line.trim())) { out.push({ t: 'head', text: line.trim() }); continue; }
    out.push({ t: 'text', text: line.trim() });
  }
  return (meters >= 1 && meters + shares >= 2) || shares >= 3 ? out : null;
}

const level = (p: number) => (p >= 95 ? ' hot' : p >= 80 ? ' warn' : '');
/** "run /clear" → run <code>/clear</code> */
const withCode = (s: string): ReactNode[] => s.split(/(\/[a-z][\w:.-]*)/i).map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x));

export function Report({ blocks }: { blocks: ReportBlock[] }) {
  return (
    <div className="rp">
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'meter': return (
            <div key={i} className={`rp-meter${level(b.pct)}`}>
              <div className="rp-mh"><b>{b.label}</b><span className="mono">{Math.floor(b.pct)}% used</span></div>
              <div className="rp-bar" role="meter" aria-label={b.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={b.pct}><i style={{ width: `${Math.min(100, b.pct)}%` }} /></div>
              {b.reset && <small>Resets {b.reset}</small>}
            </div>);
          case 'share': return (
            <div key={i} className="rp-share">
              <span className="rp-pct mono">{b.pct}%</span>
              <span className="rp-st"><span className="rp-sbar" aria-hidden="true"><i style={{ width: `${Math.min(100, b.pct)}%` }} /></span>
                <span className="rp-sl"><span>{b.text}</span>{b.hint && <small> · {withCode(b.hint)}</small>}</span></span>
            </div>);
          case 'tops': return (
            <div key={i} className="rp-tops"><span className="rp-tl">{b.label.replace(/^Top /, '')}</span>
              {b.items.map((x, n) => <span key={n} className="rp-chip"><span>{x.name}</span><b className="mono">{x.pct}%</b></span>)}
            </div>);
          case 'head': return <div key={i} className="rp-head"><b>{b.text}</b>{b.sub && <small>{b.sub}</small>}</div>;
          default: return <p key={i} className="rp-text">{withCode(b.text)}</p>;
        }
      })}
    </div>
  );
}
