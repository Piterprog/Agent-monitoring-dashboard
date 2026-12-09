import { EDIT_TOOLS, type FileChangeKind } from '@av/shared';
import { redact, truncate } from './redact.js';

/** the most diff text stored per change (the +/− counts are always of the whole change) */
export const DIFF_CAP = 20_000;
/** the most lines looked at per change: the rest is past the cap anyway */
const MAX_LINES = 4_000;

export const FILE_TOOLS = EDIT_TOOLS; // one list with the web (@av/shared)

/** a file-changing tool call, as the model asked for it (the diff comes from its input) */
export interface FileCall {
  sessionId: string; agentId: string; ts: number; callId: string;
  path: string; tool: string; kind: FileChangeKind;
  diff: string; added: number; removed: number; truncated?: boolean;
}
export interface PatchText { diff: string; added: number; removed: number; truncated?: boolean }
/** what the tool result says about a call: its outcome and, when Claude Code gave one, the real patch */
export interface FileResult {
  sessionId: string; callId: string;
  status: 'ok' | 'failed' | 'denied';
  reason?: string;
  kind?: FileChangeKind;
  patch?: PatchText;
}

type J = Record<string, any>;
/** one diff line: its prefix ('+', '-', ' ', or '@' for a hunk header / label) and its text */
type DLine = [string, string];

const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

/** split a text into lines the way an editor counts them (a trailing newline does not add a line) */
export function linesOf(s: string): string[] {
  if (!s) return [];
  const a = s.split(/\r?\n/);
  if (a[a.length - 1] === '') a.pop();
  return a;
}

/**
 * The stored diff: every line body redacted on its own (so a "-" or "+" prefix is never read as part of a secret,
 * and no line is lost), private key blocks masked, then cut at DIFF_CAP on a line boundary.
 */
export function buildDiff(lines: DLine[]): PatchText {
  let added = 0, removed = 0;
  for (const [p] of lines) { if (p === '+') added++; else if (p === '-') removed++; }
  const out: string[] = [];
  let size = 0, truncated = false, inKey = false;
  for (let i = 0; i < lines.length; i++) {
    if (i >= MAX_LINES) { truncated = true; break; }
    const [p, body] = lines[i]!;
    let text: string;
    if (p === '@') text = `@@ ${body} @@`;
    else {
      let b = body;
      if (PEM_BEGIN.test(b)) inKey = true;
      else if (inKey && PEM_END.test(b)) inKey = false;
      else if (inKey) b = '[REDACTED]';
      // a very long line (minified code) is shortened before the regexes run on it
      text = p + redact(truncate(b, 2000));
    }
    const add = (out.length ? 1 : 0) + text.length;
    if (size + add > DIFF_CAP) { truncated = true; break; }
    out.push(text); size += add;
  }
  return { diff: out.join('\n'), added, removed, ...(truncated ? { truncated: true } : {}) };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const minus = (s: string): DLine[] => linesOf(s).map(l => ['-', l]);
const plus = (s: string): DLine[] => linesOf(s).map(l => ['+', l]);

/** The change a file tool call asks for, from its input; undefined for other tools or an input without a path. */
export function fileCallOf(name: string, input: unknown, base: { sessionId: string; agentId: string; ts: number; callId: string }): FileCall | undefined {
  if (!FILE_TOOLS.has(name) || !input || typeof input !== 'object') return undefined;
  const i = input as J;
  const path = str(i.file_path) || str(i.notebook_path);
  if (!path) return undefined;
  let kind: FileChangeKind;
  let lines: DLine[];
  switch (name) {
    case 'Edit':
      kind = 'edit';
      lines = [...(i.replace_all === true ? [['@', 'replace all'] as DLine] : []), ...minus(str(i.old_string)), ...plus(str(i.new_string))];
      break;
    case 'MultiEdit': {
      kind = 'multiedit';
      const edits: J[] = Array.isArray(i.edits) ? i.edits.filter((e: unknown) => e && typeof e === 'object') : [];
      lines = edits.flatMap((e, n) => [['@', `edit ${n + 1} of ${edits.length}${e.replace_all === true ? ' · replace all' : ''}`] as DLine, ...minus(str(e.old_string)), ...plus(str(e.new_string))]);
      break;
    }
    case 'Write':
      kind = 'write';
      lines = plus(str(i.content));
      break;
    default: { // NotebookEdit
      kind = 'notebook';
      const mode = str(i.edit_mode) || 'replace';
      const label = [i.cell_id ? `cell ${str(i.cell_id)}` : i.cell_number !== undefined ? `cell ${Number(i.cell_number)}` : 'cell', mode].join(' · ');
      lines = [['@', label], ...(mode === 'delete' ? [] : plus(str(i.new_source)))];
    }
  }
  return { ...base, path, tool: name, kind, ...buildDiff(lines) };
}

/** Claude Code's structuredPatch (hunks with oldStart/newStart and ' '/'+'/'-' lines) as a numbered diff. */
function patchOf(sp: unknown): PatchText | undefined {
  if (!Array.isArray(sp) || !sp.length) return undefined;
  const lines: DLine[] = [];
  for (const h of sp) {
    if (!h || typeof h !== 'object' || !Array.isArray(h.lines)) continue;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    lines.push(['@', `-${n(h.oldStart)},${n(h.oldLines)} +${n(h.newStart)},${n(h.newLines)}`]);
    for (const l of h.lines) if (typeof l === 'string' && l) lines.push([l[0] === '+' || l[0] === '-' ? l[0] : ' ', l.slice(1)]);
  }
  return lines.length ? buildDiff(lines) : undefined;
}

const DENIED = /doesn't want to proceed|was rejected|permission (was )?denied|user (denied|rejected)/i;

/**
 * The outcome of any tool result (it is matched to a file change by its call id when stored; results of other tools match
 * nothing). `text` is the tool_result content as text.
 */
export function fileResultOf(block: J, toolUseResult: unknown, text: string, sessionId: string): FileResult {
  const callId = block.tool_use_id as string;
  if (block.is_error) {
    const status = DENIED.test(text) ? 'denied' : 'failed';
    const reason = text.replace(/<\/?tool_use_error>/g, '').trim().replace(/\s+/g, ' ');
    return { sessionId, callId, status, ...(reason ? { reason: truncate(redact(reason), 300) } : {}) };
  }
  const r: J = toolUseResult && typeof toolUseResult === 'object' ? (toolUseResult as J) : {};
  const out: FileResult = { sessionId, callId, status: 'ok' };
  if (r.type === 'create' || /^File created successfully/.test(text)) out.kind = 'create';
  else if (r.type === 'update') out.kind = 'overwrite';
  const patch = patchOf(r.structuredPatch);
  if (patch) out.patch = patch;
  return out;
}
