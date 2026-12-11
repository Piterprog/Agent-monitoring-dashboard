import { useHelperCmds, useHost, firewallFix } from '../installCmd';
import { Fragment, useEffect, useRef, useState, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';
import type { ChatEffort, HostInfo, LiveSession } from '@av/shared';
import { answerAsk, answerFailed, sendWhy, chatReduce, initialChat, type AskQuestion, type ChatState } from '../chatStream';
import { contextLine, modelLabel, usd } from '../format';
import { Md } from './Markdown';
import { useCostVisible } from '../plan';
import { loadSlashCommands, slashMatch, type SlashItem } from '../slash';
import { attachCommand } from '../resume';
import { localCommand, conversationText, exportName, loadConversation, download, type LocalCmd } from '../localCommands';
import { NEW_SESSION_EVENT, askFork, askRemote } from '../newSessionEvent';
import { CopyButton } from './CopyButton';
import { Menu } from './Menu';
import { chatStarted } from '../chatStarted';
import { typingIn } from '../escStack';
import { noteBgChat } from '../bgChats';

export type ChatMode = 'ask' | 'edits' | 'auto' | 'plan';
export interface ChatRequest { sessionId: string; message: string; model: string; mode: ChatMode; /** `claude --effort`; left out = the session's default */ effort?: ChatEffort; /** pictures (base64), before the text */ images?: { mediaType: string; data: string }[]; /** Write into this session: close Claude Code in its terminal and continue the session itself, not a copy */ takeOver?: boolean }
/** a picture in the box: what is sent, and its data URL to show it */
interface Pic { mediaType: string; data: string; url: string }
const PIC_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_PICS = 5, MAX_PIC_BYTES = 5 * 1024 * 1024;
/** a queued message: its text and the pictures that go with it */
interface QItem { text: string; pics: Pic[] }
export const EFFORTS: [ChatEffort | '', string][] = [['', 'Default effort'], ['low', 'Low effort'], ['medium', 'Medium effort'], ['high', 'High effort'], ['xhigh', 'Extra high effort'], ['max', 'Max effort']];
/** messages written while Claude works, per conversation: they outlive this box when you switch chats */
const queues = new Map<string, QItem[]>();
/** pictures put in the box and not sent yet, per conversation: they outlive this box when you switch chats, as the text does */
const boxPics = new Map<string, Pic[]>();
/** after a background hand-over, how long the queue waits at most for the new process to show it worked */
const HANDOVER_WAIT_MS = 3 * 60_000;
export const fromSession = (m?: string): ChatMode => (m === 'auto' ? 'auto' : m === 'acceptEdits' ? 'edits' : m === 'plan' ? 'plan' : 'ask');
/** `reason`: not-running / no-token (start the helper), bad-token (restart it), server (the dashboard itself does not answer).
 *  `outdated`: the helper was started from an older version of this project — it works, but should be restarted. */
export type ChatStatus = { available: true; running?: string[]; outdated?: boolean; approvals?: boolean; /** a run would be a Claude Code background session */ background?: boolean; /** scheduled tasks can be stopped from here */ stops?: boolean } | { available: false; reason: string };
interface Turn { me: string; model: string; reply: ChatState; running: boolean; at: number; pics?: string[]; /** handed to a background session (no pictures, and the helper runs those) */ bg?: boolean }
const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

interface Props {
  session: LiveSession;
  status: ChatStatus | null;
  models: { id: string; label: string }[];
  send: (r: ChatRequest, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;
  stop: (sessionId: string) => void;
  answer?: (sessionId: string, requestId: string, allow: boolean, answers?: Record<string, string>) => Promise<unknown>;
  /** Ctrl+C to the background session at work (the conversation is kept); left out = no Stop by the box */
  stopSession?: (sessionId: string) => Promise<unknown>;
  /** reconnect to a run that is still going (after a dropped connection or when the panel is reopened) */
  attach?: (sessionId: string) => Promise<ReadableStream<Uint8Array> | null>;
  /** how many permission questions wait for Allow / Deny (a minimized chat window shows it) */
  onAsks?: (pending: number) => void;
  /** shown before the first message (a chat window's empty state) */
  empty?: React.ReactNode;
  /** in the side panel's Chat tab: the transcript above is the history, the box (with its hint) goes into composeInto */
  docked?: boolean;
  composeInto?: HTMLElement | null;
  /** docked: is this message already in the transcript? then its finished turn is not shown twice */
  seen?: (message: string, at: number) => boolean;
  /** Ask Claude: a prompt put in the box for the user to read, edit and send (never sent by itself); a new id puts it again */
  draft?: { id: string; text: string; onSent?: () => void };
  /** what / offers (Claude Code's commands and your skills); loaded the first time you type / */
  loadCommands?: () => Promise<SlashItem[]>;
  /** /export: the conversation's events (tests pass their own) */
  conversation?: (sessionId: string) => Promise<import('@av/shared').AvEvent[]>;
  /** the chat was just opened (Chats screen): the cursor goes to the box, so typing is not the app's shortcuts (not on touch) */
  focusOnOpen?: boolean;
}

/** Write to an existing session from its panel; the turn is added to that same session. */
/** Paths inside the session folder read as ./relative, so the file name stays visible in a narrow row. */
export const relTo = (text: string, cwd: string) => (cwd ? text.split(cwd.replace(/\/+$/, '') + '/').join('./') : text);

const BOX_MAX = 240;

/** a draft (Ask Claude, Use again) joins what is already in the box, after it; never replaces it, never twice */
export function withDraft(current: string, draft: string | undefined): string {
  if (!draft) return current;
  if (!current.trim()) return draft;
  if (current.includes(draft.trim())) return current;
  return `${current.trimEnd()}\n\n${draft}`;
}

const TAKE_OVER_KEY = 'av.chat.takeOver';

export function ChatBox({ session, status, models, send, stop, stopSession, answer, attach, onAsks, empty, docked, composeInto, seen, draft, loadCommands = loadSlashCommands, focusOnOpen, conversation = loadConversation }: Props) {
  const showCost = useCostVisible(); // a plan hides the API-equivalent $ unless Settings say otherwise
  const opts = [...new Map([...(session.model ? [{ id: session.model, label: modelLabel(session.model).name }] : []), ...models].map(m => [m.id, m])).values()];
  // the session's own model (or the account's first) until you pick one: either may arrive after the chat opened
  const [picked, setPicked] = useState<string | null>(null);
  const model = picked ?? opts[0]?.id ?? '';
  // same mode as the session itself (auto mode stays auto mode); bypass is never offered
  // it follows the session (a Shift+Tab in its terminal, a plan approved) until you pick one here
  const [pickedMode, setMode] = useState<ChatMode | null>(null);
  const mode = pickedMode ?? fromSession(session.permissionMode);
  const [effort, setEffort] = useState<ChatEffort | ''>('');
  const [queue, setQueueState] = useState<QItem[]>(() => queues.get(session.id) ?? []);
  const [pics, setPics] = useState<Pic[]>(() => boxPics.get(session.id) ?? []);
  useEffect(() => { if (pics.length) boxPics.set(session.id, pics); else boxPics.delete(session.id); }, [pics, session.id]);
  const [picErr, setPicErr] = useState<string[]>([]);
  const filePick = useRef<HTMLInputElement>(null);
  /** pictures from a paste, a drop or the file picker: only pictures, 5 MB each, 5 in one message (with the queued ones) */
  const addFiles = (files: File[]) => {
    const errs: string[] = []; let room = MAX_PICS - pics.length - queue.reduce((n, q) => n + q.pics.length, 0);
    for (const f of files) {
      if (!PIC_TYPES.includes(f.type)) { errs.push(`${f.name} is not a picture (png, jpeg, gif or webp)`); continue; }
      if (f.size > MAX_PIC_BYTES) { errs.push(`${f.name} is over 5 MB`); continue; }
      if (room <= 0) { errs.push('Claude takes up to 5 pictures in one message'); break; }
      room--;
      const r = new FileReader();
      r.onload = () => { const url = String(r.result); setPics(p => (p.length >= MAX_PICS ? p : [...p, { mediaType: f.type, data: url.slice(url.indexOf(',') + 1), url }])); };
      r.readAsDataURL(f);
    }
    setPicErr([...new Set(errs)]);
  };
  const setQueue = (q: QItem[]) => { if (q.length) queues.set(session.id, q); else queues.delete(session.id); setQueueState(q); };
  // what you started writing waits for you per chat (this tab, also after a reload); sending clears it
  const [text, setText] = useState(() => withDraft((() => { try { return sessionStorage.getItem(`av-draft:${session.id}`) ?? ''; } catch { return ''; } })(), draft?.text));
  useEffect(() => { try { if (text.trim()) sessionStorage.setItem(`av-draft:${session.id}`, text); else sessionStorage.removeItem(`av-draft:${session.id}`); } catch { /* private mode */ } }, [text, session.id]);
  // Ask Claude: the draft fills the box (again for a new draft); sending it tells the tip it was acted on
  const pendingDraft = useRef(draft ?? null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [ctxOpen, setCtxOpen] = useState(false);
  const ctxBtn = useRef<HTMLButtonElement>(null);
  // a context action is a Claude Code command: it goes into the box, you read it and send it
  const ctxPick = (cmd: string) => { setCtxOpen(false); setText(cmd); box.current?.focus(); /* React puts the new value in with the caret at its end */ };
  // one line to start, growing with what you write up to BOX_MAX, then it scrolls
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, BOX_MAX)}px`; }, [text, composeInto]);
  const focused = useRef(false);
  useEffect(() => {
    if (!focusOnOpen || focused.current || !box.current || window.matchMedia?.('(pointer: coarse)').matches) return;
    if (typingIn(document.activeElement)) { focused.current = true; return; } // you are typing elsewhere: leave the cursor there
    focused.current = true; box.current.focus({ preventScroll: true });
  }); // the box shows up once its slot and the helper's status are there
  useEffect(() => { if (!draft) return; pendingDraft.current = draft; setText(t => withDraft(t, draft.text)); box.current?.focus(); }, [draft?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // / at the start lists Claude Code's commands and your skills, like the terminal: ↑↓ pick, Enter / Tab put it in, Esc closes
  const [cmds, setCmds] = useState<SlashItem[] | null>(null);
  const [cmdSel, setCmdSel] = useState(0);
  const [cmdShut, setCmdShut] = useState<string | null>(null); // Esc closed the list for this text
  const asked = useRef(false);
  useEffect(() => { if (text.startsWith('/') && !asked.current) { asked.current = true; void loadCommands().then(setCmds).catch(() => setCmds([])); } }, [text, loadCommands]);
  const cmdList = cmds && cmdShut !== text ? slashMatch(text, cmds) : null;
  const cmdOpen = !!cmdList && cmdList.length > 0;
  useEffect(() => setCmdSel(0), [text]);
  const pickCmd = (c: SlashItem) => { setText(`/${c.name} `); setCmdShut(null); box.current?.focus(); };
  const [turns, setTurns] = useState<Turn[]>([]);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [turns]);

  const running = turns.some(t => t.running);
  // docked: a finished turn the transcript already shows (the history above) is not shown twice
  const shownTurns = docked && seen ? turns.filter(t => t.running || !(t.me && seen(t.me, t.at))) : turns;
  const asks = turns.reduce((n, t) => n + t.reply.parts.filter(p => p.kind === 'ask' && p.state === 'pending').length, 0);
  const asksFn = useRef(onAsks); asksFn.current = onAsks;
  useEffect(() => { asksFn.current?.(asks); }, [asks]);
  // the server sends each message to the newest part of this conversation (the original or a dashboard chat branch);
  // the browser always talks to the card's id — runs, answers and reconnects are keyed by it
  const lastTo = [...turns].reverse().find(t => t.reply.sessionId)?.reply.sessionId;
  const branch = lastTo && lastTo !== session.id ? lastTo : undefined;
  // a background job that asked in its reply ("Needs you"; not a permission prompt): your next message answers it, as
  // Claude Code's own background session (a helper too old for that cannot reach it — it is answered in the job)
  const jobQ = session.job?.state === 'blocked' && session.status === 'waiting' && !session.permissionAsk && !!status?.available && !status.outdated;
  const busy = session.status === 'running' || (session.status === 'waiting' && !jobQ);
  /** Claude Code's suggested reply to that question (its job file): grey in the empty box, Tab takes it */
  const sug = jobQ && !running ? session.job?.suggestedReply?.trim() || undefined : undefined;
  const locked = busy || running || !status?.available || session.hasConversation === false;
  // a message handed to a background session: its new process may not read as busy for a few seconds — what you queue
  // meanwhile waits until it has worked and finished ('wait' → 'seen' → done), at most HANDOVER_WAIT_MS
  const [handing, setHanding] = useState<null | 'wait' | 'seen'>(null);
  useEffect(() => {
    if (handing === 'wait' && busy) setHanding('seen');
    else if (handing === 'seen' && !busy) setHanding(null);
  }, [handing, busy]);
  useEffect(() => { if (handing !== 'wait') return; const t = setTimeout(() => setHanding(null), HANDOVER_WAIT_MS); return () => clearTimeout(t); }, [handing]);
  const [stopping, setStopping] = useState(false);
  useEffect(() => { if (!busy) setStopping(false); }, [busy]);
  const update = (fn: (t: Turn) => Turn) => setTurns(ts => ts.map((t, i) => (i === ts.length - 1 ? fn(t) : t)));

  // leaving the chat lets go of its streams (each holds one of the browser's few connections); the run goes on in the
  // helper and coming back re-attaches to it
  const gone = useRef(false);
  const readers = useRef(new Set<ReadableStreamDefaultReader<Uint8Array>>());
  useEffect(() => { gone.current = false; const rs = readers.current; return () => { gone.current = true; for (const r of rs) void r.cancel().catch(() => {}); rs.clear(); }; }, []);
  /** fold a stream into the last turn; resolves true when the run reported its result */
  const handed = useRef(false); // the last send was handed to a background session
  const consume = async (body: ReadableStream<Uint8Array>, fresh: boolean) => {
    if (fresh) update(t => ({ ...t, reply: initialChat() }));
    const rd = body.getReader(); const dec = new TextDecoder(); let buf = ''; let finished = false;
    if (gone.current) { void rd.cancel().catch(() => {}); return false; }
    readers.current.add(rd);
    try { for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop() ?? '';
      for (const l of lines) {
        if (!l.trim()) continue;
        let o: any; try { o = JSON.parse(l); } catch { continue; }
        if (o.type === 'bridge_attach') { update(t => ({ ...t, me: t.me || o.message })); continue; }
        if (o.type === 'result' || o.type === 'bridge_error' || o.type === 'bridge_bg') finished = true;
        if (o.type === 'bridge_bg') { handed.current = true; noteBgChat(session.id); }
        update(t => ({ ...t, reply: chatReduce(t.reply, o) }));
      }
    } } finally { readers.current.delete(rd); }
    return finished;
  };
  /** the connection dropped: the run goes on in the helper — re-attach and replay it */
  const reattach = async (): Promise<boolean> => {
    if (!attach) return false;
    // up to 10 min: a dashboard restart (Docker rebuild, update) takes a minute or two; the run goes on meanwhile
    for (let i = 0; i < 300 && !gone.current; i++) {
      const body = await attach(session.id).catch(() => undefined);
      if (body === null) return false; // nothing running any more
      if (body) { try { return await consume(body, true); } catch { /* dropped again */ } }
      await new Promise(r => setTimeout(r, 2000));
    }
    return false;
  };

  useEffect(() => {
    if (status?.available && status.running?.includes(session.id) && !turns.length) {
      setTurns([{ me: '', model, reply: initialChat(), running: true, at: Date.now() }]);
      void reattach().finally(() => update(t => ({ ...t, running: false })));
    }
  }, [status?.available, (status as { running?: string[] } | null)?.running?.join()]);

  /** Claude works (here or in its terminal): what you write now waits in the queue and goes when it finishes */
  // not known yet (a chat just opened): the box stays, Send waits for the answer — no "not available" flash on every switch
  const blocked = (status ? !status.available : false) || session.hasConversation === false;
  // a background job waiting on its question only goes on once it is answered in the job itself:
  // a queued message would wait forever (and then land in a chat branch, after the fact)
  const jobAsks = session.job?.state === 'blocked' && session.status === 'waiting' && !running && !jobQ; // a closed job is continued directly
  // the box goes away (a question, or no helper): what you queued comes back into it, it never goes later unseen
  useEffect(() => {
    // (a question: what you queued is not its answer — it comes back for you to look at)
    if (!(jobAsks || blocked || jobQ) || !queue.length) return;
    const all = queue.map(q => q.text).join('\n\n'), qp = queue.flatMap(q => q.pics);
    setQueue([]); setText(t => (t ? `${all}\n\n${t}` : all)); setPics(p => [...qp, ...p].slice(0, MAX_PICS));
  }, [jobAsks, blocked, jobQ]); // eslint-disable-line react-hooks/exhaustive-deps
  const queueing = !blocked && (busy || running || !!handing);
  /** what you queued goes back into the box (an interrupt, a stopped session): it never goes by itself later */
  const queueToBox = () => {
    if (!queue.length) return;
    const all = queue.map(q => q.text).join('\n\n'), qp = queue.flatMap(q => q.pics);
    setQueue([]); setText(t => (t ? `${all}\n\n${t}` : all)); setPics(p => [...qp, ...p].slice(0, MAX_PICS));
  };
  // /clear, /export, /fork: what Claude Code does in its terminal, done here the same way (a headless chat cannot)
  const [local, setLocal] = useState<null | { kind: 'note' | 'error'; text: string }>(null);
  const runLocal = async (c: LocalCmd) => {
    if (c.kind === 'clear') { setLocal(null); window.dispatchEvent(new CustomEvent(NEW_SESSION_EVENT, { detail: { cwd: session.cwd, model, mode, ...(effort ? { effort } : {}) } })); return; }
    if (c.kind === 'fork') { setLocal(null); askFork(session); return; }
    if (c.kind === 'remote') { setLocal(null); askRemote(session.id); return; }
    setLocal({ kind: 'note', text: 'Exporting…' });
    try {
      const name = exportName(session, c.file);
      download(name, conversationText(await conversation(session.id), { name: session.name, cwd: session.cwd, id: session.id }));
      setLocal({ kind: 'note', text: `Saved ${name} to your downloads.` });
    } catch (e) { setLocal({ kind: 'error', text: `Could not export: ${String((e as Error).message || e)}` }); }
  };
  const submit = () => {
    // a picture alone still needs words for Claude: ask what it shows
    const msg = text.trim() || (pics.length ? 'What do you see in this picture?' : '');
    if (!msg) return;
    const lc = pics.length ? null : localCommand(msg);
    if (lc) { setText(''); void runLocal(lc); return; }
    if (queueing) { setQueue([...queue, { text: msg, pics }]); setText(''); setPics([]); setPicErr([]); return; }
    if (locked) return;
    setText(''); setPics([]); setPicErr([]);
    void sendNow(msg, pics);
  };
  // it finished while you watched: the queue goes, as one message (as Claude Code sends what you typed meanwhile)
  const wasQueueing = useRef(queueing);
  useEffect(() => {
    const was = wasQueueing.current; wasQueueing.current = queueing;
    if (queueing || locked || jobQ || !queue.length) return;
    // the session was stopped (Stop session, Ctrl+C) rather than finishing its turn: sending would start it again
    if (session.status === 'ended') { queueToBox(); return; }
    const all = queue.map(q => q.text).join('\n\n'), qp = queue.flatMap(q => q.pics).slice(0, MAX_PICS);
    setQueue([]);
    // back on a chat that is free by now: the queue waits in the box for you (it never goes long after you wrote it)
    if (was) void sendNow(all, qp); else { setText(t => (t ? `${all}\n\n${t}` : all)); setPics(p => [...qp, ...p].slice(0, MAX_PICS)); }
  }, [queueing, locked]); // eslint-disable-line react-hooks/exhaustive-deps
  const sendNow = async (msg: string, withPics: Pic[] = []) => {
    if (pendingDraft.current) { if (msg.includes(pendingDraft.current.text.trim())) pendingDraft.current.onSent?.(); pendingDraft.current = null; }
    const bg = !withPics.length && !!status?.available && !!status.background;
    setTurns(ts => [...ts, { me: msg, model, reply: initialChat(), running: true, at: Date.now(), ...(withPics.length ? { pics: withPics.map(p => p.url) } : {}), ...(bg ? { bg } : {}) }]);
    const ac = new AbortController(); abort.current = ac; handed.current = false;
    let started = false;
    try {
      const body = await send({ sessionId: session.id, message: msg, model, mode, ...(effort ? { effort } : {}), ...(taking && !withPics.length ? { takeOver: true } : {}), ...(withPics.length ? { images: withPics.map(({ mediaType, data }) => ({ mediaType, data })) } : {}) }, ac.signal);
      chatStarted(); started = true;
      let finished = false;
      try { finished = await consume(body, false); } catch (e) { if (ac.signal.aborted) throw e; }
      if (finished && handed.current) setHanding('wait');
      if (!finished && !ac.signal.aborted && !(await reattach())) update(t => ({ ...t, reply: { ...t.reply, error: t.reply.done ? undefined : 'Connection lost — the reply may still show up in the conversation (Activity has every step).' } }));
    } catch (e) {
      if (!ac.signal.aborted) {
        const m = String((e as Error).message || e);
        update(t => ({ ...t, reply: { ...t.reply, error: started ? m : sendWhy(m) } }));
        // not sent at all: what you wrote is not lost
        if (!started) { setText(t => (t ? `${msg}\n\n${t}` : msg)); setPics(p => [...withPics, ...p].slice(0, MAX_PICS)); }
      }
    } finally { update(t => ({ ...t, running: false })); abort.current = null; }
  };
  const reply = (requestId: string, allow: boolean, answers?: Record<string, string>) => {
    update(t => ({ ...t, reply: answerAsk(t.reply, requestId, allow) }));
    const sent = answers ? answer?.(session.id, requestId, allow, answers) : answer?.(session.id, requestId, allow);
    void sent?.catch((e: unknown) => update(t => ({ ...t, reply: answerFailed(t.reply, requestId, e instanceof Error ? e.message : String(e)) })));
  };
  // a background session at work: Stop by the box is Ctrl+C to that process (Claude Code keeps the conversation, the next
  // message continues it); never for a terminal (it would close the user's terminal session) nor mid hand-over
  const kind = session.stopId ? session.stopKind ?? session.kind : session.kind;
  const canStopBg = !!stopSession && busy && !running && !handing && !!session.pid && kind === 'bg';
  const onStopBg = () => {
    queueToBox(); setStopping(true);
    void stopSession?.(session.stopId ?? session.id).catch(() => setStopping(false));
  };
  const onStop = () => {
    // an interrupt, like Esc in Claude Code: what you queued meanwhile comes back into the box instead of going
    queueToBox();
    stop(session.id); abort.current?.abort(); update(t => ({ ...t, running: false, reply: { ...t.reply, error: 'Stopped' } })); };

  // the message runs as Claude Code's background session: its Allow / Deny and questions come here only through the hook
  const appr = !!status?.available && !(status as { approvals?: boolean }).approvals && !busy && !running && !status.running?.includes(session.id) && session.hasConversation !== false;
  const helperCmds = useHelperCmds();
  // Write into this session: a session open in a terminal can take the message itself — the helper closes Claude Code there
  // first (one Ctrl+C) and continues the session under its own id. Your choice, remembered in this browser.
  const [takeOver, setTakeOverState] = useState(() => { try { return localStorage.getItem(TAKE_OVER_KEY) === '1'; } catch { return false; } });
  const setTakeOver = (v: boolean) => { setTakeOverState(v); try { if (v) localStorage.setItem(TAKE_OVER_KEY, '1'); else localStorage.removeItem(TAKE_OVER_KEY); } catch { /* private mode */ } };
  const canTake = !!status?.available && !!status.background && !!session.pid && session.kind === 'interactive' && session.hasConversation !== false && !pics.length && !running && !status.running?.includes(session.id);
  const taking = canTake && takeOver;
  const hint = !status || !status.available ? null
    : taking ? `Your message goes into this session itself: Claude Code in its terminal closes first (as Ctrl+C), then the session continues here under the same id. Open it in a terminal again with ${attachCommand(session.id)}.`
    : session.hasConversation === false ? 'This session has no conversation yet — write in its terminal first.'
    : branch ? `⑂ Continued in this chat’s own copy (${branch.slice(0, 8)}) — shown inside this card; the ${session.kind === 'bg' ? 'background session' : 'terminal'} is left as it is.`
    : session.resumeId ? `Your message continues this chat’s own copy (${session.resumeId.slice(0, 8)}) — the newest part of this conversation.`
    // the process is the dashboard's own chat (the helper runs it), not a terminal
    : running || status.running?.includes(session.id) ? null
    // a background session is Claude Code's own: paused between turns and continued under its id (claude --resume <id> --bg)
    : session.pid && session.kind === 'bg' && pics.length > 0 ? 'Pictures go to a copy of this chat — the background session won’t see them (Claude Code takes pictures only in a terminal); send the text alone to continue the session itself.'
    : session.pid && session.kind === 'bg' ? `Running in the background right now — your message continues this same Claude Code session (watch it in a terminal: claude attach ${session.id.slice(0, 8)}).`
    : session.pid ? 'Open in a terminal right now — your message goes to a copy of this chat shown inside this card, with the full history (the terminal does not see it).'
    : null;

  // docked in the panel: the same hint in one short line (the whole explanation is its tooltip)
  const where = session.kind === 'bg' ? 'background session' : 'terminal';
  const shortHint = !hint ? null
    : taking ? '↪ Goes into this session — Claude Code in the terminal closes first'
    : branch ? `⑂ Goes to this chat’s own copy — the ${where} is left as it is`
    : session.resumeId && hint.startsWith('Your message continues') ? '⑂ Goes to this chat’s own copy of the session, with the whole history'
    : session.pid && session.kind === 'bg' && pics.length > 0 ? 'Pictures go to a copy of this chat — the background session won’t see them'
    : session.pid && session.kind === 'bg' && session.hasConversation !== false && status?.available && status.background ? 'In the background — this continues the same session'
    : session.pid && session.hasConversation !== false ? `Open in a terminal — this goes to a copy of this chat; the ${where} won’t see it`
    : hint;
  const off = status && !status.available ? <HelperOff reason={status.reason} cmd={helperCmds.bridge} /> : null;
  const outdated = status?.available && status.outdated ? <small className="chat-hint warnc">The chat helper was started from an older version of Agent Monitor — restart it so new features work: <code>{helperCmds.bridge}</code></small> : null;
  const bottom = <>
      {outdated}
      {local && <div className={`chat-local${local.kind === 'error' ? ' err' : ''}`} role="status">
        <span>{local.text}</span>
        <button type="button" className="chat-local-x" aria-label="Close" onClick={() => setLocal(null)}>×</button></div>}
      {hint && <small className="chat-hint" title={docked ? hint : undefined}>{docked ? shortHint : hint}{canTake && <> · <button type="button" className="linkbtn chat-take" aria-pressed={taking} title={taking ? 'Send to a copy of this chat instead — the terminal is left as it is' : 'Close Claude Code in its terminal (as Ctrl+C) and continue this very session here — no copy'} onClick={() => setTakeOver(!taking)}>{taking ? 'Use a copy instead' : 'Write into this session'}</button></>}</small>}
      {appr && <small className="chat-hint appr" title={APPR_FULL}>{docked ? 'Claude’s questions wait in the session — answer them here: Settings → Connections' : APPR_FULL}</small>}
      {jobAsks ? (
        <div className="chat-compose answer" role="status">
          <span className="chat-wait">Claude waits for your answer — answer it in the background session (the chat can't reach that question):</span>
          <div className="ca-row"><code>{attachCommand(session.id)}</code><CopyButton text={attachCommand(session.id)} label="Copy command" /></div>
          {session.job?.suggestedReply && <div className="ca-row"><span className="ca-sug"><i>Suggested reply</i> “{session.job.suggestedReply}”</span><CopyButton text={session.job.suggestedReply} label="Copy suggested reply" /></div>}
        </div>
      ) : blocked ? (
        // nothing to type into while it cannot take a message: one calm line, no field, no selectors
        <div className="chat-compose locked" role="status">
          <span className="chat-wait">Chat is not available for this session right now.</span>
        </div>
      ) : (
      <div className="chat-compose" onDragOver={e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); }} onDrop={e => { const f = [...e.dataTransfer.files]; if (f.length) { e.preventDefault(); addFiles(f); } }}>
        {sug && !text && <button type="button" className="chat-sug" aria-label={`Use suggested reply: ${sug}`} title="Claude Code's suggested reply — it goes into the box (or press Tab), you send it" onClick={() => { setText(sug); box.current?.focus(); }}>↪ {sug} <kbd>Tab</kbd></button>}
        {queue.length > 0 && <>
          <ul className="chat-queue" aria-label="Queued messages">
            {queue.map((q, i) => <li key={i}><span className="cq-l">Queued</span><span className="cq-t" title={q.text}>{q.pics.length > 0 && `🖼 ${q.pics.length} · `}{q.text}</span>
              <button type="button" className="cq-x" aria-label={`Remove queued message: ${q.text}`} title="Remove" onClick={() => setQueue(queue.filter((_, j) => j !== i))}>×</button></li>)}
          </ul>
          <small className="cq-h">Goes when Claude finishes · <kbd>↑</kbd> to edit the last one</small>
        </>}
        {pics.length > 0 && <ul className="chat-pics" aria-label="Pictures">
          {pics.map((p, i) => <li key={i}><img src={p.url} alt={`Picture ${i + 1}`} /><button type="button" className="cq-x" aria-label={`Remove picture ${i + 1}`} title="Remove" onClick={() => setPics(pics.filter((_, j) => j !== i))}>×</button></li>)}
        </ul>}
        {picErr.length > 0 && <small className="chat-picerr" role="alert">{picErr.join(' · ')}</small>}
        {cmdOpen && <div className="chat-cmds">
          <ul id="chat-cmds" role="listbox" aria-label="Commands">
            {cmdList!.slice(0, 50).map((c, i, a) => { const cut = c.name.lastIndexOf(':') + 1;
              return <Fragment key={c.name}>
                {(i === 0 || a[i - 1].kind !== c.kind) && <li role="presentation" className="cc-h">{c.kind === 'command' ? 'Commands' : 'Skills'}</li>}
                <li id={`chat-cmd-${i}`} role="option" aria-selected={i === cmdSel}
                  ref={i === cmdSel ? el => { if (i === 0) { const ul = el?.parentElement; if (ul) ul.scrollTop = 0; } else el?.scrollIntoView?.({ block: 'nearest' }); } : undefined} // the first one keeps its group title in view
                  onMouseDown={e => { e.preventDefault(); pickCmd(c); }} onMouseEnter={() => setCmdSel(i)}>
                  <span className="cc-n">/{cut > 0 && <span className="cc-p">{c.name.slice(0, cut)}</span>}<b>{c.name.slice(cut)}</b></span>
                  {c.desc && <span className="cc-d" title={c.desc}>{c.desc}</span>}</li>
              </Fragment>; })}
          </ul>
          <div className="cc-foot" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> navigate · <kbd>↵</kbd> select · <kbd>esc</kbd> close</div>
        </div>}
        <textarea ref={box} aria-label="Message to this session" placeholder={sug ? `${sug}  ·  Tab to use it` : jobQ && !running ? 'Answer Claude — your message continues the session' : queueing ? (session.status === 'waiting' && !running ? 'Waiting for an approval — write now, it goes when Claude finishes' : 'Claude is working — write now, it goes when Claude finishes') : session.pid ? 'Write to this session…' : 'Continue this conversation…'} value={text} rows={1}
          onChange={e => setText(e.target.value)}
          onPaste={e => { const f = [...(e.clipboardData?.files ?? [])]; if (f.some(x => x.type.startsWith('image/'))) { e.preventDefault(); addFiles(f); } }}
          data-esc-own aria-autocomplete="list" aria-controls={cmdOpen ? 'chat-cmds' : undefined} aria-activedescendant={cmdOpen ? `chat-cmd-${cmdSel}` : undefined}
          onKeyDown={e => {
            if (cmdOpen && cmdList) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = cmdList.length; setCmdSel(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n); return; }
              const exact = cmdList.some(c => `/${c.name}` === text); // typed in full: Enter sends it, like Claude Code
              if (((e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) && !exact) || e.key === 'Tab') { e.preventDefault(); pickCmd(cmdList[Math.min(cmdSel, cmdList.length - 1)]); return; }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setCmdShut(text); return; }
            }
            // Esc in an empty box leaves it: the app's keys (1–9, T, N, P) work again (the box takes the cursor when a chat opens)
            if (e.key === 'Escape' && !text) { e.preventDefault(); e.currentTarget.blur(); return; }
            // like Claude Code: Tab in an empty box takes the suggested reply
            if (e.key === 'Tab' && !e.shiftKey && sug && !text) { e.preventDefault(); setText(sug); return; }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); return; }
            // like Claude Code: ↑ in an empty box takes the last queued message back to edit
            if (e.key === 'ArrowUp' && !text && queue.length) { e.preventDefault(); const last = queue[queue.length - 1]; setText(last.text); setPics(p => [...last.pics, ...p].slice(0, MAX_PICS)); setQueue(queue.slice(0, -1)); }
          }} />
        <div className="chat-bar">
          <span className="chat-sel"><select aria-label="Model" value={model} onChange={e => setPicked(e.target.value)} disabled={running}>{opts.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></span>
          <span className="chat-sel"><select aria-label="Permissions" value={mode} onChange={e => setMode(e.target.value as ChatMode)} disabled={running} title="Same rules as the terminal. Ask me: approve each action here. Allow edits: file edits run without asking. Auto mode: Claude decides what is safe. Plan: no changes.">
            <option value="auto">Auto mode</option><option value="ask">Ask me</option><option value="edits">Allow edits</option><option value="plan">Plan only</option></select></span>
          <span className="chat-sel"><select aria-label="Effort" value={effort} onChange={e => setEffort(e.target.value as ChatEffort | '')} disabled={running} title="How hard Claude thinks before it answers (claude --effort). Default keeps the session's own setting; higher thinks longer and uses more of your limits.">
            {EFFORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></span>
          {session.branch && <span className="chat-branch mono" aria-label={`Git branch: ${session.branch}`} title={`Git branch this session works on: ${session.branch}`}><span aria-hidden="true">⎇</span> {session.branch}</span>}
          <input ref={filePick} type="file" multiple hidden aria-label="Attach pictures" accept={PIC_TYPES.join(',')} onChange={e => { addFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <button type="button" className="cw-b chat-attach" aria-label="Attach a picture" title="Attach a picture — or paste a screenshot (Ctrl V) or drop it here" onClick={() => filePick.current?.click()}><Icon name="image" /></button>
          <span style={{ flex: 1 }} />
          {session.contextLeftPct !== undefined && <span className="chat-ctxw">
            <button ref={ctxBtn} type="button" className={`chat-ctx${session.contextLevel ? ' low' : ''}`} aria-haspopup="menu" aria-expanded={ctxOpen} onClick={() => setCtxOpen(o => !o)}
              title={`${session.contextLevel ? 'Context is running low: Claude Code will compact the conversation soon (it summarizes what came before). Starting a new session keeps answers sharp.' : 'How much room is left before Claude Code compacts the conversation'}${contextLine(session) ? `\n${contextLine(session)}` : ''}\nClick for context actions`}>{session.contextLeftPct}% context left</button>
            {ctxOpen && <Menu label="Context" onClose={() => { setCtxOpen(false); ctxBtn.current?.focus(); }}>
              <button type="button" role="menuitem" onClick={() => ctxPick('/context')}><code>/context</code> See what fills it</button>
              <button type="button" role="menuitem" onClick={() => ctxPick('/compact ')}><code>/compact</code> Summarize to free room — add what to keep</button>
              <button type="button" role="menuitem" onClick={() => ctxPick('/usage')}><code>/usage</code> Plan limits</button>
            </Menu>}
          </span>}
          {session.contextLevel && session.contextLeftPct !== undefined && !running && <button type="button" className="btn tiny chat-compact" title="Summarize the conversation now to free context (Claude Code's /compact) — it goes into the box, you send it" onClick={() => { setText('/compact'); box.current?.focus(); }}>/compact</button>}
          {/* a hand-over to a background session goes through once sent (stop, resume): no Stop that would only pretend */}
          {running && (turns[turns.length - 1]?.bg
            ? <span className="chat-stopping" role="status" title="Claude Code moves the session to the background with your message; Stop Claude shows once it works">Handing it to the background session…</span>
            : <button className="btn danger" onClick={onStop}>■ Stop</button>)}
          {canStopBg && (stopping
            ? <span className="chat-stopping" role="status">Stopping…</span>
            : <button type="button" className="btn danger" onClick={onStopBg} title="Stop Claude — like Ctrl+C in its background process. The conversation is kept: your next message continues it.">■ Stop Claude</button>)}
          {queueing
            ? <button className="btn chat-send" disabled={!text.trim() && !pics.length} onClick={submit} title="Queue it: it goes when Claude finishes (Enter)">Queue <kbd>↩</kbd></button>
            : <button className="btn pri chat-send" disabled={locked || (!text.trim() && !pics.length)} onClick={submit} title="Send (Enter) · new line: Shift+Enter">Send <kbd>↩</kbd></button>}
        </div>
      </div>)}
  </>;

  return (
    <div className="chat">
      {!docked && <div className="chat-h"><b>Chat with this session</b><small>{(session.pid && session.kind !== 'bg') || branch || session.resumeId ? 'continues this conversation in a copy of this chat' : 'your message is added to this same conversation'}</small></div>}
      {!docked && off}
      {!docked && turns.length === 0 && empty && status?.available ? <div className="chat-empty">{empty}</div> : null}
      {shownTurns.length > 0 && (
        <div className="chat-log">
          {shownTurns.map((t, i) => (
            <div key={i} className="turn">
              {t.me && !(docked && t.running && seen?.(t.me, t.at)) && <div className="me">{t.pics && <span className="me-pics">{t.pics.map((u, k) => <img key={k} src={u} alt={`Picture ${k + 1} you sent`} />)}</span>}{t.me}<time>{hhmm(t.at)}</time></div>}
              <div className="bot">
                <span className="by"><span className="via">Claude · {modelLabel(t.reply.model ?? t.model).name}</span>{!t.me && <time>{hhmm(t.at)}</time>}</span>
                {(() => {
                  // Allow all is for permission questions only: a plan or Claude's own question needs you to read it
                  const pending = t.reply.parts.filter(p => p.kind === 'ask' && p.state === 'pending' && !p.plan && !p.questions) as { requestId: string }[];
                  const out: React.ReactNode[] = []; let steps: string[] = [];
                  const flush = (k: string) => { if (steps.length) { const list = steps; out.push(<details key={k} className="steps"><summary>› {list.length} step{list.length === 1 ? '' : 's'}</summary>{list.map((x, n) => <div key={n} className="tl mono">{x}</div>)}</details>); steps = []; } };
                  t.reply.parts.forEach((p, j) => {
                    if (p.kind === 'tool') { steps.push(p.text); return; }
                    flush(`s${j}`);
                    if (p.kind === 'text') out.push(<Md key={j} text={p.text} />);
                    else if (p.kind === 'denied') out.push(<div key={j} className="tl mono denied">⛔ {p.text}</div>);
                    else if (p.kind === 'ask' && p.plan) out.push(<PlanAsk key={j} plan={p.plan} state={p.state} onAnswer={ok => reply(p.requestId, ok)} />);
                    else if (p.kind === 'ask' && p.questions) out.push(<QuestionAsk key={j} questions={p.questions} state={p.state} onAnswer={a => reply(p.requestId, !!a, a ?? undefined)} />);
                    else if (p.kind === 'ask') out.push(
                      <div key={j} className={`ask ${p.state}`} title={p.detail}>
                        <span className="ask-i">◆</span><code className="ask-c" title={p.text}>{relTo(p.text, session.cwd)}</code>
                        {p.state === 'pending'
                          ? <><button className="btn pri" onClick={() => reply(p.requestId, true)}>Allow</button><button className="btn" onClick={() => reply(p.requestId, false)}>Deny</button></>
                          : p.failed ? null : <small className="ask-r">{p.state === 'allowed' ? '✓ Allowed' : '✗ Denied'}</small>}
                        {p.failed && <small className="ask-r err" role="alert">{p.failed}</small>}
                      </div>);
                  });
                  flush('end');
                  if (pending.length > 1) out.push(<button key="all" className="btn allowall" onClick={() => pending.forEach(p => reply(p.requestId, true))}>Allow all {pending.length}</button>);
                  return out;
                })()}
                {t.running && t.reply.status === 'compacting' && <div className="cworking" role="status" aria-label="Compacting conversation"><div className="cw-1"><span className="ns-spin" aria-hidden="true" /><b>Compacting conversation…</b></div><div className="cw-2"><span aria-hidden="true">⎿</span><span>Claude Code summarizes the conversation so far to free up context</span></div></div>}
                {t.running && !t.reply.parts.length && t.reply.status !== 'compacting' && <div className="typing"><i /><i /><i /></div>}
                {t.reply.error && <div className="err">{t.reply.error}</div>}
                {t.reply.background && <div className="chat-bgnote" role="status">Sent — Claude works on it as a Claude Code background session{t.reply.background.copy ? ' (a copy: the terminal has the original open)' : ''}; its reply shows in the conversation. In a terminal: <code>claude attach {t.reply.background.short}</code></div>}
                {t.reply.done && !t.reply.background && <div className="meta mono">{t.reply.done.ok ? '✓' : '✗'} {[...(showCost && t.reply.done.costUsd !== undefined ? [usd(t.reply.done.costUsd)] : []), ...(t.reply.done.ms ? [`${(t.reply.done.ms / 1000).toFixed(1)}s`] : [])].join(' · ')}</div>}
              </div>
            </div>))}
          <div ref={end} />
        </div>)}
      {!docked && bottom}
      {docked && composeInto ? createPortal(<div className="chat docked">{off}{bottom}</div>, composeInto) : null}
    </div>
  );
}


const APPR_FULL = 'Claude Code asks its questions (Allow / Deny, a choice) in the session itself. Turn on Settings → Connections → “Answer terminal prompts and questions here” to answer them in this chat; otherwise answer them with claude attach.';

/** ExitPlanMode: the plan Claude wants to carry out, in full, with Approve plan / Keep planning */
function PlanAsk({ plan, state, onAnswer }: { plan: string; state: 'pending' | 'allowed' | 'denied'; onAnswer: (ok: boolean) => void }) {
  return <div className={`ask-card ${state}`} role="group" aria-label="Plan to approve">
    <div className="ak-h"><span className="ak-i" aria-hidden="true">◆</span><b>Plan ready</b><small>Claude will start once you approve it</small></div>
    <div className="ak-b"><Md text={plan} /></div>
    <div className="ak-f">{state === 'pending'
      ? <><button className="btn pri" onClick={() => onAnswer(true)}>Approve plan</button><button className="btn" onClick={() => onAnswer(false)} title="Claude stays in plan mode; tell it what to change in your next message">Keep planning</button></>
      : <small className="ask-r">{state === 'allowed' ? '✓ Approved' : '✗ Kept planning'}</small>}</div>
  </div>;
}

/** AskUserQuestion: each question with its choices (one, or several when it says so) or your own words; Answer sends them all */
export function QuestionAsk({ questions, state, onAnswer, wait = false }: { questions: AskQuestion[]; state: 'pending' | 'allowed' | 'denied'; onAnswer: (answers: Record<string, string> | null) => void; wait?: boolean }) {
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [other, setOther] = useState<Record<number, string>>({});
  const OTHER = '\u0000other';
  const value = (i: number) => (picked[i] ?? []).map(v => (v === OTHER ? (other[i] ?? '').trim() : v)).filter(Boolean).join(', ');
  const ready = questions.every((_, i) => value(i));
  const toggle = (i: number, v: string, multi?: boolean) => setPicked(p => ({ ...p, [i]: multi ? ((p[i] ?? []).includes(v) ? (p[i] ?? []).filter(x => x !== v) : [...(p[i] ?? []), v]) : [v] }));
  const done = state !== 'pending';
  return <div className={`ask-card ${state}`} role="group" aria-label="Claude asks you">
    <div className="ak-h"><span className="ak-i" aria-hidden="true">?</span><b>Claude asks you</b></div>
    {questions.map((q, i) => <fieldset key={i} className="ak-q" disabled={done}>
      <legend>{q.header && <span className="ak-tag">{q.header}</span>}{q.question}{q.multiSelect && <small> · pick any</small>}</legend>
      {[...q.options, { label: 'Other', description: 'Your own answer' }].map((o, k) => {
        const v = k === q.options.length ? OTHER : o.label;
        const on = (picked[i] ?? []).includes(v);
        return <label key={k} className={`ak-o${on ? ' on' : ''}`}>
          <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`q${i}`} checked={on} onChange={() => toggle(i, v, q.multiSelect)} />
          <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}</span>
        </label>;
      })}
      {(picked[i] ?? []).includes(OTHER) && <input className="ak-other" aria-label={`Your answer to: ${q.question}`} value={other[i] ?? ''} onChange={e => setOther(x => ({ ...x, [i]: e.target.value }))} autoFocus />}
    </fieldset>)}
    <div className="ak-f">{done
      ? <small className="ask-r">{state === 'allowed' ? '✓ Answered' : '✗ Skipped'}</small>
      : <><button className="btn pri" disabled={!ready || wait} onClick={() => onAnswer(Object.fromEntries(questions.map((q, i) => [q.question, value(i)])))}>Answer</button>
        <button className="btn" disabled={wait} onClick={() => onAnswer(null)} title="Claude goes on without your answer">Skip</button></>}</div>
  </div>;
}

/** Why the chat cannot reach the chat helper, and the one thing to do about it — in the words of the system it runs on. */
export function HelperOff({ reason, cmd, host: given }: { reason: string; cmd: string; host?: HostInfo | null }) {
  const fetched = useHost();
  const host = given !== undefined ? given : fetched;
  if (reason === 'no-answer') {
    const fix = firewallFix(host);
    // Docker on Linux: a host firewall drops the container → helper connection; macOS / Docker Desktop: the helper hangs
    if (fix) return <div className="chat-off"><b>The chat helper does not answer.</b> The dashboard runs in Docker and reaches the helper at <code>{host?.bridgeAddr ?? '172.17.0.1'}:{host?.bridgePort ?? 7421}</code>; {host?.firewall ? <>the firewall on this computer ({host.firewall}) drops that.</> : <>a firewall on this computer (ufw on Ubuntu, firewalld on Fedora) usually drops that.</>} Allow it once, then reload this page: <span className="cmdrow"><code className="cmd">{fix}</code><CopyButton text={fix} label="Copy firewall command" /></span>Not started yet? Start it: <span className="cmdrow"><code className="cmd">{cmd}</code><CopyButton text={cmd} label="Copy start command" /></span><small>More in Settings → Connections.</small></div>;
    return <div className="chat-off"><b>The chat helper does not answer.</b> Restart it on this computer: <span className="cmdrow"><code className="cmd">{cmd}</code><CopyButton text={cmd} label="Copy restart command" /></span><small>More in Settings → Connections.</small></div>;
  }
  if (reason === 'server') return <div className="chat-off"><b>The dashboard server is not answering.</b> It may be restarting (an update, or Docker starting) — the chat comes back by itself. If it stays like this: <code className="cmd">docker compose ps</code></div>;
  if (reason === 'bad-token') return <div className="chat-off"><b>The chat helper does not accept the dashboard's key.</b> Restart the helper on this computer — it reads its key again: <span className="cmdrow"><code className="cmd">{cmd}</code><CopyButton text={cmd} label="Copy restart command" /></span></div>;
  return <div className="chat-off"><b>Chat helper is not running.</b> It runs your own <code>claude</code> for the dashboard (only on this computer). Start it once in a terminal — and again after a restart of the computer: <span className="cmdrow"><code className="cmd">{cmd}</code><CopyButton text={cmd} label="Copy start command" /></span><small>More in Settings → Connections.</small></div>;
}
