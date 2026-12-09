import { useState } from 'react';
import type { ClaudeCodeNews as News } from '@av/shared';
import { CopyButton } from './CopyButton';

const CHANGELOG = 'https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md';
const SHOW = 3;
/** `code` in a changelog note, as code */
const md = (t: string) => t.split(/(`[^`]+`)/).map((p, i) => p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p);

function Release({ r, first }: { r: News['releases'][number]; first: boolean }) {
  // the newest release shows its first notes; older ones are one line until opened
  const [mode, setMode] = useState<'none' | 'some' | 'all'>(first ? 'some' : 'none');
  const notes = mode === 'all' ? r.notes : mode === 'some' ? r.notes.slice(0, SHOW) : [];
  return (
    <li className={`ccn-rel${mode === 'none' ? ' shut' : ''}`}>
      <h3>{r.version}{mode === 'none' && <button type="button" className="linkbtn" aria-expanded={false} onClick={() => setMode('all')}>{r.notes.length} change{r.notes.length === 1 ? '' : 's'}</button>}</h3>
      {!!notes.length && <ul>{notes.map((n, i) => <li key={i} className={/^fixed\b/i.test(n) ? 'fix' : 'add'}>{md(n)}</li>)}</ul>}
      {mode === 'some' && r.notes.length > SHOW && <button type="button" className="linkbtn" aria-expanded={false} onClick={() => setMode('all')}>Show all {r.notes.length} changes</button>}
      {mode === 'all' && <button type="button" className="linkbtn" aria-expanded onClick={() => setMode(first ? 'some' : 'none')}>Show fewer</button>}
    </li>
  );
}

/** What is new in Claude Code (the version check is on): your version, how far behind, and the newer releases' notes. */
export function ClaudeCodeNews({ news, update }: { news: News; /** Update Claude Code (in place of the command to copy) */ update?: React.ReactNode }) {
  if (!news.enabled || !news.releases.length) return null;
  const behind = news.behind > 0;
  return (
    <section className={`ccnews${behind ? ' behind' : ''}`} aria-labelledby="ccn-h">
      <div className="ccn-head">
        <h2 id="ccn-h">What’s new in Claude Code</h2>
        <span className="ccn-st">{news.installed
          ? behind ? <>You run {news.installed} · <b>{news.behind}{news.more ? '+' : ''} release{news.behind === 1 && !news.more ? '' : 's'} behind</b></> : <>You run {news.installed} · up to date</>
          : <>Latest {news.latest}</>}</span>
      </div>
      {update ?? (behind && <div className="ccn-upd"><code>claude update</code><CopyButton text="claude update" label="Copy command" /></div>)}
      <ol className="ccn-list">{news.releases.map((r, i) => <Release key={r.version} r={r} first={i === 0} />)}</ol>
      <a className="ccn-link" href={CHANGELOG} target="_blank" rel="noopener noreferrer">Full changelog ↗</a>
    </section>
  );
}
