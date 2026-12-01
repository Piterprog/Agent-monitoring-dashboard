import { useRef, useState } from 'react';
import type { LiveSession, Settings } from '@av/shared';
import { BUCKETS, CC_HINT, bucketOf, sessionState, STATE_ORDER } from '../sessionStatus';
import { shortPath } from '../format';
import { useEscape } from '../escStack';

/** Search: every word must appear (any order, any case) in the name, the folder (also as shown, ~/…), the branch or the id. */
export function matchesQuery(x: LiveSession, q: string): boolean {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${x.name} ${x.cwd} ${shortPath(x.cwd)} ${x.branch ?? ''} ${x.id}`.toLowerCase();
  return words.every(w => hay.includes(w));
}

/** Same three groups as the Agents tab: needs input / working / completed, plus all. Sorted by urgency;
 *  within a state, active sessions keep their start order (stable while they work), finished ones show the latest first. */
export function filterSessions(s: LiveSession[], f: Settings['sessionFilter'], now = Date.now(), q = '') {
  const out = s.filter(x => matchesQuery(x, q) && (f === 'all' || bucketOf(x, now) === f));
  const QUIET = new Set(['turn', 'inactive', 'closed']);
  return out.map(x => ({ x, st: sessionState(x, now) }))
    .sort((a, b) => STATE_ORDER[a.st.key] - STATE_ORDER[b.st.key] || (QUIET.has(a.st.key) ? b.st.since - a.st.since : 0) || b.x.startedAt - a.x.startedAt)
    .map(e => e.x);
}

const TIPS: Record<Settings['sessionFilter'], string> = {
  ...CC_HINT,
  all: 'Everything, grouped',
};

/** `query`: the search in force — the counts then count what the search shows, so a tab's number equals its tiles. */
export function SessionFilter({ sessions, value, onChange, query = '' }: { sessions: LiveSession[]; value: Settings['sessionFilter']; onChange: (v: Settings['sessionFilter']) => void; query?: string }) {
  const now = Date.now();
  const shown = query.trim() ? sessions.filter(s => matchesQuery(s, query)) : sessions;
  const count = (k: Settings['sessionFilter']) => (k === 'all' ? shown.length : shown.filter(s => bucketOf(s, now) === k).length);
  const opts: { key: Settings['sessionFilter']; label: string; icon?: string }[] = [...BUCKETS, { key: 'all', label: 'All' }];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = radioKeys(opts.map(o => o.key), onChange, refs);
  return (
    <div className="seg sfilt" role="radiogroup" aria-label="Session filter">
      {opts.map((o, i) => (
        <button key={o.key} ref={el => { refs.current[i] = el; }} role="radio" aria-checked={value === o.key} tabIndex={value === o.key ? 0 : -1} className={`${value === o.key ? 'on' : ''} f-${o.key}`} onClick={() => onChange(o.key)} onKeyDown={e => onKey(e, i)} title={TIPS[o.key]}>
          {o.icon && <span className="fi">{o.icon}</span>}{o.label} <span className="mono fc">{count(o.key)}</span>
        </button>))}
    </div>
  );
}

/** A radio group's keys: one tab stop (the picked option), arrow keys / Home / End move and pick. */
function radioKeys<K>(keys: K[], onChange: (k: K) => void, refs: React.MutableRefObject<(HTMLButtonElement | null)[]>) {
  return (e: React.KeyboardEvent, i: number) => {
    const n = keys.length;
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(keys[to]);
    refs.current[to]?.focus();
  };
}

/** Find a session by name, folder, branch or id. "/" focuses it, Esc clears it. */
export function SessionSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  // while the box has focus it is the top Esc layer: Esc clears it (and leaves it) instead of closing the side panel behind it
  useEscape(() => { onChange(''); input.current?.blur(); }, focused);
  return (
    <label className="ssearch">
      <span aria-hidden="true">⌕</span>
      <input ref={input} id="session-search" type="search" aria-label="Search sessions" placeholder="Search sessions…  /" value={value}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onChange={e => onChange(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { onChange(''); (e.target as HTMLInputElement).blur(); } }} />
      {value && <button type="button" aria-label="Clear search" onClick={() => onChange('')}>✕</button>}
    </label>
  );
}

/** The filter tab to switch to so this session's card is on screen, or null when the current one already shows it. */
export function revealFilter(s: LiveSession, current: Settings['sessionFilter'], now = Date.now()): Settings['sessionFilter'] | null {
  return current === 'all' || bucketOf(s, now) === current ? null : bucketOf(s, now);
}

const EMPTY: Record<Settings['sessionFilter'], string> = {
  you: 'Nothing needs you right now 🎉',
  work: 'Nothing is working right now',
  quiet: 'No finished or idle sessions',
  all: 'No sessions yet',
};

/** A filter tab with no sessions while other tabs have some: say so, and offer those tabs. */
export function EmptyFilter({ filter, counts, onPick }: { filter: Settings['sessionFilter']; counts: Record<Settings['sessionFilter'], number>; onPick: (f: Settings['sessionFilter']) => void }) {
  const LABEL: Record<Settings['sessionFilter'], string> = { you: 'Needs input', work: 'Working', quiet: 'Completed', all: 'All' };
  const others = (['you', 'work', 'quiet', 'all'] as const).filter(f => f !== filter && counts[f] > 0);
  return (
    <div className="view-empty"><div>
      <h3>{EMPTY[filter]}</h3>
      {others.length ? <div className="emptypick">{others.map(f => <button key={f} className="btn" onClick={() => onPick(f)}>{`${LABEL[f]} (${counts[f]})`}</button>)}</div>
        : <>Start <code>claude</code> in any terminal — it will appear within a second.</>}
    </div></div>
  );
}
