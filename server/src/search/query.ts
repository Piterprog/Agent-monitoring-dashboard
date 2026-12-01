/** Longest query accepted (characters); anything longer is refused rather than cut. */
export const MAX_QUERY_LEN = 200;
/** At most this many words / phrases per query. */
export const MAX_TERMS = 12;

export interface ParsedQuery {
  /** the FTS5 MATCH expression: every term quoted (so AND, OR, NEAR, `-`, `:` are plain text), terms ANDed */
  match: string;
  /** the terms as typed (without quotes / the trailing `*`), for the UI */
  terms: string[];
}

/** a term must contain at least one letter or digit, or FTS5 has nothing to look up */
const WORDY = /[\p{L}\p{N}]/u;

/**
 * Turns what the user typed into a safe FTS5 query:
 *  - `"exact phrase"` stays a phrase,
 *  - `word*` is a prefix search,
 *  - everything else is a word; all terms must match (AND).
 * Nothing from the input reaches FTS5 as syntax: each term is a quoted string with its quotes doubled.
 */
export function parseSearchQuery(input: string): ParsedQuery | { error: string } {
  const q = input.trim();
  if (!q) return { error: 'empty query' };
  if (q.length > MAX_QUERY_LEN) return { error: `query too long (max ${MAX_QUERY_LEN} characters)` };
  const parts: { text: string; prefix: boolean }[] = [];
  const re = /"([^"]*)"?(\*)?|(\S+)/g;
  for (let m = re.exec(q); m; m = re.exec(q)) {
    if (m[3] !== undefined) {
      // a bare word: a trailing * (one or more) makes it a prefix; stray quotes inside are just characters
      const w = m[3];
      const prefix = /\*+$/.test(w);
      const text = w.replace(/\*+$/, '');
      parts.push({ text, prefix });
    } else parts.push({ text: (m[1] ?? '').trim(), prefix: !!m[2] });
  }
  const terms = parts.filter(p => WORDY.test(p.text));
  if (!terms.length) return { error: 'nothing to search for' };
  if (terms.length > MAX_TERMS) return { error: `too many words (max ${MAX_TERMS})` };
  return {
    match: terms.map(t => `"${t.text.replace(/"/g, '""')}"${t.prefix ? '*' : ''}`).join(' '),
    terms: terms.map(t => t.text),
  };
}
