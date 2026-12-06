import { useState, type ReactNode } from 'react';
import { parseReport, Report } from './CommandReport';

/** Small, safe markdown for agent answers: paragraphs, headings, **bold**, `code`, ``` blocks, - lists, | tables |.
 *  Text only — no HTML is ever injected. */
export function Md({ text, className = '' }: { text: string; className?: string }) {
  // what /usage and the like print: drawn as bars, as Claude Code does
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
    if (head) return <table key={key}><thead><tr>{head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead><tbody>{body.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c)}{pctCell(c)}</td>)}</tr>)}</tbody></table>;
    // lines that only look like a table (e.g. a file tree "|-- src"): plain text
  }
  const item = (l: string) => /^\s*([-*]|\d+\.) /.test(l);
  // a line of text with the list right under it (no blank line between): the line, then the list
  if (lines.length >= 2 && !item(lines[0]) && lines.slice(1).every(item)) return [block(lines[0], `${key}a`), block(lines.slice(1).join('\n'), `${key}b`)];
  if (lines.every(item)) return <ul key={key}>{lines.map((l, n) => <li key={n}>{inline(l.replace(/^\s*([-*]|\d+\.) /, ''))}</li>)}</ul>;
  if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) return <p key={key} className="h">{inline(lines[0].replace(/^#+\s*/, ''))}</p>;
  return <p key={key}>{lines.map((l, n) => <span key={n}>{n > 0 && <br />}{inline(l.replace(/^#+\s*/, ''))}</span>)}</p>;
}

/** a cell that is just a percentage (e.g. /context's table) gets a small bar under it */
function pctCell(c: string): ReactNode {
  const m = c.match(/^(\d{1,3}(?:\.\d+)?)%$/);
  return m ? <span className="mdbar" aria-hidden="true"><i style={{ width: `${Math.min(100, Number(m[1]))}%` }} /></span> : null;
}

function inline(s: string): ReactNode[] {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((t, i) => (t.startsWith('`') && t.endsWith('`') && t.length > 1 ? <code key={i}>{t.slice(1, -1)}</code>
    : t.startsWith('**') && t.endsWith('**') && t.length > 3 ? <b key={i}>{t.slice(2, -2)}</b> : t));
}

/** a code block with its own Copy (the copied text is the code only) */
function Code({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  const copy = () => { void navigator.clipboard?.writeText(code).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {}); };
  return <div className="md-code"><pre><code>{code}</code></pre><button type="button" className="md-copy" aria-label="Copy code" title="Copy" onClick={copy}>{done ? 'Copied' : 'Copy'}</button></div>;
}
