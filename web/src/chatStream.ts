/** a question Claude asks you (AskUserQuestion): pick one option (or several), or write your own */
export interface AskQuestion { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] }
export type ChatPart = { kind: 'text' | 'tool' | 'denied'; text: string } | { kind: 'ask'; text: string; detail?: string; requestId: string; state: 'pending' | 'allowed' | 'denied';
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
export interface ChatState { model?: string; sessionId?: string; parts: ChatPart[]; /** Claude Code says what it is busy with (compacting the conversation) */ status?: 'compacting'; done?: { ok: boolean; costUsd?: number; ms?: number }; error?: string }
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
    case 'result': return { ...s, done: { ok: !l.is_error, costUsd: l.total_cost_usd, ms: l.duration_ms }, ...(l.is_error && l.result ? { error: String(l.result) } : {}) };
    case 'bridge_error': return { ...s, error: (String(l.stderr || '').trim().split('\n').pop() || `claude exited with code ${l.code}`).slice(0, 400) };
    default: return s;
  }
}

/** Record the person's answer on a pending question (once). */
export function answerAsk(s: ChatState, requestId: string, allow: boolean): ChatState {
  return { ...s, parts: s.parts.map(p => (p.kind === 'ask' && p.requestId === requestId && p.state === 'pending' ? { ...p, state: allow ? 'allowed' : 'denied' } : p)) };
}
