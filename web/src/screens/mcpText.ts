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
export function humanTool(name: string): string {
  const words = name.replace(/_mcp$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[_\s-]+/).filter(Boolean).map(w => w.toLowerCase());
  const s = words.join(' ');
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
