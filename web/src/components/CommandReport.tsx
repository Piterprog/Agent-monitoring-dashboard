import type { CSSProperties, ReactNode } from 'react';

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

/* ── /context ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** What /context prints, read back from its plain text (the colors are stripped when it is stored): the grid glyphs
 *  are dropped and the grid is drawn again from the categories, in Claude Code's own colors. */
export interface ContextReport {
  model?: string; modelId?: string;
  total?: { used: string; max: string; pct: number };
  cats: { key: string; name: string; tokens: string; pct: number }[];
  notes: string[];
  tips: { title: string; save?: string; text?: string }[];
}

const GLYPH = /[⛁⛀⛶⛝]/g;
const CAT = /([⛁⛀⛶⛝])\s+([^⛁⛀⛶⛝:]{1,60}):\s+([\d.,]+[kKmM]?)\s+\((\d{1,3}(?:\.\d+)?)%\)\s*$/;
const TOTAL = /([\d.,]+[kKmM]?)\s*\/\s*([\d.,]+[kKmM]?)\s+tokens\s+\((\d{1,3}(?:\.\d+)?)%\)/;
const catKey = (name: string) => { const n = name.toLowerCase(); return n === 'free space' ? 'free' : n === 'autocompact buffer' ? 'buffer' : n.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); };

export function parseContext(text: string): ContextReport | null {
  if (text.length > 20_000) return null;
  const lines = text.split('\n');
  const first = lines.findIndex(l => l.trim());
  if (first < 0 || lines[first]!.trim().toLowerCase() !== 'context usage') return null;
  const r: ContextReport = { cats: [], notes: [], tips: [] };
  let inTips = false;
  for (const raw of lines.slice(first + 1)) {
    let m: RegExpMatchArray | null;
    if ((m = raw.match(CAT))) { r.cats.push({ key: catKey(m[2]!.trim()), name: m[2]!.trim(), tokens: m[3]!, pct: Number(m[4]) }); continue; }
    if (!r.total && (m = raw.match(TOTAL))) { r.total = { used: m[1]!, max: m[2]!, pct: Number(m[3]) }; continue; }
    const t = raw.replace(GLYPH, '').replace(/\s{2,}/g, ' ').trim();
    if (!t || /^estimated tokens by category$/i.test(t)) continue;
    if (/^suggestions$/i.test(t)) { inTips = true; continue; }
    if (inTips) {
      if ((m = t.match(/^ℹ\s+(.+?)(?:\s+→\s+(.+))?$/))) { r.tips.push({ title: m[1]!, ...(m[2] ? { save: m[2] } : {}) }); continue; }
      const last = r.tips[r.tips.length - 1];
      if (last) { last.text = last.text ? `${last.text} ${t}` : t; continue; }
    }
    if (!r.total && !r.model) { r.model = t; continue; }
    if (!r.total && !r.modelId) { r.modelId = t; continue; }
    r.notes.push(t);
  }
  return r.cats.length >= 3 ? r : null;
}

/** 100 cells in the categories' order: each one used at least one, the free space what is left, the buffer at the end */
export function contextCells(cats: ContextReport['cats']): string[] {
  const used = cats.filter(c => c.key !== 'free' && c.key !== 'buffer');
  const buffer = cats.find(c => c.key === 'buffer');
  const out: string[] = [];
  for (const c of used) for (let i = 0, n = Math.max(c.pct > 0 ? 1 : 0, Math.round(c.pct)); i < n; i++) out.push(c.key);
  const buf = buffer ? Math.round(buffer.pct) : 0;
  const cut = Math.max(0, 100 - buf);
  const cells = out.slice(0, cut);
  while (cells.length < cut) cells.push('free');
  for (let i = 0; i < buf && cells.length < 100; i++) cells.push('buffer');
  return cells;
}

/** Claude Code's own colors for its categories (others get a calm one) */
const CX_COLOR: Record<string, string> = {
  'system-prompt': 'rgb(136,136,136)', 'system-tools': 'rgb(153,153,153)', 'mcp-tools': 'rgb(8,145,178)',
  'mcp-server-instructions': 'rgb(22,163,74)', 'custom-agents': 'rgb(177,185,249)', 'memory-files': 'rgb(215,119,87)',
  skills: 'rgb(255,193,7)', messages: 'rgb(130,125,189)',
};
const OTHER = ['rgb(236,72,153)', 'rgb(20,184,166)', 'rgb(234,88,12)', 'rgb(99,102,241)'];
const cxColor = (key: string, i: number) => CX_COLOR[key] ?? (key === 'free' || key === 'buffer' ? undefined : OTHER[i % OTHER.length]);

export function ContextView({ r }: { r: ContextReport }) {
  const cells = contextCells(r.cats);
  const color = new Map(r.cats.map((c, i) => [c.key, cxColor(c.key, i)]));
  const sw = (key: string) => (color.get(key) ? { '--c': color.get(key) } as CSSProperties : undefined);
  const label = `Context: ${r.total ? `${r.total.used} of ${r.total.max} tokens, ${r.total.pct}% used. ` : ''}${r.cats.map(c => `${c.name} ${c.pct}%`).join(', ')}`;
  return (
    <div className="cx">
      <div className="cx-top">
        <div className="cx-grid" role="img" aria-label={label}>{cells.map((k, i) => <i key={i} className={`k-${k}`} style={sw(k)} />)}</div>
        <div className="cx-side">
          <div className="cx-h"><span className="cx-title">Context usage</span>{r.model && <b>{r.model}</b>}{r.modelId && <small className="mono">{r.modelId}</small>}</div>
          {r.total && <div className="cx-total mono">{`${r.total.used} / ${r.total.max} tokens · ${r.total.pct}%`}</div>}
          <ul className="cx-leg">{r.cats.map(c => <li key={c.key} className={`k-${c.key}`}><i className="cx-sw" style={sw(c.key)} aria-hidden="true" /><span>{c.name}</span><span className="mono">{c.tokens}</span><span className="mono">{c.pct}%</span></li>)}</ul>
        </div>
      </div>
      {r.notes.map((n, i) => <p key={i} className="rp-text">{withCode(n)}</p>)}
      {r.tips.length > 0 && <div className="cx-tips"><span className="cx-title">Suggestions</span>
        {r.tips.map((t, i) => <div key={i} className="cx-tip"><span aria-hidden="true">ℹ</span><div><b>{t.title}</b>{t.save && <small> → {t.save}</small>}{t.text && <p>{t.text}</p>}</div></div>)}
      </div>}
    </div>
  );
}
