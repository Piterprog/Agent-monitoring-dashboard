/** Markers FTS5 `snippet()` puts around each match (Unicode private-use characters: never meaningful in a transcript). */
export const MARK_OPEN = '';
export const MARK_CLOSE = '';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ESC[c]!);

/**
 * A snippet as safe HTML: the text is escaped first, then each marked match becomes <mark>…</mark>.
 * Only balanced marker pairs turn into tags; stray markers are dropped, so the result never holds an open <mark>.
 * Whitespace runs (newlines of a long answer) collapse to one space.
 */
export function snippetHtml(raw: string): string {
  const flat = raw.replace(/\s+/g, ' ').trim();
  return escapeHtml(flat)
    .replace(new RegExp(`${MARK_OPEN}([^${MARK_OPEN}${MARK_CLOSE}]*)${MARK_CLOSE}`, 'g'), '<mark>$1</mark>')
    .replace(new RegExp(`[${MARK_OPEN}${MARK_CLOSE}]`, 'g'), '');
}
