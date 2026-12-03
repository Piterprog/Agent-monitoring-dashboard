import { useEffect, useMemo, useState } from 'react';
import type { LibraryEntry, LiveSession, Tip, TipTopic } from '@av/shared';
import { api } from '../api';
import { TipCard } from '../components/TipCard';
import { CopyButton } from '../components/CopyButton';
import { tipsBySession } from '../tips';
import type { TipHandlers } from '../tipHandlers';
import { shortPath } from '../format';

const TOPICS: [TipTopic | 'all', string][] = [['all', 'All'], ['context', 'Context'], ['models', 'Models'], ['agents', 'Agents'], ['skills', 'Skills'], ['workflow', 'Workflow'], ['permissions', 'Permissions'], ['plugins', 'Plugins']];
export const EMPTY_NOW = 'Nothing to fix right now. Tips appear here when your sessions show a habit worth changing.';

/** a Library entry as a tip, for Ask Claude (no rule, no session: the picker asks which session) */
const asTip = (e: LibraryEntry): Tip => ({ key: `lib:${e.id}`, rule: 'library', level: 'idea', topic: e.topic, subject: '*', title: e.title, why: e.body, action: e.action!, docUrl: e.docUrl, firedAt: 0 });

function LibraryCard({ e, handlers }: { e: LibraryEntry; handlers: TipHandlers }) {
  const a = e.action;
  return (
    <article className="libcard" aria-label={e.title}>
      <h4>{e.title}</h4>
      <p>{e.body}</p>
      {a && a.kind !== 'open' && <div className="tc-act">
        <code className={`tc-code${a.kind === 'prompt' ? ' prompt' : ''}`}>{a.text}</code>
        <div className="tc-btns">
          {a.kind === 'prompt' && <button type="button" className="btn tiny primary" onClick={() => handlers.ask(asTip(e))} disabled={!!handlers.askDisabled(asTip(e))} title={handlers.askDisabled(asTip(e)) ?? 'Put this prompt in a session\'s chat: read it, edit it, then send'}>Ask Claude</button>}
          <CopyButton text={a.text} label={a.kind === 'prompt' ? 'Copy prompt' : 'Copy command'} />
        </div>
      </div>}
      <div className="tc-links">{a?.kind === 'open' && a.route && <a href={a.route}>{a.text} →</a>}<a href={e.docUrl} target="_blank" rel="noopener noreferrer">Docs ↗</a></div>
    </article>
  );
}

/**
 * Tips: what your own sessions call for now (For you now), habits picked up, and the Library of everything worth
 * knowing about Claude Code (verified against the docs, searchable).
 */
export function Tips({ tips, sessions, handlers, onOpenSession }: { tips: Tip[] | undefined; sessions: LiveSession[]; handlers: TipHandlers; onOpenSession: (id: string) => void }) {
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [picked, setPicked] = useState<{ rule: string; subject: string; at: number; text: string }[]>([]);
  const [q, setQ] = useState('');
  const [topic, setTopic] = useState<TipTopic | 'all'>('all');
  useEffect(() => { let on = true; void api.tipLibrary().then(l => { if (on) setLibrary(l); }).catch(() => {}); void api.tipsPicked().then(p => { if (on) setPicked(p); }).catch(() => {}); return () => { on = false; }; }, []);
  const g = useMemo(() => tipsBySession(tips ?? []), [tips]);
  const byId = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return library.filter(e => (topic === 'all' || e.topic === topic) && words.every(w => `${e.title} ${e.body} ${e.action?.text ?? ''}`.toLowerCase().includes(w)));
  }, [library, q, topic]);
  const card = (t: Tip) => <TipCard key={t.key} tip={t} onAct={handlers.act} onMute={handlers.mute} onAsk={handlers.ask} askDisabled={handlers.askDisabled(t)} />;
  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h2>Tips</h2>
        <div className="psub">Habits worth changing, from your own sessions · every command checked against the Claude Code docs · nothing leaves this computer</div></div></div>
      <div className="tipsview">
        <section className="tips-now" aria-labelledby="tips-now-h">
          <h3 id="tips-now-h">For you now</h3>
          {!g.sessions.length && !g.account.length && <p className="tips-empty">{EMPTY_NOW}</p>}
          {g.sessions.map(({ sessionId, tips: ts }) => {
            const s = byId.get(sessionId);
            return <div key={sessionId} className="tips-group">
              <button type="button" className="tips-sess" onClick={() => onOpenSession(sessionId)} title={`Open this session${s ? ` · ${shortPath(s.cwd)}` : ''}`}>{s?.name ?? sessionId.slice(0, 8)} <span aria-hidden="true">→</span></button>
              <div className="tips-cards">{ts.map(card)}</div>
            </div>;
          })}
          {!!g.account.length && <div className="tips-group"><h4 className="tips-acc">Across your sessions</h4><div className="tips-cards">{g.account.map(card)}</div></div>}
          {!!picked.length && <div className="tips-picked" aria-label="Habits picked up"><h4>Habits picked up</h4>
            <ul>{picked.map(p => <li key={`${p.rule}:${p.subject}`}><span aria-hidden="true">✓</span> {p.text}</li>)}</ul></div>}
        </section>
        <section className="tips-lib" aria-labelledby="tips-lib-h">
          <h3 id="tips-lib-h">Library</h3>
          <div className="lib-bar">
            <input type="search" className="lib-q" aria-label="Search the Library" placeholder="Search: compact, sub-agents, plugins…" value={q} onChange={e => setQ(e.target.value)} />
            <div className="lib-topics" role="group" aria-label="Topics">
              {TOPICS.map(([id, label]) => <button key={id} type="button" className={`chip${topic === id ? ' on' : ''}`} aria-pressed={topic === id} onClick={() => setTopic(id)}>{label}</button>)}
            </div>
          </div>
          {shown.length ? <div className="lib-grid">{shown.map(e => <LibraryCard key={e.id} e={e} handlers={handlers} />)}</div>
            : library.length ? <p className="tips-empty">No entry matches. Try another word or topic.</p> : null}
        </section>
      </div>
    </>
  );
}
