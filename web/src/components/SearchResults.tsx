import { useEffect, useRef, useState } from 'react';
import { useEscape } from '../escStack';
import { agoShort, fmtWhen, toolName } from '../format';
import '../styles/search.css';

/** One hit of GET /api/search (server/src/search/searchIndex.ts). */
export interface SearchHit {
  /** the conversation to open (a dashboard chat copy is folded into its original) */
  sessionId: string;
  eventSessionId: string;
  sessionName: string;
  agentId: string;
  agentName?: string;
  kind: 'prompt' | 'narration' | 'agent_result' | 'tool_call' | 'agent_spawn' | 'tool_result' | 'permission_wait' | 'agent_task';
  tool?: string;
  ts: number;
  eventId?: string;
  /** escaped HTML from the server, matches in <mark> */
  snippet: string;
  score: number;
}
export interface SearchPage { hits: SearchHit[]; more: boolean; next?: { before: number; beforeId: string }; terms: string[]; indexing: boolean; tookMs: number }
export interface SearchParams { q: string; limit?: number; order?: 'rank' | 'recent'; before?: number; beforeId?: string }
export type SearchFn = (p: SearchParams, signal: AbortSignal) => Promise<SearchPage>;

export const fetchSearch: SearchFn = async (p, signal) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') qs.set(k, String(v));
  const r = await fetch(`/api/search?${qs}`, { signal });
  if (!r.ok) { const b = await r.json().catch(() => ({})) as { error?: string }; throw new Error(b.error ?? `HTTP ${r.status}`); }
  return r.json() as Promise<SearchPage>;
};

/** The server escapes snippets and adds only <mark>; anything else that looks like a tag is escaped again here, just in case. */
export const safeSnippet = (html: string) => html.replace(/<(?!\/?mark>)/g, '&lt;');

export function Snippet({ html, className }: { html: string; className?: string }) {
  return <span className={className} dir="auto" dangerouslySetInnerHTML={{ __html: safeSnippet(html) }} />;
}

const KIND_LABEL: Record<SearchHit['kind'], string> = {
  prompt: 'Prompt', narration: 'Answer', agent_result: 'Answer', tool_call: 'Tool', agent_spawn: 'Sub-agent', tool_result: 'Error',
  permission_wait: 'Approval', agent_task: 'Sub-agent task',
};
/** "Prompt", "Bash", "Answer · Explore audit"… */
export function hitLabel(h: SearchHit): string {
  const what = h.kind === 'tool_call' && h.tool ? toolName(h.tool) : KIND_LABEL[h.kind] ?? h.kind;
  return h.agentId !== 'main' && h.agentName ? `${what} · ${h.agentName}` : what;
}

export function groupBySession(hits: SearchHit[]): { sessionId: string; sessionName: string; hits: SearchHit[] }[] {
  const by = new Map<string, { sessionId: string; sessionName: string; hits: SearchHit[] }>();
  for (const h of hits) {
    let g = by.get(h.sessionId);
    if (!g) by.set(h.sessionId, g = { sessionId: h.sessionId, sessionName: h.sessionName, hits: [] });
    g.hits.push(h);
  }
  return [...by.values()];
}

const PAGE = 30;
const DEBOUNCE = 200;

/** Every hit for a query across the kept conversations, grouped by session (newest first), with "Load more". */
export function SearchResults({ query, onClose, onOpen, search = fetchSearch }: { query: string; onClose: () => void; onOpen: (h: SearchHit) => void; search?: SearchFn }) {
  const [q, setQ] = useState(query);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [next, setNext] = useState<SearchPage['next']>();
  const [state, setState] = useState<'loading' | 'idle' | 'more' | 'error'>('loading');
  const [error, setError] = useState('');
  const [indexing, setIndexing] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef(search); searchRef.current = search;
  useEscape(onClose);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => { ctl.current?.abort(); if (back?.isConnected) back.focus?.(); };
  }, []);

  const run = (text: string, cursor?: { before: number; beforeId: string }) => {
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setState(cursor ? 'more' : 'loading');
    searchRef.current({ q: text, limit: PAGE, order: 'recent', ...(cursor ?? {}) }, ac.signal).then(p => {
      if (ac.signal.aborted) return;
      setHits(cur => (cursor ? [...cur, ...p.hits] : p.hits));
      setNext(p.more ? p.next : undefined); setIndexing(p.indexing); setState('idle');
    }, (e: unknown) => {
      if (ac.signal.aborted) return;
      setError(e instanceof Error ? e.message.replace(/^\d+ /, '') : 'Search failed'); setState('error');
      if (!cursor) setHits([]);
    });
  };
  // the first search at once; refinements debounced
  const first = useRef(true);
  useEffect(() => {
    const text = q.trim();
    if (text.length < 1) { ctl.current?.abort(); setHits([]); setNext(undefined); setState('idle'); return; }
    if (first.current) { first.current = false; run(text); return; }
    const t = setTimeout(() => run(text), DEBOUNCE);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const now = Date.now();
  const groups = groupBySession(hits);
  return (
    <div className="cmdk-bg sr-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sr" role="dialog" aria-modal="true" aria-label="Search conversations">
        <div className="cmdk-in">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10.5 10.5 14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          <input ref={inputRef} type="search" role="searchbox" aria-label="Search conversations" placeholder='Search prompts, answers, commands… ("phrase", prefix*)'
            value={q} spellCheck={false} autoComplete="off" maxLength={200} onChange={e => setQ(e.target.value)} />
          <button type="button" className="sr-x" aria-label="Close" title="Close (Esc)" onClick={onClose}>✕</button>
        </div>
        <div className="sr-list" aria-busy={state === 'loading'}>
          {groups.map(g => (
            <section key={g.sessionId} className="sr-group" aria-label={g.sessionName || g.sessionId.slice(0, 8)}>
              <h2 className="sr-gh"><bdi>{g.sessionName || g.sessionId.slice(0, 8)}</bdi><span className="sr-gn mono">{g.hits.length}{next ? '+' : ''}</span></h2>
              {g.hits.map(h => (
                <button type="button" key={`${h.eventSessionId}:${h.eventId ?? h.agentId}:${h.ts}`} className="sr-hit" onClick={() => onOpen(h)}
                  title={`${hitLabel(h)} · ${fmtWhen(h.ts, now, true)}`}>
                  <span className="sr-k">{hitLabel(h)}</span>
                  <Snippet className="sr-s" html={h.snippet} />
                  <span className="sr-t mono">{agoShort(now - h.ts)}</span>
                </button>
              ))}
            </section>
          ))}
          {state === 'idle' && !hits.length && q.trim() && <div className="cmdk-empty">No conversation mentions “{q.trim()}” in the history you keep.</div>}
          {state === 'loading' && !hits.length && <div className="cmdk-empty">Searching…</div>}
          {state === 'error' && <div className="cmdk-empty sr-err" role="alert">{error}</div>}
          {next && <div className="sr-more"><button type="button" className="btn" disabled={state === 'more'} onClick={() => run(q.trim(), next)}>{state === 'more' ? 'Loading…' : 'Load more'}</button></div>}
        </div>
        <div className="cmdk-f" aria-live="polite">
          {indexing ? 'Still indexing older conversations — some may be missing for a moment' : <><span>Newest first</span><span>“exact phrase”</span><span>prefix*</span><span><kbd className="kbd">Esc</kbd> close</span></>}
        </div>
      </div>
    </div>
  );
}
