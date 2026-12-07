import { bridgeCmd } from './installCmd';
/** a question Claude asks you (AskUserQuestion): pick one option (or several), or write your own */
export interface AskQuestion { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }
export type ChatPart = { kind: 'text' | 'tool' | 'denied'; text: string } | { kind: 'ask'; text: string; detail?: string; requestId: string; state: 'pending' | 'allowed' | 'denied'; /** the answer did not reach Claude: why */ failed?: string;
  /** ExitPlanMode: the plan to approve */ plan?: string; /** AskUserQuestion: what Claude asks */ questions?: AskQuestion[] };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
/** AskUserQuestion's input, kept only in the expected shape */
const questionsOf = (input: any): AskQuestion[] | undefined => {
  if (!Array.isArray(input?.questions)) return undefined;
  const qs = input.questions.slice(0, 10).flatMap((q: any) => {
    const question = str(q?.question, 2000);
    const options = Array.isArray(q?.options) ? q.options.slice(0, 12).flatMap((o: any) => { const label = str(o?.label, 200); return label ? [{ label, ...(str(o?.description, 600) ? { description: str(o.description, 600) } : {}) }] : []; }) : [];
    return question ? [{ question, ...(str(q.header, 60) ? { header: str(q.header, 60) } : {}), multiSelect: q.multiSelect === true, options }] : [];
  });
  return qs.length ? qs : undefined;
};
export interface ChatState { model?: string; sessionId?: string; parts: ChatPart[]; /** Claude Code says what it is busy with (compacting the conversation) */ status?: 'compacting'; /** handed to Claude Code as a background session: its reply comes in the conversation */ background?: { short: string; copy: boolean }; done?: { ok: boolean; costUsd?: number; ms?: number }; error?: string }
/** Claude Code's own plumbing — not worth a line in the chat */
const HIDDEN = new Set(['ToolSearch', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);
export const initialChat = (): ChatState => ({ parts: [] });

const brief = (name: string, input: any): string => {
  const v = input?.command ?? input?.file_path ?? input?.pattern ?? input?.url ?? input?.query ?? input?.description ?? '';
  return `${name.startsWith('mcp__') ? name.split('__').slice(1).join(' · ') : name} ${String(v).split('\n')[0]}`.trim().slice(0, 140);
};

/** Fold one `claude -p --output-format stream-json` line into what the chat box shows. */
export function chatReduce(s: ChatState, l: any): ChatState {
  const parts = s.parts.slice();
  const last = parts[parts.length - 1];
  switch (l?.type) {
    case 'system':
      if (l.subtype === 'status') { const { status: _, ...rest } = s; return l.status === 'compacting' ? { ...s, status: 'compacting' } : rest; }
      return l.subtype === 'init' ? { ...s, ...(l.model ? { model: l.model } : {}), ...(l.session_id ? { sessionId: l.session_id } : {}) } : s;
    case 'stream_event': {
      const d = l.event?.delta;
      if (l.event?.type === 'content_block_delta' && d?.type === 'text_delta') {
        if (last?.kind === 'text' && !s.done) parts[parts.length - 1] = { kind: 'text', text: last.text + d.text };
        else parts.push({ kind: 'text', text: d.text });
        return { ...s, parts };
      }
      return s;
    }
    case 'assistant': // full message arrives after its deltas: keep the streamed text, add tool calls
      for (const c of l.message?.content ?? []) if (c.type === 'tool_use' && !HIDDEN.has(c.name)) parts.push({ kind: 'tool', text: brief(c.name, c.input) });
      return { ...s, parts };
    case 'user':
      for (const c of l.message?.content ?? []) if (c.type === 'tool_result' && c.is_error && /denied|permission/i.test(JSON.stringify(c.content))) parts.push({ kind: 'denied', text: String(typeof c.content === 'string' ? c.content : 'Permission denied').slice(0, 200) });
      return { ...s, parts };
    case 'control_request':
      if (l.request?.subtype !== 'can_use_tool') return s;
      { // the question replaces the tool line it is about — never both
        const t = brief(l.request.tool_name ?? 'tool', l.request.input);
        const i = parts.map(p => p.kind === 'tool' && p.text === t).lastIndexOf(true);
        if (i >= 0) parts.splice(i, 1);
      }
      {
        const tool = l.request.tool_name, input = l.request.input;
        const plan = tool === 'ExitPlanMode' ? str(input?.plan, 50_000) : undefined;
        const questions = tool === 'AskUserQuestion' ? questionsOf(input) : undefined;
        parts.push({ kind: 'ask', text: brief(tool ?? 'tool', input), ...(l.request.description ? { detail: String(l.request.description) } : {}), requestId: l.request_id, state: 'pending', ...(plan ? { plan } : {}), ...(questions ? { questions } : {}) });
      }
      return { ...s, parts };
    // the helper recorded an answer (from this tab or another): a replay after a reconnect shows it answered
    case 'bridge_answered': return typeof l.request_id === 'string' ? answerAsk(s, l.request_id, l.allow === true) : s;
    case 'bridge_bg': return typeof l.sessionId === 'string' ? { ...s, sessionId: l.sessionId, done: { ok: true }, background: { short: l.sessionId.slice(0, 8), copy: l.copy === true } } : s;
    case 'result': return { ...s, done: { ok: !l.is_error, costUsd: l.total_cost_usd, ms: l.duration_ms }, ...(l.is_error && l.result ? { error: String(l.result) } : {}) };
    // Claude's own words (a usage limit, a bad session…) came first: the exit that follows says nothing more
    case 'bridge_error': return s.error ? s : { ...s, error: l.message ? String(l.message).slice(0, 400) : helpFor(String(l.stderr || '').trim().split('\n').filter(Boolean).pop() || (l.signal ? `Claude stopped unexpectedly (${l.signal})` : `claude exited with code ${l.code}`)) };
    default: return s;
  }
}

/** Why a message could not be sent (the server's or helper's short reason), said for a person, with what to do. */
export function sendWhy(raw: string): string {
  const m = raw.replace(/^\d{3} /, '').slice(0, 400);
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'The dashboard server is not answering — is Docker running? Your message is back in the box.';
  if (/chat helper is not running/i.test(m)) return `The chat helper is not running, so the message was not sent. Start it with ${bridgeCmd()} (more in Settings → Connections).`;
  if (/already running|session is busy/i.test(m)) return 'Claude is still working in this session. Your message is back in the box — send it when it finishes.';
  if (/update is running/i.test(m)) return 'The dashboard is updating. Send again in a minute.';
  if (/session not found/i.test(m)) return 'This session is not known to the dashboard any more.';
  if (/session folder no longer exists/i.test(m)) return 'The session\u2019s folder is gone, so Claude cannot continue it there.';
  return m;
}

/** A failure the person can fix gets the fix next to it; anything else is shown as Claude Code said it. */
export function helpFor(raw: string): string {
  const m = raw.slice(0, 400);
  if (/please run \/login|not logged in|invalid api key|oauth token|authentication/i.test(m)) return `${m} — Claude Code is not signed in for the chat helper: run \`claude\` in a terminal and /login, then try again.`;
  if (/unknown option|unrecognized option/i.test(m)) return `${m} — your Claude Code is older than this dashboard: update Claude Code (claude update), then restart the chat helper.`;
  if (/ENOENT|command not found/i.test(m)) return `The chat helper could not find Claude Code (${m}). Install it, then restart the helper — Settings → Connections.`;
  if (/model.*(not found|not available|invalid|does not exist)|invalid model/i.test(m)) return `${m} — pick another model in the menu below.`;
  return m;
}

/** Record the person's answer on a pending question (once). */
export function answerAsk(s: ChatState, requestId: string, allow: boolean): ChatState {
  return { ...s, parts: s.parts.map(p => (p.kind === 'ask' && p.requestId === requestId && p.state === 'pending' ? { ...p, state: allow ? 'allowed' : 'denied', failed: undefined } : p)) };
}

/** The answer did not arrive. A question the run no longer has stays closed and says so; any other failure opens it
 *  again, so you can answer once more. */
export function answerFailed(s: ChatState, requestId: string, error: string): ChatState {
  // the api's error is "<status> {\"error\":\"…\"}": keep only the reason
  const why = error.match(/"error"\s*:\s*"([^"]+)"/)?.[1] ?? error.replace(/^\d{3}\s*/, '');
  const gone = /no such question|not found|no such run/i.test(why);
  return { ...s, parts: s.parts.map(p => (p.kind === 'ask' && p.requestId === requestId
    ? { ...p, state: gone ? p.state : 'pending', failed: gone ? 'This question is no longer open — the run has ended.' : `Your answer did not reach Claude (${why}). Try again.` } : p)) };
}
