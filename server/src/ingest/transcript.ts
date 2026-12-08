import { scriptMeta } from './workflows.js';
import { createHash } from 'node:crypto';
import { MAIN, type AvEvent, type PrRef, type Source, type UsageRec } from '@av/shared';
import { redact, redactUrl, truncate } from './redact.js';
import { fileCallOf, fileResultOf, type FileCall, type FileResult } from './fileChanges.js';

export interface LineCtx { sessionId: string; agentId: string }

export const PERM_MODES = new Set(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk', 'manual']);

export interface ParsedLine {
  events: AvEvent[];
  usage?: UsageRec;
  toolUseIds: string[];
  title?: string;
  /** a session name the user chose (/rename) */
  customTitle?: string;
  permissionMode?: string;
  /** lines copied from another session (moved to the background / forked) carry that session's id */
  continuesFrom?: string;
  branch?: string;
  cwd?: string;
  ts?: number;
  source?: Source;
  /** first user text of the transcript (sub-agent task) */
  userText?: string;
  /** not JSON, or JSON that is not an object (a torn write, a stray value) */
  invalid?: true;
  /** a line type this parser does not know, or a known type in a shape it cannot read (a newer Claude Code format?) */
  unknownType?: string;
  /** Edit / MultiEdit / Write / NotebookEdit calls, with the diff their input asks for */
  fileCalls?: FileCall[];
  /** the outcome of every tool result on this line (stored only where it matches a file change) */
  fileResults?: FileResult[];
}

/** Line types the parser reads. */
const HANDLED_TYPES = new Set(['assistant', 'user', 'system', 'custom-title', 'agent-name', 'permission-mode', 'ai-title']);
/** Line types Claude Code writes that carry nothing the dashboard shows (bookkeeping, request mirrors, account ids): known, skipped on purpose. */
export const IGNORED_TYPES = new Set([
  'attachment', 'api-request', 'api-request-blob', 'api-request-shape', 'last-prompt', 'atis-latch', 'mode', 'session-owner', 'agent-color',
  'file-history-snapshot', 'file-history-delta', 'queue-operation', 'tools-used', 'isolation-latch', 'cost-state', 'continued-in',
  'artifact-autoreact-ledger', 'artifact-comment-monitor', 'summary', 'progress', 'pr-link', 'tag',
]);
/** Ignored types whose lines hold no header field either (no timestamp, cwd, branch): skipped without parsing them (they are large). */
const SKIP_UNPARSED = /^\{"type":"(?:api-request-blob|file-history-snapshot)"/;

const typeKey = (t: unknown): string => (t === undefined || t === null ? '(no type)' : typeof t === 'string' && /^[\w.:-]{1,40}$/.test(t) ? t : '(other)');
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
/** a token count: a finite, non-negative number (anything else counts as 0) */
const count = (v: unknown): number => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? n : 0; };

type J = Record<string, any>;

export function sourceOf(entrypoint: unknown): Source | undefined {
  if (typeof entrypoint !== 'string' || !entrypoint) return undefined;
  if (entrypoint.includes('desktop')) return 'desktop';
  if (entrypoint === 'cli') return 'cli';
  if (entrypoint.startsWith('sdk')) return 'sdk';
  return 'other';
}

/** a Workflow call by its name: the script's meta name, else the saved script's file name (never the script or its path) */
function workflowName(input: J): string | undefined {
  if (typeof input.name === 'string' && input.name.trim()) return truncate(redact(input.name.trim()), 80);
  if (typeof input.script === 'string') { const n = scriptMeta(input.script).name; return n ? truncate(redact(n), 80) : 'workflow'; }
  if (typeof input.scriptPath === 'string') {
    const b = input.scriptPath.split(/[\\/]/).pop() ?? '';
    const n = b.replace(/\.(m?js|ts)$/, '').replace(/-wf_[A-Za-z0-9_-]+$/, '');
    return n ? truncate(redact(n), 80) : 'workflow';
  }
  return 'workflow';
}

export function targetOf(name: string, input: J | undefined): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  switch (name) {
    case 'Bash': return typeof input.command === 'string' ? truncate(redact(input.command), 4000) : undefined; // whole, for the journal (cards clamp it)
    case 'WebFetch': return typeof input.url === 'string' ? redactUrl(input.url) : undefined;
    case 'WebSearch': return typeof input.query === 'string' ? truncate(redact(input.query), 200) : undefined;
    case 'Read': case 'Edit': case 'Write': case 'NotebookEdit': return str(input.file_path) ?? str(input.notebook_path);
    case 'Grep': case 'Glob': return typeof input.pattern === 'string' ? truncate(redact(input.pattern), 200) : undefined;
    case 'Agent': case 'Task': return typeof input.description === 'string' ? truncate(redact(input.description), 200) : undefined;
    case 'Skill': return typeof input.skill === 'string' ? input.skill : undefined;
    case 'TodoWrite': { const t = todosOf(input); return t ? `${t.done}/${t.n} done` : undefined; }
    case 'TaskUpdate': return typeof input.taskId === 'string' ? truncate(redact(input.taskId), 40) : undefined;
    case 'ExitPlanMode': return typeof input.plan === 'string' ? 'Plan' : undefined;
    case 'Workflow': return workflowName(input);
  }
  // newer tools: a name-like field first (never a whole script or a long path when a name is there)
  for (const k of ['description', 'name', 'title', 'subject']) if (typeof input[k] === 'string' && input[k]) return truncate(redact(input[k] as string), 120);
  for (const v of Object.values(input)) if (typeof v === 'string' && v) return truncate(redact(v), 120);
  return undefined;
}

const TODO_MARK: Record<string, string> = { completed: '[x]', in_progress: '[>]' };
/** A TodoWrite list as lines: "[x] done", "[>] in progress", "[ ] pending" (at most 50, each redacted and capped). */
function todosOf(input: J): { lines: string; done: number; n: number } | undefined {
  if (!Array.isArray(input.todos)) return undefined;
  // an emptied list is kept too: it replaces the one before
  const items = (input.todos as J[]).filter(t => t && typeof t.content === 'string').slice(0, 50);
  const lines = items.map(t => `${TODO_MARK[String(t.status)] ?? '[ ]'} ${truncate(redact(String(t.content).replace(/\s+/g, ' ').trim()), 300)}`).join('\n');
  return { lines, done: items.filter(t => t.status === 'completed').length, n: items.length };
}
/** What a plan / task tool says, kept for the chat side panel: the list, the new status, the plan text. */
function planSnippetOf(name: string, input: J | undefined): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  if (name === 'TodoWrite') return todosOf(input)?.lines;
  if (name === 'TaskUpdate') return typeof input.status === 'string' ? input.status.slice(0, 40) : undefined;
  if (name === 'ExitPlanMode' && typeof input.plan === 'string') return truncate(redact(input.plan.trim()), 8000);
  return undefined;
}

/** User-role text that Claude Code wrote itself (compaction summary, interrupt marker), not something the user typed. */
export function isSyntheticPrompt(text: string): boolean {
  return text.startsWith('This session is being continued from a previous conversation') || /^\[Request interrupted by user[^\]]*\]$/.test(text.trim());
}

/** A file dragged into the terminal is pasted as its temp path: keep only the file name, so the question itself fits. */
const TEMP_FILE = /'(?:\/private)?\/var\/folders\/[^'\n]*\/([^/'\n]+\.(?:png|jpe?g|gif|webp|heic|tiff?|pdf))'|(?:\/private)?\/var\/folders\/\S*\/([^/\s]+\.(?:png|jpe?g|gif|webp|heic|tiff?|pdf))\b/gi;
/** A prompt as the person wrote it: Claude Code's <pasted_content id="…"> wrapper around pasted text is dropped, the text kept and marked. */
export const cleanPrompt = (text: string) => text
  .replace(/<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content\b[^>]*>/g, (_m, inner: string) => `[pasted] ${inner.replace(/\s+/g, ' ').trim()}`)
  .replace(/[ \t]+/g, ' ').trim();

export const shortTempPaths = (text: string) => text.replace(TEMP_FILE, (_m, quoted?: string, bare?: string) => `[${quoted ?? bare}]`);

function textOf(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    if (content.some(c => c?.type === 'tool_result')) return undefined;
    const t = content.find(c => c?.type === 'text');
    if (typeof t?.text !== 'string') return undefined;
    // pictures that came with it: how many, never their data (Claude Code's own paste already says [Image #1] in the text)
    const n = content.filter(c => c?.type === 'image').length;
    return n && !t.text.includes('[Image #') ? `[Image${n > 1 ? ` ×${n}` : ''}] ${t.text}` : t.text;
  }
  return undefined;
}

/** Background agents a task notification says were stopped (killed or failed); completed ones come from their own meta file. Works on the raw line, whatever its type. */
export function agentStops(line: string): { id: string; ts: number }[] {
  if (!line.includes('<task-notification>')) return [];
  let d: J; try { d = JSON.parse(line); } catch { return []; }
  const ts = Date.parse(typeof d.timestamp === 'string' ? d.timestamp : '') || 0;
  const out: { id: string; ts: number }[] = [];
  for (const m of JSON.stringify(d).replace(/\\n/g, '\n').matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
    const id = /<task-id>([\w-]{1,64})<\/task-id>/.exec(m[1])?.[1];
    const st = /<status>(\w+)<\/status>/.exec(m[1])?.[1];
    if (id && (st === 'killed' || st === 'failed')) out.push({ id, ts });
  }
  return out;
}

type Sched = NonNullable<AvEvent['sched']>;
const SCHED_ID = /^[\w-]{1,64}$/;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
const prompt = (v: unknown) => (typeof v === 'string' && v.trim() ? truncate(redact(cleanPrompt(v)), 2000) : undefined);

/** A schedule tool call: CronCreate (a cron job), CronDelete (stops one), ScheduleWakeup (/loop's next wake-up, or its stop). */
export function scheduleOf(name: string, input: J | undefined): { sched: Sched; prompt?: string } | undefined {
  if (!input || typeof input !== 'object') return undefined;
  if (name === 'CronCreate' && typeof input.cron === 'string' && input.cron.length <= 100) return { sched: { via: 'cron', cron: input.cron.trim(), recurring: input.recurring !== false }, prompt: prompt(input.prompt) };
  if (name === 'CronDelete' && typeof input.id === 'string' && SCHED_ID.test(input.id)) return { sched: { via: 'cron', id: input.id, stop: true } };
  if (name === 'ScheduleWakeup') {
    if (input.stop === true) return { sched: { via: 'loop', id: 'loop', stop: true } };
    const delaySec = num(input.delaySeconds);
    const reason = typeof input.reason === 'string' && input.reason.trim() ? truncate(redact(input.reason.trim()), 200) : undefined;
    return { sched: { via: 'loop', id: 'loop', ...(delaySec ? { delaySec } : {}), ...(reason ? { reason } : {}) }, prompt: prompt(input.prompt) };
  }
  return undefined;
}

/** What a schedule tool answered: the job's id, its words and first run (CronCreate), or when /loop wakes up next (ScheduleWakeup). */
export function scheduledOf(r: unknown): Sched | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const o = r as J;
  if (typeof o.id === 'string' && SCHED_ID.test(o.id) && typeof o.humanSchedule === 'string') {
    const nextAt = num(o.nextFireAt), maxAgeMs = num(o.maxAgeMs);
    return { via: 'cron', id: o.id, human: truncate(o.humanSchedule, 100), recurring: o.recurring !== false, durable: o.durable === true, ...(nextAt ? { nextAt } : {}), ...(maxAgeMs ? { maxAgeMs } : {}) };
  }
  if ('scheduledFor' in o && 'clampedDelaySeconds' in o) {
    if (o.stopped === true) return { via: 'loop', id: 'loop', stop: true };
    const nextAt = num(o.scheduledFor);
    return nextAt ? { via: 'loop', id: 'loop', nextAt } : undefined;
  }
  return undefined;
}

/** what a step that worked printed, as Claude Code shows it under the call: a Read's line count, else the first lines */
function outputOf(text: string, r: J): string | undefined {
  if (r.file && typeof r.file === 'object' && typeof r.file.numLines === 'number') return `Read ${r.file.numLines} line${r.file.numLines === 1 ? '' : 's'}`;
  if (Array.isArray(r.structuredPatch) || r.type === 'create') return undefined; // its +/- line counts say it
  const lines = text.replace(/\s+$/, '').split('\n').map(l => l.replace(/\s+$/, ''));
  while (lines.length && !lines[0].trim()) lines.shift();
  if (!lines.length) return undefined;
  // redact first, then cut: a secret that crosses the cut is masked whole, never kept as a fragment
  // (each line pre-cut to 400 raw characters first: whatever is shown up to 160 is redacted with room to spare, and a huge line stays cheap)
  const head = redact(lines.slice(0, 6).map(l => l.slice(0, 400)).join('\n')).split('\n').map(l => truncate(l, 160));
  return head.join('\n').slice(0, 700) + (lines.length > 6 ? `\n… +${lines.length - 6} lines` : '');
}

/** a GitHub pull request or a GitLab merge request (nested groups), nothing after its number */
const PR_URL = /https:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d{1,9}|gitlab\.[\w.-]+\/(?:[\w.-]+\/){2,8}-\/merge_requests\/\d{1,9})(?![\w/])/;
const PR_ACTIONS = new Set(['created', 'edited', 'merged', 'closed', 'reopened', 'commented']);
/** Pull requests in a command's result: Claude Code's own record of what it did (gitOperation.pr) and the PR links the
 *  command printed on a line of their own (its stdout only: a file that was read never counts). Kept only when redacting changes nothing. */
function prsOf(r: J): PrRef[] | undefined {
  const out: PrRef[] = [];
  const urlOk = (u: unknown): u is string => typeof u === 'string' && u.length <= 300 && new RegExp(`^(?:${PR_URL.source})$`).test(u) && redact(u) === u;
  const g = r.gitOperation?.pr;
  if (g && typeof g === 'object') {
    const ref: PrRef = {};
    if (urlOk(g.url)) ref.url = g.url;
    if (Number.isInteger(g.number) && g.number > 0 && g.number < 1e9) ref.number = g.number;
    if (PR_ACTIONS.has(g.action)) ref.action = g.action;
    if (ref.url || (ref.number && ref.action)) out.push(ref);
  }
  // a link on a line of its own, as gh pr create / glab mr create print it (one inside other text is a grep or a file's content)
  if (typeof r.stdout === 'string') for (const line of r.stdout.slice(0, 200_000).split('\n')) {
    if (out.length >= 20) break;
    const u = line.trim();
    if (urlOk(u) && !out.some(x => x.url === u)) out.push({ url: u });
  }
  return out.length ? out : undefined;
}

/** a command's output without its tags and terminal colors, secrets redacted, at most 8000 characters */
function commandOutput(raw: string): string {
  const parts = [...raw.matchAll(/<local-command-std(?:out|err)>([\s\S]*?)<\/local-command-std(?:out|err)>/g)].map(m => m[1]);
  // eslint-disable-next-line no-control-regex
  const text = parts.join('\n').replace(/\u001b\[[0-9;]*m/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return text ? truncate(redact(text), 8000) : '';
}

/** your prompt as a chat event: the first 200 characters, and the whole text (up to 8000) when longer; temp paths shortened, secrets masked */
function promptEvent(base: { sessionId: string; agentId: string; ts: number }, id: string, shown: string): AvEvent {
  const ev: AvEvent = { ...base, id, kind: 'prompt', target: truncate(redact(shortTempPaths(shown)), 200) };
  // the whole prompt (as the narration keeps whole answers) for the journal's chat view; a short one is all in target
  if (shown.length > 200) ev.snippet = truncate(redact(shortTempPaths(shown.trim().replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n'))), 8000);
  return ev;
}

export function parseLine(line: string, ctx: LineCtx): ParsedLine {
  if (SKIP_UNPARSED.test(line)) return { events: [], toolUseIds: [] };
  let d: J;
  try { d = JSON.parse(line); } catch { return { events: [], toolUseIds: [], invalid: true }; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { events: [], toolUseIds: [], invalid: true };

  const out: ParsedLine = { events: [], toolUseIds: [] };
  if (!HANDLED_TYPES.has(d.type)) {
    if (!IGNORED_TYPES.has(d.type)) out.unknownType = typeKey(d.type);
  } else if ((d.type === 'assistant' || d.type === 'user') && (!d.message || typeof d.message !== 'object')) out.unknownType = `${d.type} (shape)`;
  // event ids come from the line uuid; a line without one gets a stable id from its content
  if (typeof d.uuid !== 'string' || !d.uuid) d.uuid = 'h' + createHash('sha1').update(line).digest('hex').slice(0, 20);
  const ts = typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN;
  if (!Number.isNaN(ts)) out.ts = ts;
  if (typeof d.gitBranch === 'string' && d.gitBranch) out.branch = d.gitBranch;
  if (typeof d.cwd === 'string' && d.cwd) out.cwd = d.cwd;
  const src = sourceOf(d.entrypoint);
  if (src) out.source = src;
  if (typeof d.requestSessionId === 'string' && d.requestSessionId !== ctx.sessionId && /^[\w-]{1,64}$/.test(d.requestSessionId)) out.continuesFrom = d.requestSessionId;
  const base = { sessionId: ctx.sessionId, agentId: ctx.agentId, ts: out.ts ?? 0 };

  if (d.type === 'custom-title' || d.type === 'agent-name') {
    const t = d.customTitle ?? d.agentName;
    if (typeof t === 'string' && t.trim()) out.customTitle = t.trim();
    return out;
  }

  if (d.type === 'permission-mode') {
    if (typeof d.permissionMode === 'string' && PERM_MODES.has(d.permissionMode)) out.permissionMode = d.permissionMode;
    return out;
  }

  // the end of a turn: how long it took (Claude Code's "Worked for …")
  if (d.type === 'system' && d.subtype === 'turn_duration') {
    if (typeof d.durationMs === 'number' && d.durationMs > 0) out.events.push({ ...base, id: `${d.uuid}:turn`, kind: 'turn', durationMs: Math.round(d.durationMs) });
    return out;
  }
  // a recap Claude Code writes for when you come back ("while you were away")
  if (d.type === 'system' && d.subtype === 'away_summary') {
    const text = typeof d.content === 'string' ? d.content.replace(/\s*\(turn off recaps in \/config\)\s*$/i, '').trim() : '';
    if (text) out.events.push({ ...base, id: `${d.uuid}:recap`, kind: 'recap', snippet: truncate(redact(text), 2000) });
    return out;
  }

  // what a slash command printed (/context, /cost …): Claude Code ran it itself and wrote its output here
  if (d.type === 'system' && d.subtype === 'local_command') {
    const o = ctx.agentId === MAIN && typeof d.content === 'string' ? commandOutput(d.content) : '';
    if (o) out.events.push({ ...base, id: `${d.uuid}:out`, kind: 'command_output', snippet: o });
    // the command itself (/resume, /model, /context …) is written the same way: its name only, never its arguments
    const name = ctx.agentId === MAIN && typeof d.content === 'string' ? /^\s*<command-name>\s*(\/[A-Za-z0-9:_-]{1,48})\s*<\/command-name>/.exec(d.content) : null;
    if (name) out.events.push({ ...base, id: `${d.uuid}:cmd`, kind: 'command', target: name[1]! });
    return out;
  }

  // /compact or an auto-compaction: only the trigger and the token counts are kept (the metadata also lists org ids and tools)
  if (d.type === 'system' && d.subtype === 'compact_boundary') {
    const m: J = d.compactMetadata && typeof d.compactMetadata === 'object' ? d.compactMetadata : {};
    const trigger = m.trigger === 'auto' || m.trigger === 'manual' ? m.trigger : undefined;
    const k = (n: unknown) => (typeof n === 'number' && n > 0 ? `${(n / 1000).toFixed(1)}k` : undefined);
    const pre = k(m.preTokens), post = k(m.postTokens);
    const detail = [trigger, pre && post ? `${pre} → ${post} tokens` : undefined].filter(Boolean).join(' · ');
    out.events.push({ ...base, id: `${d.uuid}:compact`, kind: 'compact', tool: 'Compact', ...(trigger ? { target: trigger } : {}), ...(detail ? { snippet: detail } : {}) });
    return out;
  }

  if (d.type === 'ai-title') {
    const t = d.aiTitle ?? d.title;
    if (typeof t === 'string') out.title = t;
    return out;
  }

  if (d.type === 'assistant' && d.message && typeof d.message === 'object') {
    const m = d.message as J;
    const content: J[] = Array.isArray(m.content) ? m.content : [];
    content.forEach((c, i) => {
      if (c?.type === 'thinking' && typeof c.thinking === 'string' && c.thinking.trim()) {
        out.events.push({ ...base, id: `${d.uuid}:k${i}`, kind: 'thinking', snippet: truncate(redact(c.thinking.trim().replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')), 4000) });
        return;
      }
      if (c?.type === 'text' && typeof c.text === 'string' && c.text.trim()) {
        // an API error Claude Code shows in place of a reply ("Login expired · Please run /login") is marked: never an answer
        out.events.push({ ...base, id: `${d.uuid}:t${i}`, kind: 'narration', ...(d.isApiErrorMessage === true ? { tool: 'ApiError' } : {}), snippet: truncate(redact(c.text.trim().replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')), 8000) });
        return;
      }
      if (c?.type !== 'tool_use' || typeof c.name !== 'string') return;
      const spawn = c.name === 'Agent' || c.name === 'Task';
      const ev: AvEvent = { ...base, id: `${d.uuid}:${i}`, kind: spawn ? 'agent_spawn' : 'tool_call', tool: c.name };
      const t = targetOf(c.name, c.input);
      if (t !== undefined) ev.target = t;
      const ps = planSnippetOf(c.name, c.input);
      if (ps !== undefined) ev.snippet = ps;
      if (typeof c.id === 'string') {
        ev.callId = c.id; out.toolUseIds.push(c.id);
        const fc = fileCallOf(c.name, c.input, { sessionId: ctx.sessionId, agentId: ctx.agentId, ts: base.ts, callId: c.id });
        if (fc) (out.fileCalls ??= []).push(fc);
      }
      out.events.push(ev);
      const sc = scheduleOf(c.name, c.input);
      if (sc) out.events.push({ ...base, id: `${d.uuid}:${i}:s`, kind: 'schedule', ...(typeof c.id === 'string' ? { callId: c.id } : {}), sched: sc.sched, ...(sc.prompt ? { snippet: sc.prompt } : {}) });
    });
    const u = m.usage && typeof m.usage === 'object' ? (m.usage as J) : undefined;
    if (u && typeof m.model === 'string' && !m.model.startsWith('<')) {
      const cc = u.cache_creation && typeof u.cache_creation === 'object' ? (u.cache_creation as J) : undefined;
      const w1h = count(cc?.ephemeral_1h_input_tokens);
      const w5 = cc ? count(cc.ephemeral_5m_input_tokens) : count(u.cache_creation_input_tokens);
      out.usage = {
        key: `${m.id}:${d.requestId ?? ''}`, ts: out.ts ?? 0, sessionId: ctx.sessionId, agentId: ctx.agentId, model: m.model,
        input: count(u.input_tokens), output: count(u.output_tokens), cacheRead: count(u.cache_read_input_tokens),
        cacheWrite: w5, cacheWrite1h: w1h,
        ...(typeof u.speed === 'string' && u.speed ? { speed: u.speed } : {}), ...(typeof u.service_tier === 'string' && u.service_tier ? { serviceTier: u.service_tier } : {}),
        // the line's reasoning effort (a short word; anything else is not stored)
        ...(typeof d.effort === 'string' && /^[a-z]{1,12}$/.test(d.effort) ? { effort: d.effort } : {}),
      };
    }
    return out;
  }

  if (d.type === 'user' && d.message && Array.isArray(d.message.content)) {
    d.message.content.forEach((c: J, i: number) => {
      if (c?.type !== 'tool_result' || typeof c.tool_use_id !== 'string') return;
      const text = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? c.content.map((x: J) => (typeof x?.text === 'string' ? x.text : '')).join(' ') : '';
      const r: J = d.toolUseResult && typeof d.toolUseResult === 'object' ? d.toolUseResult : {};
      (out.fileResults ??= []).push(fileResultOf(c, d.toolUseResult, text, ctx.sessionId));
      const denied = c.is_error && /doesn't want to proceed|was rejected|permission (was )?denied|user (denied|rejected)/i.test(text);
      const ev: AvEvent = { ...base, id: `${d.uuid}:r${i}`, kind: denied ? 'permission_denied' : 'tool_result', callId: c.tool_use_id, ok: !c.is_error };
      const code = /exit code (\d+)/i.exec(text);
      if (code) ev.exitCode = Number(code[1]);
      if (r.interrupted === true) ev.interrupted = true;
      if (r.timedOutAfterMs) ev.timedOut = true;
      if (Array.isArray(r.structuredPatch)) {
        let add = 0, rem = 0;
        for (const h of r.structuredPatch) for (const l of Array.isArray(h?.lines) ? h.lines : []) { if (typeof l !== 'string') continue; if (l.startsWith('+')) add++; else if (l.startsWith('-')) rem++; }
        ev.added = add; ev.removed = rem;
      }
      // a Write that creates a file has no patch: all of its lines are new
      if (r.type === 'create' && typeof r.content === 'string' && !(ev.added ?? 0)) { ev.added = r.content.split('\n').filter((l: string, i: number, a: string[]) => l !== '' || i < a.length - 1).length; ev.removed = 0; }
      if (!c.is_error) { const o = outputOf(text, r); if (o) ev.output = o; }
      const prs = prsOf(r);
      if (prs) ev.prs = prs;
      if (c.is_error) {
        const err = (typeof r.stderr === 'string' && r.stderr.trim()) || text;
        if (err) ev.snippet = truncate(redact(err.trim().replace(/\s+/g, ' ')), 300);
      }
      out.events.push(ev);
      const sc = scheduledOf(d.toolUseResult);
      if (sc) out.events.push({ ...base, id: `${d.uuid}:r${i}:s`, kind: 'schedule', callId: c.tool_use_id, sched: sc });
    });
  }

  // a run of a scheduled job (CronCreate) or a /loop wake-up: Claude Code sends the job's prompt by itself
  if (d.type === 'user' && (d.wakeupSource === 'loop_wakeup' || (typeof d.scheduledTaskId === 'string' && /^[\w-]{1,64}$/.test(d.scheduledTaskId)))) {
    const sched: Sched = d.wakeupSource === 'loop_wakeup' ? { via: 'loop', id: 'loop' } : { via: 'cron', id: d.scheduledTaskId };
    // the prompt the run sent (a /loop wake-up is its slash command, written as you would type it)
    const raw = textOf(d.message?.content) ?? '';
    const cmd = /<command-name>([^<]{1,64})<\/command-name>/.exec(raw), args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw);
    const said = prompt(cmd ? `${cmd[1].trim()} ${args?.[1] ?? ''}` : raw.startsWith('<') ? '' : raw);
    out.events.push({ ...base, id: `${d.uuid}:fire`, kind: 'schedule_fire', sched, ...(said ? { snippet: said } : {}) });
    return out;
  }

  // a message you typed while Claude was working: Claude Code queues it and hands it over mid-turn,
  // written as an attachment line (queued_command), never as a user line — it is your prompt all the same.
  // Task notifications and sub-agent hand-backs travel the same way: only a human's prompt counts.
  if (d.type === 'attachment') {
    const a: J = d.attachment && typeof d.attachment === 'object' ? d.attachment : {};
    const human = a.type === 'queued_command' && a.commandMode === 'prompt' && a.origin?.kind === 'human' && !a.isMeta && !d.isMeta;
    if (human && ctx.agentId === MAIN && typeof a.prompt === 'string') {
      const shown = cleanPrompt(a.prompt);
      if (shown.trim() && !shown.startsWith('<') && !isSyntheticPrompt(shown)) { out.userText = a.prompt; out.events.push(promptEvent(base, String(d.uuid), shown)); }
    }
    return out;
  }

  // a compaction summary is a user-role line Claude Code writes after /compact or an auto-compaction: not a prompt, not a task
  if (d.type === 'user' && d.message && !d.isMeta && !d.isCompactSummary) {
    const text = textOf(d.message.content);
    if (text !== undefined) {
      out.userText = text;
      // older Claude Code wrote a command's output as a user line
      if (/^\s*<local-command-std(out|err)>/.test(text)) {
        const o = ctx.agentId === MAIN ? commandOutput(text) : '';
        if (o) out.events.push({ ...base, id: `${d.uuid}:out`, kind: 'command_output', snippet: o });
        return out;
      }
      const shown = cleanPrompt(text);
      // a slash command you typed (/clear, /context …): its name only, for the Library's habits; never its arguments
      const slash = ctx.agentId === MAIN && shown.startsWith('<') ? /<command-name>\s*(\/[A-Za-z0-9:_-]{1,48})\s*<\/command-name>/.exec(shown) : null;
      if (slash) out.events.push({ ...base, id: `${d.uuid}:cmd`, kind: 'command', target: slash[1]! });
      if (ctx.agentId === MAIN && !shown.startsWith('<') && !isSyntheticPrompt(shown)) {
        out.events.push(promptEvent(base, String(d.uuid), shown));
      }
    }
  }
  return out;
}
