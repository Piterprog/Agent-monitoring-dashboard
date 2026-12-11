import type { LiveSession } from '@av/shared';
import { prettyMcp } from './components/ToolChips';
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 48 * 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d`;
}
// a unit starts where the smaller one would round up to 1000 (999 950 → 1.0M, never 1000.0k)
export function ktok(n: number): string {
  if (n >= 999_950_000) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 999_950) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 999.5) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
}
export function usd(n: number): string {
  if (n > 0 && n < 0.005) return '<$0.01';
  return n >= 999.995 ? '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : '$' + n.toFixed(2);
}
export function tierName(t: string | undefined | null): string {
  if (!t) return 'API key';
  return t.replace(/^default_/, '').replace(/^claude_/, '').replace(/_/g, ' ')
    .replace(/\bmax (\d+)x\b/i, 'Max $1×').replace(/^./, c => c.toUpperCase());
}
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const fmtTime = (t: number) => new Date(t).toTimeString().slice(0, 8);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
const dayPart = (d: Date, now: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}`;
/** The one date style of the app, 24-hour: today "13:20", this year "Nov 30, 13:20", other years "Nov 30 2025, 13:20" (`always`: the date even today). */
export function fmtWhen(t: number, now = Date.now(), always = false): string {
  const d = new Date(t), n = new Date(now);
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return !always && d.toDateString() === n.toDateString() ? hm : `${dayPart(d, n)}, ${hm}`;
}
/** Date only, same style: "Nov 30", "Nov 30 2025". A "YYYY-MM-DD…" string is read as that calendar day (no time-zone shift). */
export function fmtDay(t: number | string, now = Date.now()): string {
  let d: Date;
  if (typeof t === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (!m) return t;
    d = new Date(+m[1], +m[2] - 1, +m[3]);
  } else d = new Date(t);
  return dayPart(d, new Date(now));
}
export const greeting = (d = new Date()) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 18 ? 'Good afternoon' : 'Good evening');

/** 'claude-opus-5-5' → { name: 'Opus 5.5', family: 'opus' }; dated suffixes and [1m] tags are dropped. */
export function modelLabel(id: string): { name: string; family: string } {
  // also Bedrock ("us.anthropic.claude-sonnet-4-5-20250929-v1:0") and Vertex ("claude-haiku-4-5@20251001") ids
  const m = /^(?:[a-z]{2,4}\.)?(?:anthropic\.)?claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:-v\d+(?::\d+)?)?(?:@\d{8})?(?:\[.*\])?$/.exec(id);
  if (!m) return { name: id, family: 'other' };
  const fam = m[1];
  return { name: `${fam[0].toUpperCase()}${fam.slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}`, family: fam };
}

/** Session name for cards: whole name, but never more than 65 characters. */
export const cardTitle = (name: string, max = 65): string => {
  const n = name.trim().replace(/\s+/g, ' ');
  // by characters, not UTF-16 units: an emoji is never cut in half
  const ch = Array.from(n);
  return ch.length > max ? ch.slice(0, max - 1).join('').trimEnd() + '…' : n;
};

/** Claude Code permission mode → its own short label (the ask-first default is "manual mode", as Claude Code shows it). */
export function permLabel(mode?: string): { text: string; tone: 'auto' | 'edits' | 'plan' | 'danger' | 'quiet' } | null {
  switch (mode) {
    case 'auto': return { text: 'auto mode', tone: 'auto' };
    case 'acceptEdits': return { text: 'accept edits', tone: 'edits' };
    case 'plan': return { text: 'plan mode', tone: 'plan' };
    case 'bypassPermissions': return { text: 'bypass permissions', tone: 'danger' };
    case 'dontAsk': return { text: "don't ask", tone: 'quiet' };
    case 'default': case 'manual': return { text: 'manual mode', tone: 'quiet' };
    default: return null;
  }
}

/** Time shown next to a status: a closed session shows when it closed (fixed); anything still going shows how long it has been. */
export function stateTime(key: string, since: number, now = Date.now()): string {
  if (key !== 'closed') return ago(now - since);
  return new Date(since).toDateString() === new Date(now).toDateString() ? fmtWhen(since, now) : fmtDay(since, now);
}

/** For names that repeat: a short tag to tell them apart (start time, or a short id); none for unique names. */
export function dupTags(items: { id: string; name: string; startedAt?: number }[]): Map<string, string | undefined> {
  const count = new Map<string, number>();
  for (const x of items) count.set(x.name, (count.get(x.name) ?? 0) + 1);
  return new Map(items.map(x => [x.id, (count.get(x.name) ?? 0) > 1 ? (x.startedAt ? fmtWhen(x.startedAt, Date.now(), true) : '#' + x.id.slice(0, 6)) : undefined]));
}

/** Display names that can be told apart: a repeated name gets its start time (or a short id). */
export function distinctNames(items: { id: string; name: string; startedAt?: number }[]): Map<string, string> {
  const tags = dupTags(items);
  return new Map(items.map(x => [x.id, tags.get(x.id) ? `${x.name} · ${tags.get(x.id)}` : x.name]));
}

/** Tooltip for a token count: what it includes, and the cache reads it leaves out. */
export const tokTitle = (s: { tokens: number; cacheReadTokens?: number }) =>
  `${s.tokens.toLocaleString()} new tokens (input + output + cache writes)` + (s.cacheReadTokens ? `\n+ ${ktok(s.cacheReadTokens)} cache reads — the context re-read on every turn, not counted` : '');


/** A folder path with the home folder written as ~ (shorter, nothing else cut). */
export const shortPath = (p: string) => p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
/** A project folder as Usage and Analysis name it: "~/shop", the home folder itself "Home folder (~)". */
export const projectName = (k: string) => { const n = k.startsWith('/') ? shortPath(k) : k; return n === '~' ? 'Home folder (~)' : n; };

/** "just now", "2m ago", "3h ago", "3d ago": a coarse age for notes that do not tick every second. */
export function agoShort(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

type CtxInfo = Pick<LiveSession, 'contextPct' | 'contextLevel' | 'contextLeftPct' | 'compaction'>;
const compactedHow = (c: NonNullable<LiveSession['compaction']>) => (c.trigger === 'auto' ? 'auto-compacted' : c.trigger === 'manual' ? 'compacted with /compact' : 'compacted');

/**
 * What the context needs to say on a card, like Claude Code's "Context low (N% remaining) · /compact" warning
 * (the levels come from the server): full (red), low (amber), or "compacted" while the new size is not known yet.
 */
export function contextHint(s: CtxInfo, now: number): { tone: 'full' | 'low' | 'compact'; label: string; text: string; value?: string; title: string } | null {
  if (s.contextPct === undefined && s.compaction?.pending) {
    const when = agoShort(now - s.compaction.at);
    return { tone: 'compact', label: 'compacted', value: when, text: `Compacted · ${when}`,
      title: `Conversation ${compactedHow(s.compaction)} ${when}. The context size shows again after the next model request.` };
  }
  if (s.contextPct === undefined) return null;
  const pct = Math.round(s.contextPct), left = s.contextLeftPct ?? 0;
  if (s.contextLevel === 'full') return { tone: 'full', label: 'ctx full', text: 'Context full · /compact',
    title: `Context full · /compact — ${pct}% of the window used, at Claude Code's auto-compact point. It compacts now, or run /compact (or /clear) to free up space.` };
  if (s.contextLevel === 'low') return { tone: 'low', label: 'ctx low', text: `Context low · ${left}% left`,
    title: `Context low — ${pct}% of the window used, ${left}% left until auto-compact. /compact to free up space.` };
  return null;
}

/** "Compacted 2m ago · auto" — the latest compaction of the main conversation. */
export function compactNote(s: CtxInfo, now: number): string | null {
  const c = s.compaction;
  if (!c) return null;
  return `Compacted ${agoShort(now - c.at)}${c.trigger === 'auto' ? ' · auto' : c.trigger === 'manual' ? ' · /compact' : ''}`;
}

/** Product names kept capitalized inside a humanized tool name. */
const PROPER = new Map(['jira', 'confluence', 'atlassian', 'github', 'gitlab', 'slack', 'google', 'notion', 'linear', 'figma', 'loom', 'jenkins', 'datadog', 'asana', 'canva', 'gmail', 'hubspot', 'intercom', 'miro', 'monday', 'box', 'drive', 'bigquery', 'kubernetes', 'docker', 'claude', 'chrome', 'pagerduty', 'sentry'].map(w => [w, w === 'github' ? 'GitHub' : w === 'gitlab' ? 'GitLab' : w === 'bigquery' ? 'BigQuery' : w === 'hubspot' ? 'HubSpot' : w === 'pagerduty' ? 'PagerDuty' : w[0].toUpperCase() + w.slice(1)]));
const ACRONYM = new Set(['jql', 'cql', 'url', 'urls', 'id', 'ids', 'api', 'mcp', 'pr', 'sql', 'html', 'json', 'csv', 'pdf', 'ai', 'ui', 'gke', 'lb', 'cdn', 'scm', 'ci']);
/** An MCP tool id in words: addOrEditJiraIssueComment → "Add or edit Jira issue comment", search_logs → "Search logs". */
export function humanizeTool(name: string): string {
  const words = name.replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim().split(/\s+/).filter(Boolean);
  return words.map((w, i) => {
    const l = w.toLowerCase();
    if (PROPER.has(l)) return PROPER.get(l)!;
    if (ACRONYM.has(l)) return l === 'ids' || l === 'urls' ? l.slice(0, -1).toUpperCase() + 's' : l.toUpperCase();
    if (w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w; // already an acronym
    return i === 0 ? l[0].toUpperCase() + l.slice(1) : l;
  }).join(' ');
}

/** A tool's name in words: an MCP id names its server and action ("Chrome-devtools · Take screenshot"), the rest stay as Claude Code names them. */
export function toolName(tool: string): string {
  if (tool === 'SubagentHandback') return 'Sub-agent hand-back';
  if (tool.startsWith('mcp__')) { const [, srv = '', t = ''] = tool.split('__'); return `${prettyMcp(srv)} · ${humanizeTool(t)}`; }
  return tool;
}

/** What an agent did, in words: an MCP call names its server and the tool in plain words; a hand-back reads "handed back" (not its report). */
export function actionLabel(a: { tool: string; target?: string }): string {
  if (a.tool === 'SubagentHandback') return 'handed back';
  if (a.tool.startsWith('mcp__')) return toolName(a.tool);
  return a.target ? `${a.tool} ${a.target}` : a.tool;
}

/** How long something took, short but never dropping the minutes of an hour: "45s", "12m", "1h 59m", "2d 2h". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)}d`;
}

/** User-role text Claude Code wrote itself: the server's own rule (@av/shared), also for events stored before it existed */
export { isSyntheticPrompt } from '@av/shared';

/** Claude Code's StopFailure error kinds in words. */
export function failureText(error: string): string {
  const k: Record<string, string> = { rate_limit: 'Rate limit', billing_error: 'Billing error', server_error: 'API server error', overloaded: 'API overloaded', max_output_tokens: 'Answer too long (output limit)', authentication_error: 'Signed out', invalid_request: 'Request refused', unknown: 'The turn failed' };
  return k[error] ?? error.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
}
/** the context as /context prints it: "86.2k/400k tokens (22%) · Free space 70% · 33k autocompact buffer" */
export function contextLine(s: Pick<LiveSession, 'contextTokens' | 'contextWindow' | 'contextLeftPct'>): string | null {
  if (s.contextTokens === undefined || !s.contextWindow || s.contextLeftPct === undefined) return null;
  const k = (n: number) => ktok(n).replace(/\.0(?=[kMB])/, '');
  return `${k(s.contextTokens)}/${k(s.contextWindow)} tokens (${Math.round((s.contextTokens / s.contextWindow) * 100)}%) · Free space ${s.contextLeftPct}% · 33k autocompact buffer — as /context shows it`;
}
