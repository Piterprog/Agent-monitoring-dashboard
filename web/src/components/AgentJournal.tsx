import { Md } from './Markdown';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AvEvent } from '@av/shared';
import { fmtDay, fmtTime } from '../format';
import { ToolIcon } from './ToolIcon';
import { useTick } from '../useTick';
import { prettyMcp } from './ToolChips';

const toolLabel = (t: string) => (t.startsWith('mcp__') ? `${prettyMcp(t.split('__')[1])} · ${t.split('__')[2] ?? ''}` : t);

/** `chat`: the row comes from a dashboard chat branch of the conversation (another session id) */
export type JRow = (
  | { type: 'narration'; id: string; ts: number; text: string }
  /** what you typed: the whole text when the server kept it (snippet), else the first 200 characters */
  | { type: 'prompt'; id: string; ts: number; text: string; /** sent by a scheduled job (CronCreate, /loop), not typed */ auto?: true }
  | { type: 'tool'; id: string; resultId?: string; ts: number; tool: string; target?: string; spawn: boolean; ok?: boolean; exitCode?: number; durationMs?: number; added?: number; removed?: number; error?: string; interrupted?: boolean; timedOut?: boolean }
  | { type: 'denied'; id: string; ts: number; text?: string }
  | { type: 'done'; id: string; ts: number }) & { chat?: true };

export function buildJournal(events: AvEvent[], homeSessionId?: string): JRow[] {
  const sorted = events.slice().sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const results = new Map<string, AvEvent>();
  for (const e of sorted) if (e.kind === 'tool_result' && e.callId) results.set(e.callId, e);
  const rows: JRow[] = [];
  for (const e of sorted) {
    if (e.kind === 'prompt') rows.push({ type: 'prompt', id: e.id, ts: e.ts, text: e.snippet ?? e.target ?? '' });
    else if (e.kind === 'schedule_fire') rows.push({ type: 'prompt', id: e.id, ts: e.ts, text: e.snippet ?? 'Scheduled run', auto: true });
    else if (e.kind === 'narration') rows.push({ type: 'narration', id: e.id, ts: e.ts, text: e.snippet ?? '' });
    else if (e.kind === 'tool_call' || e.kind === 'agent_spawn') {
      const r = e.callId ? results.get(e.callId) : undefined;
      rows.push({ type: 'tool', id: e.id, ts: e.ts, tool: e.tool ?? '', ...(e.target ? { target: e.target } : {}), spawn: e.kind === 'agent_spawn',
        ...(r ? { resultId: r.id, ok: r.ok, durationMs: r.ts - e.ts, ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}), ...(r.added !== undefined ? { added: r.added, removed: r.removed } : {}), ...(r.snippet ? { error: r.snippet } : {}), ...(r.interrupted ? { interrupted: true } : {}), ...(r.timedOut ? { timedOut: true } : {}) } : {}) });
    } else if (e.kind === 'permission_denied') rows.push({ type: 'denied', id: e.id, ts: e.ts, ...(e.snippet ? { text: e.snippet } : {}) });
    else if (e.kind === 'agent_done') rows.push({ type: 'done', id: e.id, ts: e.ts });
    else continue;
    if (homeSessionId && e.sessionId !== homeSessionId) rows[rows.length - 1].chat = true;
  }
  return rows;
}

const dur = (ms?: number) => (ms === undefined ? '' : ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms');
const FILE_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit']);

export function journalToMarkdown(name: string, task: string, rows: JRow[]): string {
  const out = [`# ${name}`, '', `**Task:** ${task}`, ''];
  for (const r of rows) {
    const t = fmtTime(r.ts);
    if (r.type === 'narration') out.push(`- ${t} 💬 ${r.text}`);
    else if (r.type === 'prompt') out.push(`- ${t} ${r.auto ? '⏱' : '👤'} ${r.text}`);
    else if (r.type === 'denied') out.push(`- ${t} ⛔ permission denied${r.text ? ' — ' + r.text : ''}`);
    else if (r.type === 'done') out.push(`- ${t} ✓ finished`);
    else out.push(`- ${t} ${r.ok === false ? '✗' : r.ok ? '✓' : '…'} \`${r.tool}\` ${r.target ?? ''}${r.exitCode !== undefined ? ` — exit ${r.exitCode}` : ''}${r.added !== undefined ? ` (+${r.added} −${r.removed})` : ''}${r.durationMs !== undefined ? ` · ${dur(r.durationMs)}` : ''}${r.error && r.ok === false ? `\n  - ${r.error}` : ''}`);
  }
  return out.join('\n') + '\n';
}

type Filter = 'chat' | 'all' | 'errors' | 'files' | 'narration';

const ChatMark = ({ r }: { r: JRow }) => r.chat ? <span className="jchat" title="Done in a dashboard chat branch of this conversation (a copy Claude Code made) — a terminal resuming the original does not see it">⑂ chat</span> : null;

/** homeSessionId: rows from any other session id (a dashboard chat branch folded into this conversation) get a "⑂ chat" mark */
/** view: the side panel shows the conversation ('chat') and the work ('activity') on tabs of their own; without it, both with a filter */
export function AgentJournal({ events, done, onExport, highlightId, homeSessionId, view, working }: { events: AvEvent[]; done?: boolean; onExport?: (rows: JRow[]) => void; highlightId?: string; homeSessionId?: string; view?: 'chat' | 'activity'; /** Claude is working now: the chat ends with what it does */ working?: boolean }) {
  const rows = useMemo(() => buildJournal(events, homeSessionId), [events, homeSessionId]);
  // a conversation (it has your prompts) opens as a chat; a sub-agent's journal opens on All
  const hasChat = view !== 'activity' && rows.some(r => r.type === 'prompt');
  // until you pick a tab it follows the events, which may load after the panel opens (Sessions, History)
  const [picked, setF] = useState<Filter | null>(null);
  const f: Filter = view === 'chat' ? 'chat' : picked ?? (hasChat ? 'chat' : 'all');
  const [limit, setLimit] = useState(150);
  const chat = rows.filter(r => r.type === 'prompt' || r.type === 'narration');
  // the chat also shows the work between messages, folded into steps
  const chatSteps = rows.filter(r => r.type !== 'done');
  const allShown = f === 'chat' ? [] : rows.filter(r => f === 'all' || (f === 'errors' ? (r.type === 'tool' && r.ok === false) || r.type === 'denied' : f === 'files' ? r.type === 'tool' && FILE_TOOLS.has(r.tool) : r.type === 'narration')).slice().reverse();
  // opened from the activity log: jump to that event (also past the first page) and flash it
  const hlRow = highlightId ? rows.find(r => r.id === highlightId || (r.type === 'tool' && r.resultId === highlightId))?.id : undefined;
  const hlIndex = hlRow ? rows.slice().reverse().findIndex(r => r.id === hlRow) : -1;
  useEffect(() => { if (hlRow) { setF('all'); if (hlIndex >= limit) setLimit(hlIndex + 30); } }, [hlRow]);
  // once per highlight (after the row is rendered) — later filter changes or 'show more' must not yank the view back
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => {
    if (!hlRow || scrolledTo.current === hlRow) return;
    const el = document.querySelector(`[data-row="${CSS.escape(hlRow)}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); scrolledTo.current = hlRow; }
  });
  const shown = allShown.slice(0, limit);
  const hl = (id: string) => (id === hlRow ? ' hl' : '');
  const handback = [...rows].reverse().find(r => r.type === 'tool' && /handback|report/i.test(r.tool));
  const lastNarr = [...rows].reverse().find(r => r.type === 'narration');
  const result = done ? (lastNarr ?? (handback && handback.type === 'tool' && handback.target ? { type: 'narration' as const, id: handback.id, ts: handback.ts, text: handback.target } : undefined)) : undefined;
  const files = new Map<string, { reads: number; writes: number; add: number; rem: number }>();
  for (const r of rows) if (r.type === 'tool' && r.target && ['Read', 'Edit', 'Write', 'NotebookEdit'].includes(r.tool)) { const x = files.get(r.target) ?? { reads: 0, writes: 0, add: 0, rem: 0 }; if (r.tool === 'Read') x.reads++; else x.writes++; x.add += r.added ?? 0; x.rem += r.removed ?? 0; files.set(r.target, x); }
  const errors = rows.filter(r => (r.type === 'tool' && r.ok === false) || r.type === 'denied').length;
  if (view === 'chat') return <div className="journal"><ChatLog rows={chatSteps} working={working} /></div>;
  return (
    <div className="journal">
      {result && result.type === 'narration' && <div className="jresult" data-testid="journal-result"><i>Result</i><Answer text={result.text} /></div>}
      <div className="jbar">
        <div className="seg" role="radiogroup" aria-label="Journal filter">
          {([...(hasChat ? [['chat', 'Chat', chat.length]] : []), ['all', 'All', rows.length], ['errors', 'Errors', errors], ['files', 'Files', rows.filter(r => r.type === 'tool' && FILE_TOOLS.has(r.tool)).length], ['narration', 'Narration', rows.filter(r => r.type === 'narration').length]] as [Filter, string, number][]).map(([k, l, n]) =>
            <button key={k} role="radio" aria-checked={f === k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l} <span className="mono" style={{ color: 'var(--dim)' }}>{n}</span></button>)}
        </div>
        {onExport && <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => onExport(rows)} title="Download this agent's journal as Markdown">⬇ .md</button>}
      </div>
      {files.size > 0 && f !== 'chat' && <div className="jfiles"><i>Files</i>{[...files.entries()].slice(0, 6).map(([p, x]) => <span key={p} className="chip" title={p}>{p.split('/').pop()}{x.add || x.rem ? ` +${x.add} −${x.rem}` : x.writes ? ' (written)' : ' (read)'}</span>)}{files.size > 6 && <span className="sub">+{files.size - 6} more</span>}</div>}
      {f === 'chat' ? <ChatLog rows={chatSteps} working={working} /> : <div className="feed">
        {shown.map(r => r.type === 'prompt'
          ? <div key={r.id} data-row={r.id} className={`jr prompt${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><span className="jn">👤 {r.text.length > 220 ? r.text.replace(/\s+/g, ' ').slice(0, 220) + '…' : r.text}</span></div>
          : r.type === 'narration'
          ? <div key={r.id} data-row={r.id} className={`jr narr${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><Answer text={r.text} /></div>
          : r.type === 'denied'
            ? <div key={r.id} data-row={r.id} className={`jr denied${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><span className="jn">⛔ Permission denied{r.text ? ` — ${r.text}` : ''}</span></div>
            : r.type === 'done'
              ? <div key={r.id} data-row={r.id} className={`jr${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><span className="jn">✓ Finished</span></div>
              : <div key={r.id} data-row={r.id} className={`jr tool ${r.ok === false ? 'bad' : ''}${hl(r.id)}`}>
                  <span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span>
                  <span className="jt"><ToolIcon tool={r.tool} target={r.target} ts={r.ts} /> <b className="mono" title={r.tool}>{toolLabel(r.tool)}</b>
                    <span className="jmeta">{r.added !== undefined && <span className="mono jdiff"><span className="plus">+{r.added}</span> <span className="minus">−{r.removed}</span></span>}
                      {r.ok === true && <span className="okc">✓</span>}{r.ok === false && <span className="badc">✗{r.exitCode !== undefined ? ` exit ${r.exitCode}` : ''}{r.interrupted ? ' interrupted' : ''}{r.timedOut ? ' timeout' : ''}</span>}
                      {r.ok === undefined && <span className="sub">running…</span>}<span className="mono sub">{dur(r.durationMs)}</span></span></span>
                  {r.target && <span className="mono jtarget">{r.target}</span>}
                  {r.ok === false && r.error && <span className="jerr mono">{r.error}</span>}
                </div>)}
        {!shown.length && <div className="sub" style={{ padding: 12 }}>Nothing here yet.</div>}
        {allShown.length > shown.length && <button className="btn" style={{ margin: '8px auto' }} onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, allShown.length - shown.length)} older</button>}
      </div>}
    </div>
  );
}

/** An agent's answer: short ones in full; long ones start collapsed and open to the whole formatted text. */
function Answer({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > 3;
  if (!long) return <span className="jn">💬 {text}</span>;
  return (
    <div className="jn answer">
      {open ? <Md text={text} /> : <span className="teaser">💬 {text.replace(/\s+/g, ' ').slice(0, 220)}…</span>}
      <button type="button" className="linkbtn more" onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show full answer'}</button>
    </div>
  );
}

/**
 * The conversation as a chat, the way a messenger reads: your prompts on the right, Claude's answers on the left, oldest
 * first, in the panel's one scroll with a jump to the newest. Messages in a row from one side form a group named once with its
 * time; a new day gets a day line. No tool calls. Long messages fold with their formatting kept and fade out.
 */
type StepRow = Extract<JRow, { type: 'tool' | 'denied' }>;
type ChatItem = Extract<JRow, { type: 'prompt' | 'narration' }> | { type: 'steps'; id: string; ts: number; steps: StepRow[]; chat?: true };
/** messages as they are; the tool calls (and denials) between two messages as one steps item */
function chatItems(rows: JRow[]): ChatItem[] {
  const out: ChatItem[] = [];
  for (const r of rows) {
    if (r.type === 'prompt' || r.type === 'narration') { out.push(r); continue; }
    if (r.type !== 'tool' && r.type !== 'denied') continue;
    const last = out.at(-1);
    if (last?.type === 'steps') last.steps.push(r);
    else out.push({ type: 'steps', id: `s:${r.id}`, ts: r.ts, steps: [r], ...(r.chat ? { chat: true as const } : {}) });
  }
  return out;
}

function ChatLog({ rows: all, working }: { rows: JRow[]; working?: boolean }) {
  const rows = useMemo(() => chatItems(all), [all]);
  const [limit, setLimit] = useState(150);
  const shown = rows.slice(-limit);
  // one scroll, the panel's: "Newest" jumps it to the end of the chat; while you read at the end a new message keeps you there
  const end = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(false);
  const atEndNow = useRef(false);
  useEffect(() => {
    const el = end.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const o = new IntersectionObserver(([e]) => { atEndNow.current = e.isIntersecting; setAtEnd(e.isIntersecting); }, { root: el.closest('.dscroll') });
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const toEnd = () => {
    const el = end.current, sc = el?.closest<HTMLElement>('.dscroll');
    if (el && sc) sc.scrollTop += el.getBoundingClientRect().bottom - sc.getBoundingClientRect().bottom + 16;
  };
  const lastId = rows.at(-1)?.id;
  const seenLast = useRef(lastId);
  useEffect(() => { if (lastId !== seenLast.current) { seenLast.current = lastId; if (atEndNow.current) toEnd(); } }, [lastId]);
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < shown.length) {
    // a scheduled run is a group of its own: Claude Code sent it, you did not
    const who = (r: ChatItem) => (r.type === 'prompt' ? (r.auto ? 'auto' : 'me') : 'ai');
    const first = shown[i], me = first.type === 'prompt', w = who(first), day = new Date(first.ts).toDateString();
    const prev = shown[i - 1];
    if (!prev || new Date(prev.ts).toDateString() !== day) out.push(<div key={`d:${first.id}`} className="cday" role="separator"><span>{dayLabel(first.ts)}</span></div>);
    const group: ChatItem[] = [];
    while (i < shown.length && who(shown[i]) === w && new Date(shown[i].ts).toDateString() === day) group.push(shown[i++]);
    out.push(<div key={`g:${first.id}`} className={`cg ${me ? 'me' : 'ai'}${w === 'auto' ? ' auto' : ''}`} {...(w === 'auto' ? { title: 'Sent by a scheduled job (CronCreate or /loop), not typed' } : {})}>
      <div className="cg-h">{w === 'auto' ? '⏱ Scheduled' : me ? 'You' : 'Claude'} · {fmtTime(first.ts).slice(0, 5)}{first.type !== 'steps' && <ChatMark r={first} />}</div>
      {group.map(r => r.type === 'steps'
        ? <Steps key={r.id} steps={r.steps} live={!!working && r === shown.at(-1)} />
        : <div key={r.id} data-row={r.id} className="cb" title={fmtTime(r.ts)}><Bubble text={r.text} me={me} /></div>)}
    </div>);
  }
  return (
    <div className="chatlog" role="log" aria-label="Conversation">
      {rows.length > shown.length && <button className="btn" style={{ margin: '4px auto 8px' }} onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, rows.length - shown.length)} older</button>}
      {out}
      {!shown.length && <div className="sub" style={{ padding: 12 }}>No messages yet.</div>}
      {working && <Working last={shown.at(-1)} />}
      {!atEnd && shown.length > 0 && <button type="button" className="cnew" aria-label="Jump to the newest message" onClick={toEnd}>↓ Newest</button>}
      <div ref={end} className="cend" aria-hidden="true" />
    </div>
  );
}

/** the work between two messages, folded to one line: how many steps, which tools, how many failed */
function Steps({ steps, live }: { steps: StepRow[]; live: boolean }) {
  const [picked, setOpen] = useState<boolean | null>(null);
  const open = picked ?? live;
  const names = [...new Set(steps.map(s => (s.type === 'tool' ? toolLabel(s.tool) : 'Denied')))];
  const failed = steps.filter(s => (s.type === 'tool' && s.ok === false) || s.type === 'denied').length;
  return <div className={`csteps${open ? ' open' : ''}`}>
    <button type="button" className="cs-h" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="cs-c" aria-hidden="true">{open ? '▾' : '▸'}</span>
      <span>{steps.length} step{steps.length === 1 ? '' : 's'}</span>
      <span className="cs-n">· {names.slice(0, 4).join(', ')}{names.length > 4 ? ` +${names.length - 4}` : ''}</span>
      {failed > 0 && <span className="cs-bad">· {failed} failed</span>}
    </button>
    {open && <ul className="cs-l" aria-label="Steps">
      {steps.map(s => s.type === 'denied'
        ? <li key={s.id} data-row={s.id} className="bad"><span className="cs-t">⛔ Permission denied</span>{s.text && <span className="cs-x mono">{s.text}</span>}</li>
        : <li key={s.id} data-row={s.id} className={s.ok === false ? 'bad' : ''}>
          <ToolIcon tool={s.tool} target={s.target} ts={s.ts} /><b className="cs-t">{toolLabel(s.tool)}</b>
          {s.target && <span className="cs-x mono" title={s.target}>{s.target}</span>}
          <span className="cs-m">{s.added !== undefined && <span className="mono jdiff"><span className="plus">+{s.added}</span> <span className="minus">−{s.removed}</span></span>}
            {s.ok === true && <span className="okc">✓</span>}{s.ok === false && <span className="badc">✗{s.exitCode !== undefined ? ` exit ${s.exitCode}` : ''}</span>}{s.ok === undefined && <span className="sub">…</span>}</span>
        </li>)}
    </ul>}
  </div>;
}

/** the end of the chat while Claude works: the step it is on (and for how long), or Thinking… */
function Working({ last }: { last?: ChatItem }) {
  const now = useTick(1000);
  const step = last?.type === 'steps' ? last.steps.at(-1) : undefined;
  const run = step?.type === 'tool' && step.ok === undefined ? step : undefined;
  return <div className="cworking" role="status" aria-label="Claude is working">
    <span className="ns-spin" aria-hidden="true" />
    {run ? <><b>{toolLabel(run.tool)}</b>{run.target && <span className="mono cs-x">{run.target}</span>}<span className="mono sub">{Math.max(0, Math.round((now - run.ts) / 1000))}s</span></> : <span>Thinking…</span>}
  </div>;
}

const dayLabel = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? 'Today' : fmtDay(t));

/** One message: short ones whole; long ones folded to a few lines that fade out (formatting kept), opened in place. */
function Bubble({ text, me }: { text: string; me: boolean }) {
  const [open, setOpen] = useState(false);
  const long = text.length > (me ? 280 : 700) || text.split('\n').length > (me ? 6 : 14);
  return <div className={`cb-b${long && !open ? ' fold' : ''}`}>
    <div className="cb-c">{me ? text : <Md text={text} />}</div>
    {long && <button type="button" className="cb-more" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show more'}</button>}
  </div>;
}
