import type { AvEvent } from '@av/shared';
import { api } from './api';

/** Claude Code commands that act on the terminal itself (a new conversation, a file, a copy), done by the dashboard the same
 *  way: Claude Code does not run them in a headless chat. /clear (/new, /reset) → New session in this folder; /export →
 *  the conversation as a text file; /fork (/branch) → Fork: a new session from the conversation so far; /remote-control (/rc)
 *  → Remote Control (in a background session its Enable / Never mind menu would wait in a terminal nobody sees). */
export type LocalCmd = { kind: 'clear' } | { kind: 'export'; file?: string } | { kind: 'fork' } | { kind: 'remote' };

export function localCommand(msg: string): LocalCmd | null {
  const m = /^\/(clear|new|reset|export|fork|branch|remote-control|rc)(?:\s+(.*))?$/s.exec(msg.trim());
  if (!m) return null;
  if (m[1] === 'export') { const f = m[2]?.trim(); return { kind: 'export', ...(f ? { file: f } : {}) }; }
  if (m[1] === 'remote-control' || m[1] === 'rc') return { kind: 'remote' };
  return { kind: m[1] === 'fork' || m[1] === 'branch' ? 'fork' : 'clear' };
}

const text = (e: AvEvent) => (e.kind === 'prompt' ? e.snippet || e.target : e.kind === 'command' ? e.target : e.snippet) ?? '';

/** the conversation as Claude Code's /export writes it: plain text, your messages after "> ", Claude's after "⏺ " */
export function conversationText(events: AvEvent[], s: { name: string; cwd: string; id: string }): string {
  const rows = events.filter(e => e.agentId === 'main' && (e.kind === 'prompt' || e.kind === 'narration' || e.kind === 'command' || e.kind === 'command_output') && text(e).trim())
    .sort((a, b) => a.ts - b.ts || +(a.kind !== 'prompt' && a.kind !== 'command') - +(b.kind !== 'prompt' && b.kind !== 'command')); // a /command before its output
  const out = [`${s.name}`, `${s.cwd} · session ${s.id}`, `Exported from Agent Monitor ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC — secrets are masked; a very long message is cut at 8000 characters.`, ''];
  for (const e of rows) {
    const t = text(e).trim();
    if (e.kind === 'prompt') out.push(...`> ${t}`.split('\n').map((l, i) => (i ? `  ${l}` : l)), '');
    else if (e.kind === 'command') out.push(`> /${t.replace(/^\//, '')}`, '');
    else out.push(...`⏺ ${t}`.split('\n').map((l, i) => (i ? `  ${l}` : l)), '');
  }
  return out.join('\n');
}

/** a file name for it: what you typed after /export, else the session's name */
export function exportName(s: { name: string }, file?: string): string {
  const base = (file || s.name || 'conversation').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '').slice(0, 80).trim() || 'conversation';
  return /\.(txt|md)$/i.test(base) ? base : `${base}.txt`;
}

/** the whole main conversation (its dashboard chat branches too), oldest pages last: at most 20 × 500 events */
export async function loadConversation(sessionId: string): Promise<AvEvent[]> {
  const all: AvEvent[] = [];
  let before: number | undefined, beforeId: string | undefined;
  for (let i = 0; i < 20; i++) {
    const page = await api.events({ sessionId, agentId: 'main', limit: 500, ...(before !== undefined ? { before, beforeId } : {}) });
    all.push(...page);
    if (page.length < 500) break;
    const last = page[page.length - 1]!; before = last.ts; beforeId = last.id;
  }
  return all;
}

/** hand the text to the browser as a download (nothing leaves this computer) */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
