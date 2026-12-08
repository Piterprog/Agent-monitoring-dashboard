import { Md } from './Markdown';
import '../styles/chat.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AvEvent, FileChange } from '@av/shared';
import { api } from '../api';
import { DiffTable } from './FileChanges';
import { fmtDay, fmtTime, ktok, shortPath } from '../format';
import { ToolIcon } from './ToolIcon';
import { useTick } from '../useTick';
import { prettyMcp } from './ToolChips';

const toolLabel = (t: string) => (t.startsWith('mcp__') ? `${prettyMcp(t.split('__')[1])} · ${t.split('__')[2] ?? ''}` : t);

/** `chat`: the row comes from a dashboard chat branch of the conversation (another session id) */
export type JRow = (
  | { type: 'narration'; id: string; ts: number; text: string; /** an API error Claude Code showed in place of a reply */ error?: true; /** what a slash command printed (a report: never folded) */ cmd?: true }
  /** what you typed: the whole text when the server kept it (snippet), else the first 200 characters */
  | { type: 'prompt'; id: string; ts: number; text: string; /** sent by a scheduled job (CronCreate, /loop), not typed */ auto?: true }
  | { type: 'tool'; id: string; resultId?: string; /** the tool_use id and the session it ran in (a file edit's diff is looked up by them) */ callId?: string; sid?: string; ts: number; tool: string; target?: string; spawn: boolean; ok?: boolean; exitCode?: number; durationMs?: number; added?: number; removed?: number; error?: string; interrupted?: boolean; timedOut?: boolean; /** what it printed (first lines), as Claude Code shows under the call */ output?: string }
  /** Claude's thinking (the chat shows it in the steps; the Activity tab does not) */
  | { type: 'thought'; id: string; ts: number; text: string }
  /** Claude Code compacted the conversation: text = trigger and token counts */
  | { type: 'compact'; id: string; ts: number; text: string }
  /** Claude Code's recap when you come back (※ recap in the terminal): the chat shows it, Activity does not */
  | { type: 'recap'; id: string; ts: number; text: string }
  | { type: 'denied'; id: string; ts: number; text?: string }
  | { type: 'done'; id: string; ts: number }) & { chat?: true };

/** an answer with nothing to read: blank, or Claude Code's "(no content)" placeholder (a turn of tool calls only) */
export const blankAnswer = (e: AvEvent) => e.tool !== 'ApiError' && /^(?:\(no content\))?$/.test((e.snippet ?? '').trim());

/** `forked`: this conversation is a fork you made — what comes before its own first line is the conversation it was forked from */
export function buildJournal(events: AvEvent[], homeSessionId?: string, forked = false): JRow[] {
  const sorted = events.slice().sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const ownFrom = forked && homeSessionId ? sorted.find(e => e.sessionId === homeSessionId)?.ts ?? Infinity : -Infinity;
  const results = new Map<string, AvEvent>();
  for (const e of sorted) if (e.kind === 'tool_result' && e.callId) results.set(e.callId, e);
  const rows: JRow[] = [];
  for (const e of sorted) {
    if (e.kind === 'prompt') rows.push({ type: 'prompt', id: e.id, ts: e.ts, text: e.snippet ?? e.target ?? '' });
    else if (e.kind === 'schedule_fire') rows.push({ type: 'prompt', id: e.id, ts: e.ts, text: e.snippet ?? 'Scheduled run', auto: true });
    else if (e.kind === 'command' && e.agentId === 'main' && e.target) rows.push({ type: 'prompt', id: e.id, ts: e.ts, text: e.target }); // a slash command you typed (its name)
    else if ((e.kind === 'narration' || e.kind === 'command_output') && blankAnswer(e)) continue; // nothing to read (an image only, or blank): no empty bubble
    else if (e.kind === 'narration' || e.kind === 'command_output') rows.push({ type: 'narration', id: e.id, ts: e.ts, text: e.snippet ?? '', ...(e.tool === 'ApiError' ? { error: true as const } : {}), ...(e.kind === 'command_output' ? { cmd: true as const } : {}) }); // what it printed reads as the answer
    else if (e.kind === 'tool_call' || e.kind === 'agent_spawn') {
      const r = e.callId ? results.get(e.callId) : undefined;
      rows.push({ type: 'tool', id: e.id, ts: e.ts, tool: e.tool ?? '', ...(e.target ? { target: e.target } : {}), spawn: e.kind === 'agent_spawn', ...(e.callId ? { callId: e.callId, sid: e.sessionId } : {}),
        ...(r ? { resultId: r.id, ok: r.ok, durationMs: r.ts - e.ts, ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}), ...(r.added !== undefined ? { added: r.added, removed: r.removed } : {}), ...(r.snippet ? { error: r.snippet } : {}), ...(r.output ? { output: r.output } : {}), ...(r.interrupted ? { interrupted: true } : {}), ...(r.timedOut ? { timedOut: true } : {}) } : {}) });
    } else if (e.kind === 'thinking') rows.push({ type: 'thought', id: e.id, ts: e.ts, text: e.snippet ?? '' });
    else if (e.kind === 'recap' && e.agentId === 'main' && e.snippet) rows.push({ type: 'recap', id: e.id, ts: e.ts, text: e.snippet });
    else if (e.kind === 'compact') rows.push({ type: 'compact', id: e.id, ts: e.ts, text: e.snippet ?? e.target ?? '' });
    else if (e.kind === 'permission_denied') rows.push({ type: 'denied', id: e.id, ts: e.ts, ...(e.snippet ? { text: e.snippet } : {}) });
    else if (e.kind === 'agent_done') rows.push({ type: 'done', id: e.id, ts: e.ts });
    else continue;
    if (homeSessionId && e.sessionId !== homeSessionId && e.ts >= ownFrom) rows[rows.length - 1].chat = true;
  }
  return rows;
}

const dur = (ms?: number) => (ms === undefined ? '' : ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms');
export const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

export function journalToMarkdown(name: string, task: string, rows: JRow[]): string {
  const out = [`# ${name}`, '', `**Task:** ${task}`, ''];
  for (const r of rows) {
    const t = fmtTime(r.ts);
    if (r.type === 'narration') out.push(`- ${t} 💬 ${r.text}`);
    else if (r.type === 'prompt') out.push(`- ${t} ${r.auto ? '⏱' : '👤'} ${r.text}`);
    else if (r.type === 'denied') out.push(`- ${t} ⛔ permission denied${r.text ? ' — ' + r.text : ''}`);
    else if (r.type === 'done') out.push(`- ${t} ✓ finished`);
    else if (r.type === 'thought') continue;
    else if (r.type === 'recap') out.push(`- ${t} ※ recap — ${r.text}`);
    else if (r.type === 'compact') out.push(`- ${t} ⇣ conversation compacted${r.text ? ' — ' + r.text : ''}`);
    else out.push(`- ${t} ${r.ok === false ? '✗' : r.ok ? '✓' : '…'} \`${r.tool}\` ${r.target ?? ''}${r.exitCode !== undefined ? ` — exit ${r.exitCode}` : ''}${r.added !== undefined ? ` (+${r.added} −${r.removed})` : ''}${r.durationMs !== undefined ? ` · ${dur(r.durationMs)}` : ''}${r.error && r.ok === false ? `\n  - ${r.error}` : ''}`);
  }
  return out.join('\n') + '\n';
}

type Filter = 'chat' | 'all' | 'errors' | 'files' | 'narration';

const ChatMark = ({ r }: { r: JRow }) => r.chat ? <span className="jchat" title="Done in a dashboard chat branch of this conversation (a copy Claude Code made) — a terminal resuming the original does not see it">⑂ chat</span> : null;

/** homeSessionId: rows from any other session id (a dashboard chat branch folded into this conversation) get a "⑂ chat" mark */
/** view: the side panel shows the conversation ('chat') and the work ('activity') on tabs of their own; without it, both with a filter */
export function AgentJournal({ events, done, onExport, highlightId, homeSessionId, forked, view, working, turnTokens, onReuse, getChange }: { /** a fork you made (see buildJournal) */ forked?: boolean; /** a file edit's diff (tests pass their own) */ getChange?: GetChange; events: AvEvent[]; done?: boolean; onExport?: (rows: JRow[]) => void; highlightId?: string; homeSessionId?: string; view?: 'chat' | 'activity'; /** Claude is working now: the chat ends with what it does */ working?: boolean; /** tokens Claude wrote this turn (the terminal's ↓ count) */ turnTokens?: number; /** put one of your messages back in the box (to edit and send again) */ onReuse?: (text: string) => void }) {
  const rows = useMemo(() => buildJournal(events, homeSessionId, forked), [events, homeSessionId, forked]);
  // a conversation (it has your prompts) opens as a chat; a sub-agent's journal opens on All
  const hasChat = view !== 'activity' && rows.some(r => r.type === 'prompt');
  // until you pick a tab it follows the events, which may load after the panel opens (Sessions, History)
  const [picked, setF] = useState<Filter | null>(null);
  const f: Filter = view === 'chat' ? 'chat' : picked ?? (hasChat ? 'chat' : 'all');
  const [limit, setLimit] = useState(150);
  const chat = rows.filter(r => r.type === 'prompt' || r.type === 'narration');
  // the chat also shows the work between messages, folded into steps
  const chatSteps = rows.filter(r => r.type !== 'done');
  const work = rows.filter((r): r is Exclude<JRow, { type: 'thought' | 'compact' | 'recap' }> => r.type !== 'thought' && r.type !== 'compact' && r.type !== 'recap');
  const allShown = f === 'chat' ? [] : work.filter(r => f === 'all' || (f === 'errors' ? (r.type === 'tool' && r.ok === false) || r.type === 'denied' || (r.type === 'narration' && !!r.error) : f === 'files' ? r.type === 'tool' && FILE_TOOLS.has(r.tool) : r.type === 'narration')).slice().reverse();
  // opened from the activity log: jump to that event (also past the first page) and flash it
  const hlRow = highlightId ? rows.find(r => r.id === highlightId || (r.type === 'tool' && r.resultId === highlightId))?.id : undefined;
  const hlIndex = hlRow ? work.slice().reverse().findIndex(r => r.id === hlRow) : -1;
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
  const lastNarr = [...rows].reverse().find(r => r.type === 'narration' && !r.error);
  const result = done ? (lastNarr ?? (handback && handback.type === 'tool' && handback.target ? { type: 'narration' as const, id: handback.id, ts: handback.ts, text: handback.target } : undefined)) : undefined;
  const files = new Map<string, { reads: number; writes: number; add: number; rem: number }>();
  for (const r of rows) if (r.type === 'tool' && r.target && ['Read', 'Edit', 'Write', 'NotebookEdit'].includes(r.tool)) { const x = files.get(r.target) ?? { reads: 0, writes: 0, add: 0, rem: 0 }; if (r.tool === 'Read') x.reads++; else x.writes++; x.add += r.added ?? 0; x.rem += r.removed ?? 0; files.set(r.target, x); }
  const errors = rows.filter(r => (r.type === 'tool' && r.ok === false) || r.type === 'denied' || (r.type === 'narration' && r.error)).length;
  if (view === 'chat') return <div className="journal"><ChatLog rows={chatSteps} working={working} turnTokens={turnTokens} onReuse={onReuse} getChange={getChange} /></div>;
  return (
    <div className="journal">
      {result && result.type === 'narration' && <div className="jresult" data-testid="journal-result"><i>Result</i><Answer text={result.text} /></div>}
      <div className="jbar">
        <div className="seg" role="radiogroup" aria-label="Journal filter">
          {([...(hasChat ? [['chat', 'Chat', chat.length]] : []), ['all', 'All', work.length], ['errors', 'Errors', errors], ['files', 'Edits', rows.filter(r => r.type === 'tool' && FILE_TOOLS.has(r.tool)).length], ['narration', 'Narration', rows.filter(r => r.type === 'narration').length]] as [Filter, string, number][]).map(([k, l, n]) =>
            <button key={k} role="radio" aria-checked={f === k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l} <span className="mono" style={{ color: 'var(--dim)' }}>{n}</span></button>)}
        </div>
        {onExport && <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => onExport(rows)} title="Download this agent's journal as Markdown">⬇ .md</button>}
      </div>
      {files.size > 0 && f !== 'chat' && <div className="jfiles"><i>Files</i>{[...files.entries()].slice(0, 6).map(([p, x]) => <span key={p} className="chip" title={p}>{p.split('/').pop()}{x.add || x.rem ? ` +${x.add} −${x.rem}` : x.writes ? ' (written)' : ' (read)'}</span>)}{files.size > 6 && <span className="sub">+{files.size - 6} more</span>}</div>}
      {f === 'chat' ? <ChatLog rows={chatSteps} working={working} turnTokens={turnTokens} onReuse={onReuse} getChange={getChange} /> : <div className="feed">
        {shown.map(r => r.type === 'prompt'
          ? <div key={r.id} data-row={r.id} className={`jr prompt${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><span className="jn">👤 {r.text.length > 220 ? r.text.replace(/\s+/g, ' ').slice(0, 220) + '…' : r.text}</span></div>
          : r.type === 'narration'
          ? <div key={r.id} data-row={r.id} className={`jr narr${r.error ? ' bad' : ''}${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><Answer text={r.text} /></div>
          : r.type === 'denied'
            ? <div key={r.id} data-row={r.id} className={`jr denied${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><span className="jn">⛔ Permission denied{r.text ? ` — ${r.text}` : ''}</span></div>
            : r.type === 'done'
              ? <div key={r.id} data-row={r.id} className={`jr${hl(r.id)}`}><span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span><span className="jn">✓ Finished</span></div>
              : <div key={r.id} data-row={r.id} className={`jr tool ${r.ok === false ? 'bad' : ''}${hl(r.id)}`}>
                  <span className="tm mono">{fmtTime(r.ts)}<ChatMark r={r} /></span>
                  <span className="jt"><ToolIcon tool={r.tool} target={r.target} ts={r.ts} /> <b className="mono" title={r.tool}>{toolLabel(r.tool)}</b>
                    <span className="jmeta">{r.added !== undefined && <span className="mono jdiff"><span className="plus">+{r.added}</span> <span className="minus">−{r.removed}</span></span>}
                      {r.ok === true && <span className="okc">✓</span>}{r.ok === false && <span className="badc">✗{r.exitCode !== undefined ? ` exit ${r.exitCode}` : ''}{r.interrupted ? ' interrupted' : ''}{r.timedOut ? ' timeout' : ''}</span>}
                      {r.ok === undefined && <span className="sub">running…</span>}<span className="mono sub">{r.spawn && (r.durationMs ?? 0) < 1000 ? '' : dur(r.durationMs)}</span></span></span>
                  {r.target && <Target text={r.target} />}
                  {r.ok === false && r.error && <span className="jerr mono">{r.error}</span>}
                </div>)}
        {!shown.length && <div className="sub" style={{ padding: 12 }}>Nothing here yet.</div>}
        {allShown.length > shown.length && <button className="btn" style={{ margin: '8px auto' }} onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, allShown.length - shown.length)} older</button>}
      </div>}
    </div>
  );
}

/** Markdown as one plain line (the folded answer preview): marks go, the words stay. */
export const mdPlain = (md: string) => md.split('\n')
  .filter(l => !/^\s*\|?\s*:?-{3,}/.test(l))
  .map(l => l.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, '').replace(/\|/g, ' '))
  .join(' ')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/`([^`]*)`/g, '$1')
  .replace(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/g, '$2')
  .replace(/(^|[^\w*])\*(\S(?:[^*]*?\S)?)\*(?![\w*])/g, '$1$2')
  .replace(/\s+/g, ' ').trim();

/** An agent's answer: short ones in full; long ones start collapsed and open to the whole formatted text. */
function Answer({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 220 || text.split('\n').length > 3;
  if (!long) return <span className="jn">💬 {text}</span>;
  return (
    <div className="jn answer">
      {open ? <Md text={text} /> : <span className="teaser">💬 {mdPlain(text).slice(0, 220)}…</span>}
      <button type="button" className="linkbtn more" onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show full answer'}</button>
    </div>
  );
}

/**
 * The conversation as a chat, the way a messenger reads: your prompts on the right, Claude's answers on the left, oldest
 * first, in the panel's one scroll with a jump to the newest. Messages in a row from one side form a group named once with its
 * time; a new day gets a day line. No tool calls. Long messages fold with their formatting kept and fade out.
 */
/** a thought knows how long it took: until whatever Claude did next */
type Thought = Extract<JRow, { type: 'thought' }> & { ms?: number };
type StepRow = Extract<JRow, { type: 'tool' | 'denied' }> | Thought;
type ToolRow = Extract<JRow, { type: 'tool' }>;
/** a file edit is shown on its own, as Claude Code's terminal shows it: Update(path), the lines it changed and the diff */
type ChatItem = Extract<JRow, { type: 'prompt' | 'narration' | 'compact' | 'recap' }> | { type: 'steps'; id: string; ts: number; steps: StepRow[]; chat?: true } | { type: 'edit'; id: string; ts: number; row: ToolRow; chat?: true };
/** messages as they are; the thinking, tool calls (and denials) between two messages as one steps item */
function chatItems(rows: JRow[]): ChatItem[] {
  const out: ChatItem[] = [];
  rows.forEach((r, i) => {
    if (r.type === 'prompt' || r.type === 'narration' || r.type === 'compact' || r.type === 'recap') { out.push(r); return; }
    if (r.type === 'tool' && !r.spawn && FILE_TOOLS.has(r.tool) && r.target) { out.push({ type: 'edit', id: `e:${r.id}`, ts: r.ts, row: r, ...(r.chat ? { chat: true as const } : {}) }); return; }
    if (r.type !== 'tool' && r.type !== 'denied' && r.type !== 'thought') return;
    const next = rows[i + 1];
    const step: StepRow = r.type === 'thought' && next ? { ...r, ms: next.ts - r.ts } : r;
    const last = out.at(-1);
    if (last?.type === 'steps') last.steps.push(step);
    else out.push({ type: 'steps', id: `s:${r.id}`, ts: r.ts, steps: [step], ...(r.chat ? { chat: true as const } : {}) });
  });
  return out;
}

/** "3s", "1m 12s" — Claude Code's way of saying how long */
export const took = (ms: number) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m`; };

function ChatLog({ rows: all, working, turnTokens, onReuse, getChange }: { rows: JRow[]; working?: boolean; turnTokens?: number; onReuse?: (text: string) => void; getChange?: GetChange }) {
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
    const o = new IntersectionObserver(([e]) => { atEndNow.current = e.isIntersecting; setAtEnd(e.isIntersecting); }, { root: el.closest('.dscroll'), rootMargin: '0px 0px 48px 0px' });
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const toEnd = () => {
    // the very end of the panel: not "the end marker in view" (screen offsets mislead under zoom and leave what sits below it)
    const sc = end.current?.closest<HTMLElement>('.dscroll');
    if (sc) sc.scrollTop = sc.scrollHeight;
  };
  const lastId = rows.at(-1)?.id;
  const seenLast = useRef(lastId);
  useEffect(() => { if (lastId !== seenLast.current) { seenLast.current = lastId; if (atEndNow.current) toEnd(); } }, [lastId]);
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < shown.length) {
    // a scheduled run is a group of its own: Claude Code sent it, you did not
    const who = (r: ChatItem) => (r.type === 'prompt' ? (r.auto ? 'auto' : 'me') : r.type === 'compact' || r.type === 'recap' ? r.type : 'ai');
    const first = shown[i], me = first.type === 'prompt', w = who(first), day = new Date(first.ts).toDateString();
    const prev = shown[i - 1];
    if (!prev || new Date(prev.ts).toDateString() !== day) out.push(<div key={`d:${first.id}`} className="cday" role="separator"><span>{dayLabel(first.ts)}</span></div>);
    if (first.type === 'recap') {
      // as Claude Code prints it when you come back: where things stand and what is next
      out.push(<div key={first.id} data-row={first.id} className="crecap" role="note" aria-label="Recap" title="Claude Code's recap for when you come back (turn it off in /config)"><b>※ recap:</b> {first.text}</div>);
      i++; continue;
    }
    if (first.type === 'compact') {
      // like Claude Code's own line: what came before was summarized to make room
      out.push(<div key={first.id} data-row={first.id} className="cday ccompact" role="separator" title="Claude Code summarized the conversation so far to free up context"><span>⇣ Conversation compacted{first.text ? ` · ${first.text}` : ''}</span></div>);
      i++; continue;
    }
    const group: ChatItem[] = [];
    while (i < shown.length && who(shown[i]) === w && new Date(shown[i].ts).toDateString() === day) group.push(shown[i++]);
    out.push(<div key={`g:${first.id}`} className={`cg ${me ? 'me' : 'ai'}${w === 'auto' ? ' auto' : ''}`} {...(w === 'auto' ? { title: 'Sent by a scheduled job (CronCreate or /loop), not typed' } : {})}>
      <div className="cg-h">{w === 'auto' ? '⏱ Scheduled' : me ? 'You' : 'Claude'} · {fmtTime(first.ts).slice(0, 5)}{first.type !== 'steps' && first.type !== 'edit' && <ChatMark r={first} />}</div>
      {group.map(r => r.type === 'steps'
        ? <Steps key={r.id} steps={r.steps} />
        : r.type === 'edit' ? <ChatEdit key={r.id} row={r.row} getChange={getChange ?? fetchChange} />
        : r.type === 'compact' || r.type === 'recap' ? null
        : r.type === 'narration' && r.error ? <div key={r.id} data-row={r.id} className="cfail" title="Claude Code could not get a reply: an error, not an answer"><span aria-hidden="true">⚠</span><span>{r.text}</span></div>
        : <div key={r.id} data-row={r.id} className="cb"><Bubble text={r.text} me={me} at={r.ts} whole={r.type === 'narration' && r.cmd} onReuse={me && w === 'me' && !/^\/[\w:-]+$/.test(r.text.trim()) ? onReuse : undefined} /></div>)}
    </div>);
  }
  return (
    <div className="chatlog" role="log" aria-label="Conversation">
      {rows.length > shown.length && <button className="btn" style={{ margin: '4px auto 8px' }} onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, rows.length - shown.length)} older</button>}
      {out}
      {!shown.length && <div className="sub" style={{ padding: 12 }}>No messages yet.</div>}
      {working && <Working rows={shown} tokens={turnTokens} />}
      {!atEnd && shown.length > 0 && <button type="button" className="cnew" aria-label="Jump to the newest message" onClick={toEnd}>↓ Newest</button>}
      <div ref={end} className="cend" aria-hidden="true" />
    </div>
  );
}

type GetChange = (sessionId: string, callId: string) => Promise<FileChange | null>;
const fetchChange: GetChange = (sid, call) => api.get<{ change: FileChange | null }>(`/api/sessions/${encodeURIComponent(sid)}/files?call=${encodeURIComponent(call)}`).then(r => r?.change ?? null);
const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`;

/** a file edit's call and its result as a chat row (the pop-out chat window builds its own) */
export function editRow(call: AvEvent, res: AvEvent | undefined): ToolRow {
  return buildJournal(res ? [call, res] : [call]).find((r): r is ToolRow => r.type === 'tool')!;
}

/** One file edit in the chat, as the terminal prints it: ⏺ Update(path) ⎿ Added 5 lines, removed 3 lines, then the diff. */
export function ChatEdit({ row: r, getChange = fetchChange }: { row: ToolRow; getChange?: GetChange }) {
  const [change, setChange] = useState<FileChange | null>(null);
  const done = r.ok === true;
  useEffect(() => {
    if (!done || !r.callId || !r.sid) return;
    let on = true;
    void getChange(r.sid, r.callId).then(c => { if (on) setChange(c); }).catch(() => {});
    return () => { on = false; };
  }, [done, r.callId, r.sid]); // eslint-disable-line react-hooks/exhaustive-deps
  const path = shortPath(r.target ?? ''), write = r.tool === 'Write';
  const verb = write ? 'Write' : 'Update';
  const add = change?.added ?? r.added, rem = change?.removed ?? r.removed;
  const what = r.ok === false ? (r.error ?? 'Failed') : r.ok === undefined ? (r.interrupted ? 'Interrupted' : 'Working…')
    : write && !rem ? `Wrote ${lines(add ?? 0)}`
    : add !== undefined ? `Added ${lines(add)}${rem ? `, removed ${lines(rem)}` : ''}` : 'Done';
  return (
    <div className={`cedit${r.ok === false ? ' bad' : ''}`} role="group" aria-label={`${verb} ${path}`} data-row={r.id}>
      <div className="cedit-h"><span className="cedit-dot" aria-hidden="true">⏺</span><b>{verb}</b>(<span className="mono">{path}</span>)</div>
      <div className="cedit-s"><span aria-hidden="true">⎿ </span>{what}</div>
      {change?.diff && <div className="cedit-d fchanges"><DiffTable diff={change.diff} label={`Diff of ${path}`} />{change.truncated && <small className="sub">The diff was cut (very large change).</small>}</div>}
    </div>
  );
}

/** what a step ran: a long command is folded to its first lines, one click shows all of it */
function Target({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  // folded when the box clips it (a long one-liner wraps past it too); many lines or characters count before layout
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => { const el = box.current; if (el && !open) setClipped(el.scrollHeight > el.clientHeight + 1); }, [text, open]);
  const long = clipped || text.length > 480 || text.split('\n').length > 6;
  return <>
    <span ref={box} className={`mono jtarget${open ? ' open' : ''}`}>{text}</span>
    {long && <button type="button" className="jmore" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show all'}</button>}
  </>;
}

/** the work between two messages, folded to one line: how many steps, which tools, how many failed; Claude's thinking too */
// folded until you open it, live or not: the Working line under it already says what Claude does now
function Steps({ steps }: { steps: StepRow[] }) {
  const [open, setOpen] = useState(false);
  const work = steps.filter((s): s is Exclude<StepRow, Thought> => s.type !== 'thought');
  const thoughts = steps.filter((s): s is Thought => s.type === 'thought');
  // nothing but thinking between your message and the answer: the thought is the line itself
  if (!work.length) return <div className="csteps only">{thoughts.map(t => <ThoughtRow key={t.id} t={t} />)}</div>;
  // the folded line names an MCP server once (its tools are in the list); built-in tools by name
  const names = [...new Set(work.map(s => (s.type !== 'tool' ? 'Denied' : s.tool.startsWith('mcp__') ? prettyMcp(s.tool.split('__')[1]) : s.tool)))];
  const failed = work.filter(s => (s.type === 'tool' && s.ok === false) || s.type === 'denied').length;
  return <div className={`csteps${open ? ' open' : ''}`}>
    <button type="button" className="cs-h" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="cs-c" aria-hidden="true">{open ? '▾' : '▸'}</span>
      {thoughts.length > 0 && <span className="cs-k">∴ Thought ·</span>}
      <span>{work.length} step{work.length === 1 ? '' : 's'}</span>
      <span className="cs-n">· {names.slice(0, 4).join(', ')}{names.length > 4 ? ` +${names.length - 4}` : ''}</span>
      {failed > 0 && <span className="cs-bad">· {failed} failed</span>}
    </button>
    {open && <ul className="cs-l" aria-label="Steps">
      {steps.map(s => s.type === 'thought' ? <li key={s.id} data-row={s.id} className="cs-th"><ThoughtRow t={s} /></li>
        : s.type === 'denied'
        ? <li key={s.id} data-row={s.id} className="bad"><span className="cs-t">⛔ Permission denied</span>{s.text && <span className="cs-x mono">{s.text}</span>}</li>
        : <StepItem key={s.id} s={s} />)}
    </ul>}
  </div>;
}

/** "∴ Thought for 3s" and the first line; opened, the whole thinking */
function ThoughtRow({ t }: { t: Thought }) {
  const [open, setOpen] = useState(false);
  const lines = t.text.split('\n').filter(l => l.trim());
  const more = lines.length > 1 || (lines[0]?.length ?? 0) > 160;
  return <div className={`cthink${open ? ' open' : ''}`}>
    <button type="button" className="ct-h" aria-expanded={more ? open : undefined} onClick={() => more && setOpen(o => !o)} disabled={!more}>
      <span className="ct-i" aria-hidden="true">∴</span><b>{t.ms !== undefined ? `Thought for ${took(t.ms)}` : 'Thinking'}</b>
      {!open && <span className="ct-1">{lines[0]}</span>}
    </button>
    {open && <div className="ct-b"><Md text={t.text} /></div>}
  </div>;
}

const AGENT_TOOLS = new Set(['Agent', 'Task']);

/** one step: the call, and under it the first line of what it printed (⎿); opened, the whole output, the error, the timing */
function StepItem({ s }: { s: Extract<StepRow, { type: 'tool' }> }) {
  const [open, setOpen] = useState(false);
  // an agent's step: its task is the line; what the launch printed (or its whole report) is not shown under ⎿
  const out = s.ok === false ? s.error : AGENT_TOOLS.has(s.tool) ? undefined : s.output;
  const lines = out ? out.split('\n') : [];
  const more = lines.length > 1 || (s.target?.length ?? 0) > 80 || (s.durationMs ?? 0) > 0;
  return <li data-row={s.id} className={`cs-s${s.ok === false ? ' bad' : ''}${open ? ' open' : ''}`}>
    <button type="button" className="cs-r" aria-expanded={open} onClick={() => setOpen(o => !o)} disabled={!more}>
      <ToolIcon tool={s.tool} target={s.target} ts={s.ts} /><b className="cs-t">{toolLabel(s.tool)}</b>
      {s.target && <span className="cs-x mono" title={s.target}>{s.target}</span>}
      <span className="cs-m">{s.added !== undefined && <span className="mono jdiff"><span className="plus">+{s.added}</span> <span className="minus">−{s.removed}</span></span>}
        {s.ok === true && <span className="okc">✓</span>}{s.ok === false && <span className="badc">✗{s.exitCode !== undefined ? ` exit ${s.exitCode}` : ''}{s.interrupted ? ' interrupted' : ''}{s.timedOut ? ' timeout' : ''}</span>}{s.ok === undefined && <span className="sub">…</span>}</span>
    </button>
    {lines.length > 0 && <pre className="cs-o mono">{open ? out : lines[0]}</pre>}
    {open && <div className="cs-d mono">{s.target && (s.target.length > 80) && <div className="cs-full">{s.target}</div>}{s.durationMs !== undefined && <span>took {dur(s.durationMs)}</span>}</div>}
  </li>;
}

/**
 * The end of the chat while Claude works, the way Claude Code's terminal says it: what it does and for how long since your
 * message; under it (⎿) the step it is on, or the newest line of its thinking.
 */
/** one short tip under the live line, as Claude Code shows its own (those are not written anywhere the dashboard can read) */
const TIPS = [
  'Compact at a clean breakpoint: /compact keep the plan and open TODOs',
  'Between unrelated tasks, /clear gives Claude a fresh context',
  'Undo Claude’s last changes with /rewind',
  'Plan first: pick “Plan only” under Permissions, or Shift+Tab in the terminal',
  'See what fills the context with /context',
  'Approve a command for good with /permissions',
  'Put what Claude cannot find out by itself in CLAUDE.md — /init starts one',
  'Pick the model per task: /model',
  'Write while Claude works: your message waits and goes when it finishes',
  'More in Library: guides and recipes for Claude Code',
];
const tipFor = (id: string) => TIPS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TIPS.length];

function Working({ rows, tokens }: { rows: ChatItem[]; tokens?: number }) {
  const now = useTick(1000);
  const last = rows.at(-1);
  const step = last?.type === 'steps' ? last.steps.at(-1) : undefined;
  const run = step?.type === 'tool' && step.ok === undefined ? step : undefined;
  const thought = step?.type === 'thought' ? step.text.split('\n').filter(l => l.trim()).at(-1) : undefined;
  const asked = [...rows].reverse().find(r => r.type === 'prompt');
  const since = asked ? now - asked.ts : undefined;
  return <div className="cworking" role="status" aria-label="Claude is working">
    <div className="cw-1"><span className="ns-spin" aria-hidden="true" /><b>{run ? 'Working…' : 'Thinking…'}</b>{since !== undefined && since > 0 && <span className="mono sub" title={tokens ? 'How long this turn has run · tokens Claude wrote so far' : undefined}>({took(since)}{tokens ? ` · ↓ ${ktok(tokens)} tokens` : ''})</span>}</div>
    {run ? <div className="cw-2"><span aria-hidden="true">⎿</span><b>{toolLabel(run.tool)}</b>{run.target && <span className="mono cs-x">{run.target}</span>}<span className="mono sub">{took(now - run.ts)}</span></div>
      : thought ? <div className="cw-2 think"><span aria-hidden="true">⎿</span><span className="ct-1">{thought}</span></div> : null}
    {asked && <div className="cw-2 cw-tip"><span aria-hidden="true">⎿</span><span>Tip: {tipFor(asked.id)}</span></div>}
  </div>;
}

const dayLabel = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? 'Today' : fmtDay(t));

/** One message: short ones whole; long ones folded to a few lines that fade out (formatting kept), opened in place. */
function Bubble({ text, me, at, whole, onReuse }: { text: string; me: boolean; at?: number; whole?: boolean; onReuse?: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  // your long pastes fold; Claude's answers read whole unless they are really long
  const long = !whole && (text.length > (me ? 280 : 3000) || text.split('\n').length > (me ? 6 : 60));
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); };
  return <div className={`cb-b${long && !open ? ' fold' : ''}`}>
    <div className="cb-c">{me ? text : <Md text={text} />}</div>
    {long && <button type="button" className="cb-more" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show more'}</button>}
    <span className="cb-acts">
      {at !== undefined && <span className="cb-time mono">{fmtTime(at)}</span>}
      <button type="button" className="cb-act" aria-label="Copy message" title="Copy" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      {onReuse && <button type="button" className="cb-act" aria-label="Use again" title="Put this message in the box to edit and send it again" onClick={() => onReuse(text)}>Use again</button>}
    </span>
  </div>;
}
