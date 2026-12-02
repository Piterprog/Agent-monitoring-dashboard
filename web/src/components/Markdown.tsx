import type { ReactNode } from 'react';

/** Small, safe markdown for agent answers: paragraphs, headings, **bold**, `code`, ``` blocks, - lists, | tables |.
 *  Text only — no HTML is ever injected. */
export function Md({ text, className = '' }: { text: string; className?: string }) {
  const blocks = text.split(/```/);
  return (
    <div className={`txt md ${className}`}>
      {blocks.map((b, i) => (i % 2
        ? <pre key={i}><code>{b.replace(/^\w*\n/, '')}</code></pre>
        : b.split(/\n{2,}/).filter(x => x.trim()).map((para, k) => block(para.trim(), `${i}-${k}`))))}
    </div>
  );
}

function block(para: string, key: string): ReactNode {
  const lines = para.split('\n');
  if (lines.length >= 2 && lines.every(l => l.trim().startsWith('|'))) {
    const rows = lines.filter(l => !/^\s*\|?\s*:?-{2,}/.test(l.trim().replace(/^\|/, ''))).map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    const [head, ...body] = rows;
    if (head) return <table key={key}><thead><tr>{head.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead><tbody>{body.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c)}</td>)}</tr>)}</tbody></table>;
    // lines that only look like a table (e.g. a file tree "|-- src"): plain text
  }
  const item = (l: string) => /^\s*([-*]|\d+\.) /.test(l);
  // a line of text with the list right under it (no blank line between): the line, then the list
  if (lines.length >= 2 && !item(lines[0]) && lines.slice(1).every(item)) return [block(lines[0], `${key}a`), block(lines.slice(1).join('\n'), `${key}b`)];
  if (lines.every(item)) return <ul key={key}>{lines.map((l, n) => <li key={n}>{inline(l.replace(/^\s*([-*]|\d+\.) /, ''))}</li>)}</ul>;
  if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) return <p key={key} className="h">{inline(lines[0].replace(/^#+\s*/, ''))}</p>;
  return <p key={key}>{lines.map((l, n) => <span key={n}>{n > 0 && <br />}{inline(l.replace(/^#+\s*/, ''))}</span>)}</p>;
}

function inline(s: string): ReactNode[] {
  return s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((t, i) => (t.startsWith('`') && t.endsWith('`') && t.length > 1 ? <code key={i}>{t.slice(1, -1)}</code>
    : t.startsWith('**') && t.endsWith('**') && t.length > 3 ? <b key={i}>{t.slice(2, -2)}</b> : t));
}
