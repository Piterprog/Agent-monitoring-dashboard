/** First sentence of an MCP server's instructions (markdown stripped), cut on a word boundary if very long. */
export function summaryOf(text: string, max = 220): string {
  const plain = text.replace(/\*\*|__|`|#+\s*/g, '').replace(/^(IMPORTANT|NOTE)\s*:\s*/i, '').replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(plain);
  const first = m ? m[1] : plain;
  if (first.length <= max) return first;
  const cut = first.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).replace(/[\s,;:]+$/, '') + '…';
}

/** certify_query → "Certify query", searchJiraIssuesUsingJql → "Search jira issues using jql". */
/** short words that are names of things: spelled in capitals */
const ACRONYMS = new Set(['lb', 'cdn', 'url', 'urls', 'id', 'ids', 'pr', 'prs', 'mr', 'api', 'sql', 'jql', 'cql', 'ui', 'ux', 'ci', 'cd', 'dns', 'http', 'https', 'ssh', 'vm', 'gke', 'gcp', 'aws', 'k8s', 'csv', 'json', 'pdf', 'html', 'css', 'mcp', 'ai', 'llm', 'scm']);

export function humanTool(name: string): string {
  const words = name.replace(/_mcp$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[_\s-]+/).filter(Boolean).map(w => w.toLowerCase());
  const s = words.map(w => ACRONYMS.has(w) ? w.toUpperCase() : w).join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A short note for a server status that needs explaining in the detail panel, or null. source: the row's source ('plugin', 'claude.ai connector', …). */
export function statusNote(status: string, source = 'claude.ai connector'): string | null {
  if (status === 'available') return source === 'plugin'
    ? "Not connected. A plugin adds this server, but it was never signed in. Sign in with /mcp in Claude Code, or turn the plugin off if you don't use it."
    : "Not connected. Connect it in claude.ai → Settings → Connectors, or remove it if you don't use it.";
  return null;
}

/** What each MCP status means, in plain words (pill tooltips and the legend under the table). */
export const STATUS_MEANING: Record<string, string> = {
  connected: 'The server started and offered its tools in your latest session that mentions it.',
  failed: 'The server failed to start in the latest session that tried it.',
  'needs auth': 'It worked before (or was called), but now asks you to sign in again.',
  available: 'A claude.ai connector or plugin server that has never been connected — not a problem unless you want it.',
  configured: 'Not loaded: it is set up (or failed long ago), but recent sessions did not load it.',
  pending: 'Not loaded: a session started it, but it never finished starting.',
  disconnected: 'Not loaded: it was removed from a session while it ran.',
};

/**
 * An MCP start-up error, readable: a server that answered with an HTML page leaves its markup in the message
 * ("!doctype html meta charset= … title 403 /title 403 Forbidden"); keep the text before it and the page's title.
 */
export function cleanMcpError(s: string): string {
  const i = s.search(/!doctype html|<html|<!DOCTYPE/i);
  if (i < 0) return s;
  const title = /\/title\s*(.{1,60})$/i.exec(s)?.[1]?.trim() || /title\s+(.{1,60}?)\s+\/title/i.exec(s)?.[1]?.trim();
  return `${s.slice(0, i).trimEnd()} an HTML error page${title ? ` (${title})` : ''}`;
}
