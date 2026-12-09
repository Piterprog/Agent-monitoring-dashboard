import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LIBRARY_LEVELS, type ClaudeCodeNews as News, type LibraryEntry, type LibraryKind, type LibraryReport, type LiveSession, type Tip } from '@av/shared';
import { api } from '../api';
import { TipCard } from '../components/TipCard';
import { CopyButton } from '../components/CopyButton';
import { ClaudeCodeNews } from '../components/ClaudeCodeNews';
import { ClaudeCodeUpdateLive } from '../components/ClaudeCodeUpdate';
import { SkillMeter } from '../components/SkillMeter';
import { tipsByRule } from '../tips';
import type { TipHandlers } from '../tipHandlers';
import { shortPath } from '../format';
import { filterLibrary, habitProgress } from '../library';
import { learnFromHash } from '../route';

export const EMPTY_NOW = 'Nothing to fix right now. Tips appear here when your sessions show a habit worth changing.';
const LEVEL_LABEL = Object.fromEntries(LIBRARY_LEVELS.map(l => [l.id, l.label]));
const TABS: [LibraryKind, string, string][] = [
  ['guide', 'Guides', 'How each feature makes you better, step by step'],
  ['recipe', 'Recipes', 'Ready prompts for real work: read, edit, send'],
  ['skill', 'Write a skill', 'Write a procedure down once; Claude uses it every time'],
];

/** a Library entry as a tip, for Ask Claude (no rule, no session: the picker asks which session) */
const asTip = (e: LibraryEntry): Tip => ({ key: `lib:${e.id}`, rule: 'library', level: 'idea', topic: e.topic, subject: '*', title: e.title, why: e.body, action: e.action!, docUrl: e.docUrl, firedAt: 0 });

function Actions({ e, handlers }: { e: LibraryEntry; handlers: TipHandlers }) {
  const a = e.action;
  if (!a || a.kind === 'open') return null;
  const off = a.kind === 'prompt' ? handlers.askDisabled(asTip(e)) : undefined;
  return (
    <div className="tc-act">
      <code className={`tc-code${a.kind === 'prompt' ? ' prompt' : ''}`}>{a.text}</code>
      <div className="tc-btns">
        {a.kind === 'prompt' && <button type="button" className="btn tiny primary" onClick={() => handlers.ask(asTip(e))} disabled={!!off} title={off ?? 'Put this prompt in a session\'s chat: read it, edit it, then send'}>Ask Claude</button>}
        <CopyButton text={a.text} label={a.kind === 'prompt' ? 'Copy prompt' : 'Copy command'} />
      </div>
    </div>
  );
}

/** a guide's command, short, for its row: "/compact keep the plan…" → "/compact" */
const shortCmd = (e: LibraryEntry) => {
  if (e.action?.kind !== 'command') return undefined;
  const w = e.action.text.split(/\s+/);
  return w[0]!.startsWith('/') || w.length < 2 ? w[0] : `${w[0]} ${w[1]}`; // "claude --resume", not "claude"
};

/** One guide as a row: status, title, its command. A click opens what it is, the steps, the example, the action and the docs. */
function GuideRow({ e, report, open, current, onToggle, handlers, cardRef, fixed }: { e: LibraryEntry; report: LibraryReport; open: boolean; current: boolean; onToggle: () => void; handlers: TipHandlers; cardRef?: (el: HTMLElement | null) => void; fixed?: boolean }) {
  const h = e.habit ? report.habits[e.habit] : undefined;
  const st = !h ? 'unknown' : h.doing ? 'doing' : 'new';
  const cmd = shortCmd(e);
  const body = (
    <div className="gr-body" id={`gr-${e.id}`}>
      <p>{e.body}</p>
      {!!e.steps?.length && <ol className="gr-steps">{e.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>}
      {e.example && <pre className="lc-ex">{e.example}</pre>}
      <Actions e={e} handlers={handlers} />
      <div className="gr-links">
        {e.action?.kind === 'open' && e.action.route && <a href={e.action.route}>{e.action.text} →</a>}
        <a href={e.docUrl} target="_blank" rel="noopener noreferrer">Docs ↗</a>
      </div>
    </div>
  );
  return (
    <article ref={cardRef} className={`gr-row st-${st}${open ? ' open' : ''}${current ? ' current' : ''}`} aria-label={e.title} aria-current={current ? 'true' : undefined} data-entry={e.id}>
      {fixed ? <h3 className="gr-fixed">{e.title}</h3> : (
        <button type="button" className="gr-head" aria-expanded={open} aria-controls={`gr-${e.id}`} onClick={onToggle}>
          <span className="gr-mark" aria-hidden="true" />
          <span className="gr-t">{e.title}</span>
          {h && (h.doing
            ? <span className="lc-chip doing" title={h.evidence}>You do this</span>
            : <span className="lc-chip new" title={h.evidence}>New for you</span>)}
          {cmd && <code className="gr-cmd">{cmd}</code>}
          <span className="gr-chev" aria-hidden="true" />
        </button>)}
      {(open || fixed) && body}
    </article>
  );
}

/** One recipe as a tile: what it is for, the prompt (three lines), Ask Claude and Copy at the bottom (every tile the same). */
function RecipeTile({ e, current, handlers, cardRef }: { e: LibraryEntry; current: boolean; handlers: TipHandlers; cardRef?: (el: HTMLElement | null) => void }) {
  const a = e.action;
  const off = a?.kind === 'prompt' ? handlers.askDisabled(asTip(e)) : undefined;
  return (
    <article ref={cardRef} className={`rtile${current ? ' current' : ''}`} aria-label={e.title} aria-current={current ? 'true' : undefined} data-entry={e.id}>
      <h3>{e.title}</h3>
      <p>{e.body}</p>
      {a && a.kind === 'prompt' && <blockquote className="rt-prompt" title={a.text}><span>{a.text}</span></blockquote>}
      <div className="rt-act">
        {a?.kind === 'prompt' && <button type="button" className="btn tiny primary" onClick={() => handlers.ask(asTip(e))} disabled={!!off} title={off ?? 'Put this prompt in a session\'s chat: read it, edit it, then send'}>Ask Claude</button>}
        {a && a.kind !== 'open' && <CopyButton text={a.text} label={a.kind === 'prompt' ? 'Copy prompt' : 'Copy command'} />}
        <a className="rt-docs" href={e.docUrl} target="_blank" rel="noopener noreferrer">Docs ↗</a>
      </div>
    </article>
  );
}

/**
 * Tips: what your sessions call for now, your habits (what your own data shows you already do), the next habits that
 * pay off most for you, and the Library — guides on three levels, ready recipes, and how to write your own skill.
 * Everything is bundled and checked against the Claude Code docs; only the version check (on by default) goes online.
 */
const NOW_FIRST = 5;

export function Tips({ tips, sessions, handlers, onOpenSession }: { tips: Tip[] | undefined; sessions: LiveSession[]; handlers: TipHandlers; onOpenSession: (id: string) => void }) {
  const [report, setReport] = useState<LibraryReport | null>(null);
  const [news, setNews] = useState<News | null>(null);
  const [picked, setPicked] = useState<{ rule: string; subject: string; at: number; text: string }[]>([]);
  const [kind, setKind] = useState<LibraryKind>('guide');
  const [q, setQ] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const cards = useRef(new Map<string, HTMLElement>());
  useEffect(() => { let on = true; void api.tipLibrary().then(r => { if (on) setReport(r); }).catch(() => {}); void api.tipsPicked().then(p => { if (on) setPicked(p); }).catch(() => {}); void api.claudeCodeNews?.().then(n => { if (on) setNews(n); }).catch(() => {}); return () => { on = false; }; }, []);
  const [allNow, setAllNow] = useState(false);
  const byId = useMemo(() => new Map(sessions.map(s => [s.id, s])), [sessions]);
  const g = useMemo(() => tipsByRule(tips ?? [], id => byId.get(id)?.name), [tips, byId]);
  const entries = report?.entries ?? [];
  const habits = report?.habits ?? {};
  const progress = useMemo(() => habitProgress(entries, habits), [entries, habits]);

  /** open one entry: its tab, no filter hiding it, steps shown, scrolled to and marked */
  const show = useCallback((id: string) => {
    const e = entries.find(x => x.id === id);
    if (!e) return;
    setKind(e.kind); setQ(''); setOnlyNew(false);
    setOpen(o => new Set(o).add(id)); setCurrent(id);
  }, [entries]);
  useEffect(() => {
    if (!report) return;
    const fromHash = () => { const id = learnFromHash(window.location.hash); if (id) show(id); };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [report, show]);
  // the entry opened by "Show me how" or a link gets the focus too (its first control), so a keyboard user lands on it
  useEffect(() => {
    if (!current) return;
    const el = cards.current.get(current);
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    (el?.querySelector<HTMLElement>('button, a[href], [tabindex="0"]') ?? el)?.focus?.({ preventScroll: true });
  }, [current, kind]);

  const shown = useMemo(() => filterLibrary(entries, { kind, q, onlyNew, habits }), [entries, kind, q, onlyNew, habits]);
  /** the tabs pattern: one Tab stop; arrows (wrapping), Home and End move the focus and select */
  const tabKeys = (ev: React.KeyboardEvent) => {
    const i = TABS.findIndex(t => t[0] === kind), last = TABS.length - 1;
    const to = ev.key === 'ArrowRight' ? (i === last ? 0 : i + 1) : ev.key === 'ArrowLeft' ? (i === 0 ? last : i - 1) : ev.key === 'Home' ? 0 : ev.key === 'End' ? last : -1;
    if (to < 0) return;
    ev.preventDefault();
    const id = TABS[to]![0];
    setKind(id); setCurrent(null);
    document.getElementById(`lib-tab-${id}`)?.focus();
  };
  const toggle = (id: string) => setOpen(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const libCard = (e: LibraryEntry, fixed = false) => e.kind === 'recipe'
    ? <RecipeTile key={e.id} e={e} current={current === e.id} handlers={handlers} cardRef={el => { if (el) cards.current.set(e.id, el); else cards.current.delete(e.id); }} />
    : <GuideRow key={e.id} e={e} report={report!} open={open.has(e.id)} fixed={fixed} current={current === e.id} onToggle={() => toggle(e.id)} handlers={handlers}
    cardRef={el => { if (el) cards.current.set(e.id, el); else cards.current.delete(e.id); }} />;
  // a card for several sessions stands for each of their tips: Got it / Not now answers them all, not just the first
  const card = (t: Tip, inSessions?: React.ReactNode, keys: string[] = [t.key]) => <TipCard key={t.key} tip={t} onAct={(_k, a) => keys.forEach(k => handlers.act(k, a))} onMute={handlers.mute} onAsk={handlers.ask} askDisabled={handlers.askDisabled(t)} sessions={inSessions} />;
  const next = (report?.next ?? []).map(n => ({ ...n, e: entries.find(x => x.id === n.id) })).filter((n): n is { id: string; reason: string; e: LibraryEntry } => !!n.e);
  const ownSkill = habits['own-skill'];

  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h1>Tips</h1>
        <div className="psub">Habits worth changing, from your own sessions · every command checked against the Claude Code docs · your data never leaves this computer (only the version check, if on, asks GitHub)</div></div></div>
      <div className="tipsview">
        {report && progress.total > 0 && <div className="tips-top">
          <div className="habits">
            {report.skill && <SkillMeter skill={report.skill} entries={entries} onShow={show} />}
            <div className="hb-grp" role="group" aria-label="Your habits">
            <div className="hb-head">
              <span className="hb-k">Your habits</span>
              <span className="hb-n"><b>{progress.doing}</b> of {progress.total} habits</span>
              <span className="hb-sub">seen in your own sessions</span>
            </div>
            {!report.skill && <div className="hb-bar" aria-hidden="true"><i style={{ width: `${Math.round(100 * progress.doing / progress.total)}%` }} /></div>}
            <ul className="hb-levels">
              {LIBRARY_LEVELS.map(l => { const c = progress.levels[l.id]; return (
                <li key={l.id} data-level={l.id} title={l.hint}>
                  <span className="hb-l">{l.label}</span>
                  <span className="hb-c">{c.doing}/{c.total}</span>
                  <span className="hb-mini" aria-hidden="true"><i style={{ width: c.total ? `${Math.round(100 * c.doing / c.total)}%` : '0' }} /></span>
                </li>); })}
            </ul>
            </div>
          </div>
          <section className="nextup" aria-labelledby="tips-next-h">
            <h2 id="tips-next-h">Next for you</h2>
            {next.length ? <ol className="nx-list">{next.map((n, i) => (
              <li key={n.id} className="nx">
                <div className="nx-b">
                  <span className="nx-top"><span className="nx-i" aria-hidden="true">{i + 1}</span><span className="nx-lv">{LEVEL_LABEL[n.e.level]}</span></span>
                  <h3>{n.e.title}</h3>
                  <p>{n.reason}</p>
                </div>
                <button type="button" className="btn tiny" onClick={() => show(n.id)}>Show me how</button>
              </li>))}</ol>
              : <p className="tips-empty">You already use every habit the dashboard can see. The Recipes and Write a skill tabs have more.</p>}
          </section>
        </div>}

        <div className="tips-left">
        <section className="tips-now" aria-labelledby="tips-now-h">
          <h2 id="tips-now-h">For you now</h2>
          {!g.length && <p className="tips-empty">{EMPTY_NOW}</p>}
          {/* one card per tip, with the sessions it fired in; the strongest first, the rest behind "Show N more" */}
          <div className="tips-cards">{(allNow ? g : g.slice(0, NOW_FIRST)).map(({ tip: t, sessionIds, keys }) => <div key={t.key} className="tips-one">
            {card(t, sessionIds.length > 0 && <div className="tips-in"><span className="sub">In</span>{sessionIds.map(id => { const s = byId.get(id);
              return <button key={id} type="button" className="tips-sess" onClick={() => onOpenSession(id)} title={`Open ${s ? `${s.name} · ${shortPath(s.cwd)}` : 'this session'}`}>{s?.name ?? id.slice(0, 8)}</button>; })}</div>, keys)}
          </div>)}</div>
          {!allNow && g.length > NOW_FIRST && <button type="button" className="linkbtn tips-more" onClick={() => setAllNow(true)}>Show {g.length - NOW_FIRST} more</button>}
          {!!picked.length && <div className="tips-picked" aria-label="Habits picked up"><h3>Habits picked up</h3>
            <ul>{picked.map(p => <li key={`${p.rule}:${p.subject}`}><span aria-hidden="true">✓</span> {p.text}</li>)}</ul></div>}
        </section>
        {news && <ClaudeCodeNews news={news} update={<ClaudeCodeUpdateLive installed={news.installed} latest={news.latest} sessions={sessions} quiet />} />}
        </div>

        <section className="tips-lib" aria-labelledby="tips-lib-h">
          <h2 id="tips-lib-h">Library</h2>
          <div className="lib-tabs" role="tablist" aria-label="Library sections" onKeyDown={tabKeys}>
            {TABS.map(([id, label, hint]) => <button key={id} type="button" role="tab" id={`lib-tab-${id}`} aria-controls="lib-panel" aria-selected={kind === id} tabIndex={kind === id ? 0 : -1} className={kind === id ? 'on' : ''} title={hint}
              onClick={() => { setKind(id); setCurrent(null); }}>{label} <span className="lt-n">{entries.filter(e => e.kind === id).length}</span></button>)}
          </div>
          <div id="lib-panel" role="tabpanel" aria-labelledby={`lib-tab-${kind}`}>
            {kind !== 'skill' && <div className="lib-bar">
              <input type="search" className="lib-q" data-search aria-label="Search the Library" placeholder={kind === 'guide' ? 'Search: compact, sub-agents, hooks…' : 'Search: debug, review, tests…'} value={q} onChange={e => setQ(e.target.value)} />
              {kind === 'guide' && <label className="lib-new"><input type="checkbox" checked={onlyNew} onChange={e => setOnlyNew(e.target.checked)} /> Only new for me</label>}
            </div>}
            {kind === 'guide' && LIBRARY_LEVELS.map(l => {
              const list = shown.filter(e => e.level === l.id);
              if (!list.length) return null;
              const c = progress.levels[l.id];
              return <div key={l.id} className="lib-level">
                <h3 className="ll-h">{l.label} <span className="ll-hint">{l.hint}{c.total ? ` · you do ${c.doing} of ${c.total}` : ''}</span></h3>
                <div className="glist">{list.map(e => libCard(e))}</div>
              </div>;
            })}
            {kind === 'recipe' && !!shown.length && <div className="rgrid">{shown.map(e => libCard(e))}</div>}
            {kind === 'skill' && <div className="lib-skill">
              <div className="sk-stats">
                <span className="sk-ev">{ownSkill?.evidence ?? 'Your own skills are being counted — a few seconds after the dashboard starts'}</span>
                {report?.skills && <span className="sk-n">{report.skills.used} skills used in your sessions{report.skills.ownUnused ? ` · ${report.skills.ownUnused} of yours never used: check their description` : ''}</span>}
              </div>
              {shown.map(e => <div key={e.id} className="sk-guide">
                {libCard(e, true)}
                {e.example && <div className="sk-tpl"><span>Template</span><CopyButton text={e.example} label="Copy the template" /></div>}
              </div>)}
            </div>}
            {report && kind !== 'skill' && !shown.length && <p className="tips-empty">{onlyNew ? 'You already do every habit here. Clear "Only new for me" to see them all.' : 'No entry matches. Try another word.'}</p>}
          </div>
        </section>
      </div>
    </>
  );
}
