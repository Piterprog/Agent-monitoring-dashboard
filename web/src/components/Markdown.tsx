import { useState, type ReactNode } from 'react';
import { ContextView, parseContext, parseReport, Report } from './CommandReport';
import { webUrl } from '../statusline';

/** Small, safe markdown for agent answers: paragraphs, headings, **bold**, `code`, ``` blocks, - lists, | tables |.
 *  Text only — no HTML is ever injected. */
export function Md({ text, className = '' }: { text: string; className?: string }) {
  // what /usage and the like print: drawn as bars, as Claude Code does
  const context = !text.includes('```') ? parseContext(text) : null; // /context: its grid, drawn in color again
  if (context) return <div className={`txt md ${className}`}><ContextView r={context} /></div>;
  const report = !text.includes('```') ? parseReport(text) : null;
  if (report) return <div className={`txt md ${className}`}><Report blocks={report} /></div>;
  const blocks = text.split(/```/);
  return (
    <div className={`txt md ${className}`}>
      {blocks.map((b, i) => (i % 2
        ? <Code key={i} code={b.replace(/^\w*\n/, '')} />
        : b.split(/\n{2,}/).filter(x => x.trim()).map((para, k) => block(para.trim(), `${i}-${k}`))))}
    </div>
  );
}

function block(para: string, key: string): ReactNode {
  const lines = para.split('\n');
  if (lines.length >= 2 && lines.every(l => l.trim().startsWith('|'))) {
    const rows = lines.filter(l => !/^\s*\|?\s*:?-{2,}/.test(l.trim().replace(/^\|/, ''))).map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    const [head, ...body] = rows;
    if (head) {
      const rowHeads = !head[0]?.trim();
      const table = <table key={key}><thead><tr>{head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead><tbody>{body.map((r, n) => <tr key={n}>{r.map((c, m) => {
        const cls = c.length > 40 ? 'mdlong' : undefined, inner = <>{inline(c)}{pctCell(c)}</>;
        // an empty top-left cell means the first column names the rows: read it as their headers
        return m === 0 && rowHeads ? <th key={m} scope="row" className={cls}>{inner}</th> : <td key={m} className={cls}>{inner}</td>;
      })}</tr>)}</tbody></table>;
      const stack = stackOf(body);
      return stack ? <div key={key} className="mdtw">{stack}{table}</div> : table;
    }
    // lines that only look like a table (e.g. a file tree "|-- src"): plain text
  }
  const item = (l: string) => /^\s*([-*]|\d+\.) /.test(l);
  // a line of text with the list right under it (no blank line between): the line, then the list
  if (lines.length >= 2 && !item(lines[0]) && lines.slice(1).every(item)) return [block(lines[0], `${key}a`), block(lines.slice(1).join('\n'), `${key}b`)];
  if (lines.every(item)) return <ul key={key}>{lines.map((l, n) => <li key={n}>{inline(l.replace(/^\s*([-*]|\d+\.) /, ''))}</li>)}</ul>;
  if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) return <p key={key} className="h">{inline(lines[0].replace(/^#+\s*/, ''))}</p>;
  const p = <p key={key}>{lines.map((l, n) => <span key={n}>{n > 0 && <br />}{inline(l.replace(/^#+\s*/, ''))}</span>)}</p>;
  // /context: "**Tokens:** 505.8k / 1m (51%)" → a meter under it
  const tk = lines.map(l => l.trim().match(/^\*\*Tokens:\*\*\s*.+\((\d{1,3}(?:\.\d+)?)%\)$/)).find(Boolean);
  if (!tk) return p;
  const pct = Number(tk[1]);
  return [p, <div key={`${key}m`} className={`rp-bar mdctx${pct >= 80 ? ' warn' : ''}`} role="meter" aria-label="Context used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${Math.min(100, pct)}%` }} /></div>];
}

/** a table whose one percentage column adds up to the whole (/context's categories): one stacked bar with a legend */
const SEG = ['var(--run)', 'var(--brand)', 'var(--ok)', 'var(--wait)', 'color-mix(in srgb,var(--run) 45%,var(--brand))', 'color-mix(in srgb,var(--ok) 50%,var(--run))', 'var(--err)', 'var(--dim)'];
function stackOf(body: string[][]): ReactNode {
  if (body.length < 2 || body.length > 12) return null;
  const col = body[0]!.findIndex((_, i) => body.every(r => /^\d{1,3}(?:\.\d+)?%$/.test(r[i] ?? '')));
  if (col < 0) return null;
  const parts = body.map(r => ({ name: r[0] ?? '', pct: Number((r[col] ?? '').replace('%', '')) }));
  const sum = parts.reduce((a, b) => a + b.pct, 0);
  if (sum < 95 || sum > 105) return null;
  return <div className="mdstackw">
    <div className="mdstack" role="img" aria-label={parts.map(x => `${x.name} ${x.pct}%`).join(', ')}>{parts.map((x, i) => <i key={i} className="mdseg" title={`${x.name} · ${x.pct}%`} style={{ width: `${x.pct}%`, background: /free/i.test(x.name) ? 'transparent' : SEG[i % SEG.length] }} />)}</div>
    <div className="mdleg" aria-hidden="true">{parts.map((x, i) => <span key={i}><i style={{ background: /free/i.test(x.name) ? 'transparent' : SEG[i % SEG.length] }} />{x.name}</span>)}</div>
  </div>;
}

/** a cell that is just a percentage (e.g. /context's table) gets a small bar under it */
function pctCell(c: string): ReactNode {
  const m = c.match(/^(\d{1,3}(?:\.\d+)?)%$/);
  return m ? <span className="mdbar" aria-hidden="true"><i style={{ width: `${Math.min(100, Number(m[1]))}%` }} /></span> : null;
}

/** `code`, **bold** (with code and links inside) and [text](https://…) links — only http(s), opened in a new tab */
const LINK = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/;
function inline(s: string, k = ''): ReactNode[] {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/).map((t, i) => {
    if (t.startsWith('`') && t.endsWith('`') && t.length > 1) return <code key={k + i}>{t.slice(1, -1)}</code>;
    if (t.startsWith('**') && t.endsWith('**') && t.length > 3) return <b key={k + i}>{inline(t.slice(2, -2), `${k}${i}.`)}</b>;
    const m = LINK.exec(t), href = m ? webUrl(m[2]) : null; // parsed as the browser would: only http(s) becomes a link
    if (m && href) return <a key={k + i} href={href} target="_blank" rel="noopener noreferrer">{m[1]}</a>;
    return t;
  });
}

/** a code block with its own Copy (the copied text is the code only) */
function Code({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(code).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {}); };
  return <div className="md-code"><pre><code>{code}</code></pre><button type="button" className="md-copy" aria-label="Copy code" title="Copy" onClick={copy}>{done ? 'Copied' : 'Copy'}</button></div>;
}
