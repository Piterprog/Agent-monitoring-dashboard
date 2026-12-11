import { ForkBadge, branchLine, branchesTitle } from '../components/ModelBadge';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArchivedList } from '../components/ArchivedList';
import { useEscape } from '../escStack';
import type { LiveSession, SessionSummary } from '@av/shared';
import { sessionState, type SessionState } from '../sessionStatus';
import { useTick } from '../useTick';
import type { Api } from '../api';
import { fmtDay, fmtWhen, ktok, tokTitle, usd } from '../format';
import { download, csvCell } from '../download';
import { useCostVisible, usePerToken } from '../plan';
import { useSessionNames } from '../sessionName';
import { DaySummary } from '../components/DaySummary';
import '../styles/history.css';

const DAY = 86_400_000;
/** the most sessions one request lists; a period with more shows the most recently active ones and says so */
const LIMIT = 1000;
const folderOf = (s: SessionSummary) => s.cwd.replace(/\/+$/, '') || s.cwd;
const project = (s: SessionSummary) => folderOf(s).split('/').pop() || s.cwd || '—';
/** search ignores case and Unicode form: some file systems store names decomposed (NFD), what is typed is composed (NFC) */
const norm = (x: string) => x.normalize('NFC').toLowerCase();
/** a CSV text cell: a leading = + - @ would run as a formula in Excel / Sheets, so it is quoted away; CR counts as a line break */
const csvText = (v: string | undefined) => { const t = /^[=+\-@\t\r]/.test(v ?? '') ? `'${v}` : v ?? ''; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const span = (s: SessionSummary) => s.lastEventAt - s.startedAt;
const dur = (s: SessionSummary) => { const m = Math.round(span(s) / 60_000); return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`; };
/** cost inside the chosen period when the server sent it, else the whole session */
const periodCost = (s: SessionSummary) => s.periodCostUsd ?? s.costUsd;
/** when it was last active, short: "just now", "12m ago", "5h ago", then the date */
const lastActive = (ts: number, now: number) => {
  const m = Math.floor((now - ts) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  if (m < 24 * 60) return `${Math.floor(m / 60)}h ago`;
  return fmtDay(ts, now);
};
/** Start of the period: whole calendar days in the viewer's time zone, the same days Usage counts (1 day = today). */
export function periodStart(days: number, now = Date.now(), tzOffsetMin = new Date(now).getTimezoneOffset()): number {
  const local = now - tzOffsetMin * 60_000;
  return local - (local % DAY) + tzOffsetMin * 60_000 - (days - 1) * DAY;
}

type SortKey = 'last' | 'started' | 'dur' | 'agents' | 'tokens' | 'cost' | 'name' | 'project';
const SORTS: Record<SortKey, (s: SessionSummary) => number | string> = {
  last: s => s.lastEventAt, started: s => s.startedAt, dur: span, agents: s => s.agents, tokens: s => s.tokens, cost: periodCost,
  name: s => s.name, project: s => `${project(s)}\u0000${folderOf(s)}`,
};
/** text columns start A→Z, numbers and times start with the largest */
const TEXT_SORT = new Set<SortKey>(['name', 'project']);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const cmp = (a: number | string, b: number | string) => typeof a === 'string' ? collator.compare(a, b as string) : a - (b as number);

/** One table row. Memoized: a live snapshot (several a second while agents work) re-renders only the rows whose status changed. */
const Row = memo(function Row({ s, stKey, stLabel, picked, last, forkName, contName, contTitle, onOpen, onToggle, showCost = true, showSource = true }: {
  /** the $ column (hidden on a plan unless Settings → Show API-equivalent cost) */ showCost?: boolean;
  /** the Source column (only when the list mixes sources) */ showSource?: boolean;
  s: SessionSummary; stKey?: SessionState['key']; stLabel?: string; picked: boolean; last: string; forkName?: string; contName?: string; contTitle?: string;
  onOpen: (id: string) => void; onToggle: (id: string) => void;
}) {
  const [showBranches, setShowBranches] = useState(false);
  const br = s.branches ?? [];
  return (
    <tr className={`r ${picked ? 'picked' : ''}`} tabIndex={0} onClick={() => onOpen(s.id)} onKeyDown={e => { if (e.key === 'Enter' || (e.key === ' ' && e.target === e.currentTarget)) { e.preventDefault(); onOpen(s.id); } }}>
      <td className="ck" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${s.name}`} checked={picked} onChange={() => onToggle(s.id)} /></td>
      <td className="hstat">{stKey ? <span className={`spill ${stKey}`} title={stLabel}><i />{stLabel}</span> : <span className="spill closed"><i />Closed</span>}</td>
      <td className="tnum hstart" title={fmtWhen(s.startedAt, Date.now(), true)}>{fmtWhen(s.startedAt)}</td>
      <td className="tnum hlast" title={fmtWhen(s.lastEventAt, Date.now(), true)}>{last}</td>
      <td className="sname" title={s.name}><bdi>{s.name}</bdi>{br.length > 0 && <> <button type="button" className="forkbadge brchip hbrchip" aria-expanded={showBranches} title={branchesTitle(br, showCost)}
        onClick={e => { e.stopPropagation(); setShowBranches(v => !v); }} onKeyDown={e => e.stopPropagation()}>⑂ {br.length}</button></>}{forkName !== undefined && <> <ForkBadge of={forkName} /></>}{contName !== undefined && <> <span className="forkbadge" title={contTitle}>↪ continues {contName}</span></>}
        {showBranches && <div className="hbranches mono" title="">{br.map(b => <div key={b.id}>⑂ {branchLine(b, showCost)}</div>)}</div>}</td>
      <td className="hproj" title={folderOf(s)}><bdi>{project(s)}</bdi></td><td className="mono hbranch" title={s.branch || undefined}><bdi>{s.branch || '—'}</bdi></td>{showSource && <td className="hsrc"><span className="src">{s.source}</span></td>}
      <td className="tnum hdur">{dur(s)}</td><td className="num hagents">{s.agents}</td><td className="num" title={tokTitle(s)}>{ktok(s.tokens)}</td>{showCost && <td className="num" title={`${usd(periodCost(s))} in this period · ${usd(s.costUsd)} over the whole session`}>{usd(periodCost(s))}</td>}
    </tr>);
});

const VIEW_KEY = 'av.sessions.view';
type View = { range?: number; proj?: string; status?: string; q?: string; hideTiny?: boolean; sort?: { key: SortKey; dir: 1 | -1 }; scroll?: number };
function readView(): View { try { return JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? '{}') as View; } catch { return {}; } }
function saveView(v: View) { try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ ...readView(), ...v })); } catch { /* private mode */ } }

export function History({ api, retentionDays, onOpen: openReplay, live = [] }: { api: Pick<Api, 'sessions' | 'removeSession'> & Partial<Pick<Api, 'get' | 'archived' | 'restoreSession'>>; retentionDays: number; onOpen: (id: string) => void; live?: LiveSession[] }) {
  const perToken = usePerToken(); // $ is real spend with an API key, API-equivalent on a plan
  const showCost = useCostVisible(); // a plan hides the API-equivalent $ unless Settings say otherwise
  const costName = perToken ? 'Spend' : 'API-equivalent cost';
  const liveById = useMemo(() => new Map(live.map(l => [l.id, l])), [live]);
  const stateOf = (s: SessionSummary) => { const l = liveById.get(s.id); return l ? sessionState(l, Date.now()) : null; };
  const [rows, setRows] = useState<SessionSummary[] | null>(null);
  /** what Usage counts for the same days (all sessions, removed ones too) */
  const [usageTotal, setUsageTotal] = useState<number | null>(null);
  // only ranges inside the history kept are offered; a range past it (retention shortened) falls back to the largest one shown
  const ranges = [1, 7, 14, 30].filter(n => n <= retentionDays);
  // what you had set comes back after a replay (this tab only): range, filters, search, sort and where you were in the list
  const [kept] = useState(readView);
  const [picked0, setRange] = useState(kept.range ?? Math.min(30, retentionDays));
  const range = ranges.includes(picked0) ? picked0 : Math.max(1, ...ranges);
  const [proj, setProj] = useState(kept.proj ?? ''); const [status, setStatus] = useState(kept.status ?? ''); const [q, setQ] = useState(kept.q ?? ''); const [hideTiny, setHideTiny] = useState(kept.hideTiny ?? true);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>(kept.sort ?? { key: 'last', dir: -1 });
  useEffect(() => { saveView({ range: picked0, proj, status, q, hideTiny, sort }); }, [picked0, proj, status, q, hideTiny, sort]);
  // a replay remembers where you were in the list; back from it, the list scrolls there again (once its rows are in)
  const onOpen = useCallback((id: string) => { saveView({ scroll: document.getElementById('vH')?.scrollTop ?? 0 }); openReplay(id); }, [openReplay]);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (restored || !rows) return;
    setRestored(true);
    const y = kept.scroll;
    if (y) requestAnimationFrame(() => { const v = document.getElementById('vH'); if (v) v.scrollTop = y; });
  }, [rows, restored, kept.scroll]);
  const [loadErr, setLoadErr] = useState(false), [retry, setRetry] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  useEffect(() => {
    let on = true;
    const load = async () => {
      const tz = new Date().getTimezoneOffset();
      // Usage first, then the sessions: a session still running only adds cost in between, so the gap never overstates removed sessions
      // (only while $ is shown: the total is used for nothing else)
      const u = api.get && showCost ? await api.get<{ byDay: { costUsd: number }[] }>(`/api/usage?days=${range}&tz=${tz}`).catch(() => null) : null;
      const r = await api.sessions({ from: periodStart(range, Date.now(), tz), limit: LIMIT }).catch(() => null);
      if (!on) return;
      if (!r) { setLoadErr(true); return; } // the last good list stays; with none yet, the page says so
      setLoadErr(false); setRows(r); setUsageTotal(u ? u.byDay.reduce((a, d) => a + d.costUsd, 0) : null);
    };
    void load(); const t = setInterval(() => void load(), 10_000); return () => { on = false; clearInterval(t); };
  }, [api, range, showCost, retry]);
  useTick(15_000); // status pills and "last active" are coarse: a 1 s tick would re-render up to 1000 rows every second
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  // Esc cancels the archive confirm; leaving it puts the focus back on Archive
  const archiveBtn = useRef<HTMLButtonElement>(null), asked = useRef(false);
  useEscape(() => setConfirm(false), confirm);
  useEffect(() => { if (confirm) asked.current = true; else if (asked.current) { asked.current = false; archiveBtn.current?.focus(); } }, [confirm]);
  // the confirm button sits where Remove was: it only arms after a moment, so a double click cannot remove by accident
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!confirm) { setArmed(false); return; } const t = setTimeout(() => setArmed(true), 600); return () => clearTimeout(t); }, [confirm]);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const toggleSel = useCallback((id: string) => setSel(c => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; }), []);
  const [removeErr, setRemoveErr] = useState('');

  // open = Claude Code still has it (any status but Closed), the same as the status column
  const isOpen = (s: SessionSummary) => { const l = liveById.get(s.id); return !!l && l.status !== 'ended'; };
  const nq = norm(q.trim());
  const matches = (s: SessionSummary) => !gone.has(s.id) && (!proj || folderOf(s) === proj) && (!status || (status === 'open') === isOpen(s))
    && (!nq || norm(`${s.name} ${s.branch} ${s.cwd} ${s.id}`).includes(nq));
  const tiny = (s: SessionSummary) => !(span(s) >= 60_000 || s.agents > 0);
  const list = useMemo(() => {
    const f = (rows ?? []).filter(s => matches(s) && (!hideTiny || !tiny(s)));
    const k = SORTS[sort.key];
    return f.sort((a, b) => cmp(k(a), k(b)) * sort.dir || b.lastEventAt - a.lastEventAt);
  }, [rows, proj, status, q, hideTiny, live, gone, sort]);
  // every listed session from the same source (usually the CLI): the column would repeat one word on every row
  const showSource = new Set(list.map(s => s.source)).size > 1;
  // how many would show without the "hide sessions under 1 min" switch (so an empty result can explain itself)
  const tinyHidden = useMemo(() => !hideTiny ? 0 : (rows ?? []).filter(s => matches(s) && tiny(s)).length, [rows, hideTiny, proj, q, gone, status, live]);
  // one entry per folder; two folders with the same name say which parent they are in
  const projects = useMemo(() => {
    const folders = [...new Set((rows ?? []).map(folderOf))];
    const count = new Map<string, number>();
    for (const f of folders) { const b = f.split('/').pop() || f; count.set(b, (count.get(b) ?? 0) + 1); }
    return folders.map(f => { const parts = f.split('/'); const b = parts.pop() || f;
      return { value: f, label: (count.get(b) ?? 0) > 1 ? `${b} — ${parts.slice(-2).join('/') || '/'}` : b }; })
      .sort((a, b) => collator.compare(a.label, b.label));
  }, [rows]);
  // more sessions in the period than one request lists: the oldest ones are not here, so the gap to Usage is not "removed sessions"
  const truncated = (rows?.length ?? 0) >= LIMIT;
  const total = list.reduce((a, s) => a + periodCost(s), 0);
  // Usage still counts sessions removed from the dashboard; what History lists (before any filter) is the rest
  const listedAll = (rows ?? []).filter(s => !gone.has(s.id)).reduce((a, s) => a + periodCost(s), 0);
  const removedCost = usageTotal === null || truncated ? 0 : usageTotal - listedAll;
  const filtered = !!(proj || status || q);
  // everything listed for the period, before any filter (the "N of M" in the summary)
  const allCount = (rows ?? []).filter(s => !gone.has(s.id) && (!hideTiny || !tiny(s))).length;
  const clearFilters = () => { setProj(''); setStatus(''); setQ(''); };
  // only rows on screen can be selected: a filter never lets Remove reach sessions you cannot see
  const visible = new Set(list.map(s => s.id));
  const picked = [...sel].filter(id => visible.has(id));
  const remove = async () => {
    const ids = picked; setConfirm(false); setRemoveErr('');
    const res = await Promise.allSettled(ids.map(id => api.removeSession(id)));
    const ok = ids.filter((_, i) => res[i].status === 'fulfilled');
    const failed = ids.length - ok.length;
    setGone(g => new Set([...g, ...ok])); setSel(new Set(ids.filter(id => !ok.includes(id))));
    if (failed) setRemoveErr(`Could not archive ${failed} session${failed === 1 ? '' : 's'} — ${(res.find(r => r.status === 'rejected') as PromiseRejectedResult).reason?.message ?? 'error'}. Try again.`);
  };
  const period = range === 1 ? 'today' : `in the last ${range} days`;

  // a linked session outside the list is looked up by id: its name, or "a removed session" when the dashboard no longer has it
  const nameById = useMemo(() => new Map((rows ?? []).map(s => [s.id, s.name])), [rows]);
  const linked = useSessionNames((rows ?? []).flatMap(s => [s.forkOf, s.continuesFrom]), api.get, id => nameById.get(id));
  const nameOf = (id: string) => { const n = linked.get(id); return n === null ? 'a removed session' : n ?? id.slice(0, 8); };
  // UTF-8 with a byte-order mark, so Excel opens Hebrew / Cyrillic names as text and not as mojibake
  const exportCsv = () => download('agents-view-history.csv',
    '\uFEFFid,started,last_event,session,project,branch,source,status,duration_min,agents,tokens,cache_read_tokens,cost_period_usd,cost_total_usd,fork_of,continues_from,folder,branches\n'
    + list.map(s => [csvCell(s.id), new Date(s.startedAt).toISOString(), new Date(s.lastEventAt).toISOString(), csvText(s.name), csvText(project(s)), csvText(s.branch), csvCell(s.source),
      isOpen(s) ? 'Open' : 'Closed', Math.round(span(s) / 60_000), s.agents, s.tokens, s.cacheReadTokens ?? 0,
      periodCost(s).toFixed(4), s.costUsd.toFixed(4), csvCell(s.forkOf ?? ''), csvCell(s.continuesFrom ?? ''), csvText(folderOf(s)), s.branches?.length ?? 0].join(',')).join('\n'), 'text/csv');

  const th = (key: SortKey, label: string, cls = '', title?: string) => (
    <th className={`sortable ${cls}`} aria-sort={sort.key === key ? (sort.dir === -1 ? 'descending' : 'ascending') : 'none'} title={title}>
      <button type="button" className={sort.key === key ? 'on' : ''} onClick={() => setSort(c => ({ key, dir: c.key === key ? (c.dir === -1 ? 1 : -1) : TEXT_SORT.has(key) ? 1 : -1 }))}>
        {label}<span className="sortarr" aria-hidden="true">{sort.key === key ? (sort.dir === -1 ? '▾' : '▴') : ''}</span>
      </button>
    </th>);
  const now = Date.now();

  return (
    <>
      <div className="hf">
        <div className="ptitle"><h1>Sessions</h1><div className="psub">Every Claude Code session the dashboard has seen. Click one to see everything it did.</div></div>
        {api.archived && api.restoreSession && <button type="button" className={`btn harch-b${showArchived ? ' on' : ''}`} aria-pressed={showArchived} onClick={() => setShowArchived(v => !v)} title="Sessions you archived — restore one to see it again">Archived</button>}
        <button className="btn hexport" onClick={exportCsv}>⬇ Export CSV</button>
      </div>
      {showArchived && api.archived && api.restoreSession && <ArchivedList load={api.archived} restore={api.restoreSession} onRestored={() => setRetry(n => n + 1)} />}
      <div className="hfilt">
        <div className="seg" role="radiogroup" aria-label="Range">{ranges.map(n => <button key={n} role="radio" aria-checked={range === n} className={range === n ? 'on' : ''} onClick={() => setRange(n)} title={n === 1 ? 'Today (since midnight)' : `Today and the ${n - 1} days before — the same days as Usage`}>{n}d</button>)}</div>
        <select aria-label="Project" value={proj} onChange={e => setProj(e.target.value)}><option value="">All projects</option>{projects.map(p => <option key={p.value} value={p.value} title={p.value}>{p.label}</option>)}</select>
        <select aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}><option value="">Any status</option><option value="open">Open</option><option value="closed">Closed</option></select>
        <input type="search" data-search aria-label="Search sessions" placeholder="Search name, branch, folder or id" value={q} onChange={e => setQ(e.target.value)} />
        <label className="htiny"><input type="checkbox" checked={hideTiny} onChange={e => setHideTiny(e.target.checked)} />Hide sessions under 1 min</label>
      </div>
      {rows && <p className="hsummary" aria-live="polite">
        {filtered ? `${list.length} of ${allCount} session${allCount === 1 ? '' : 's'} ${period} match the filters` : `${list.length} session${list.length === 1 ? '' : 's'} ${period}`}
        {list.length > 0 && tinyHidden > 0 && <> · <button type="button" className="linkbtn" onClick={() => setHideTiny(false)} title="Sessions shorter than 1 minute are hidden — show them">{tinyHidden} short hidden</button></>}
        {showCost && <> · <span className="hcost" title={`${costName} ${period}, counted inside the period only${filtered || tinyHidden ? ' — of the sessions shown' : ''}`}>{usd(total)} {perToken ? 'spent' : 'API-equivalent cost'}</span></>}
        {truncated && <span className="hremoved" title={`More than ${LIMIT} sessions were active ${period}. Pick a shorter range to see the rest.`}>. Showing the {LIMIT} most recent</span>}
        {showCost && removedCost >= 0.01 && usageTotal !== null && <span className="hremoved" title={`Usage counts ${usd(usageTotal)} for the same days. Archived sessions keep their cost in Usage; they are listed under Sessions → Archived.`}>. Usage also counts {usd(removedCost)} from archived sessions</span>}
      </p>}

      {api.get && <DaySummary get={api.get} onOpen={onOpen} />}
      {removeErr && <div className="confirmbar" role="alert"><div>{removeErr}</div><button className="btn" onClick={() => setRemoveErr('')}>OK</button></div>}
      {rows && !list.length ? <div className="view-empty" style={{ height: 'auto', padding: 60 }}><div>
        {hideTiny && tinyHidden > 0
          ? <><h2>{tinyHidden} matching session{tinyHidden === 1 ? ' is hidden because it is' : 's are hidden because they are'} shorter than 1 min</h2><button className="btn pri" onClick={() => setHideTiny(false)}>Show {tinyHidden} short session{tinyHidden === 1 ? '' : 's'}</button></>
          : filtered
            ? <><h2>No sessions match these filters</h2><p>{allCount} session{allCount === 1 ? ' was' : 's were'} active {period}.</p><button className="btn pri" onClick={clearFilters}>Clear filters</button></>
            : <><h2>No sessions {period}</h2>{range < Math.max(1, ...ranges) ? 'Try a longer range.' : 'Sessions show up here once Claude Code has run.'}</>}
      </div></div> : (
        <div className="card hcard" style={{ padding: 0 }}>
          <table className="tbl htbl"><thead><tr><th className="ck"><input type="checkbox" aria-label="Select all" checked={list.length > 0 && list.every(s => sel.has(s.id))} onChange={e => setSel(e.target.checked ? new Set(list.map(s => s.id)) : new Set())} /></th><th>Status</th>{th('started', 'Started', 'hstart')}{th('last', 'Last active', 'hlast')}{th('name', 'Session')}{th('project', 'Project')}<th className="hbranch">Branch</th>{showSource && <th className="hsrc">Source</th>}{th('dur', 'Duration', 'hdur', 'From the first to the last event')}{th('agents', 'Sub-agents', 'num hagents', 'Sub-agents spawned in the session')}{th('tokens', 'Tokens', 'num', 'New tokens over the whole session (cache reads in the tooltip)')}{showCost && th('cost', '$ in period', 'num', `${costName} inside the chosen period; the whole session is in each tooltip`)}</tr></thead>
            <tbody>{list.map(s => {
              const st = stateOf(s), c = s.continuesFrom;
              return <Row key={s.id} s={s} stKey={st?.key} stLabel={st?.label} picked={sel.has(s.id)} last={lastActive(s.lastEventAt, now)} forkName={s.forkOf ? nameOf(s.forkOf) : undefined}
                contName={c ? nameOf(c) : undefined} contTitle={c ? `Same conversation, continued under a new id (it continues ${linked.get(c) === null ? `session ${c}, no longer in the dashboard` : nameOf(c)})` : undefined} onOpen={onOpen} onToggle={toggleSel} showCost={showCost} showSource={showSource} />;
            })}</tbody></table>
        </div>)}
      {!rows && (loadErr
        ? <div className="sub" role="alert" style={{ padding: 20 }}>Could not load sessions. <button type="button" className="btn" onClick={() => setRetry(n => n + 1)}>Retry</button></div>
        : <div className="sub" style={{ padding: 20 }}>Loading…</div>)}
      {/* room under the last row for the floating bar */}
      {picked.length > 0 && <div className="selbar-space" aria-hidden="true" />}
      {picked.length > 0 && (
        <div className={`selbar ${confirm ? 'confirming' : ''}`} role={confirm ? 'alertdialog' : 'region'} aria-label={confirm ? 'Confirm archive' : 'Selected sessions'}>
          {!confirm ? <>
            <b>{picked.length} selected</b>
            <button className="btn danger" ref={archiveBtn} onClick={() => setConfirm(true)}>Archive {picked.length}</button>
            <button className="btn" onClick={() => setSel(new Set())}>Clear</button>
          </> : <>
            <div className="sb-t"><b>Archive {picked.length} session{picked.length === 1 ? '' : 's'}?</b>
              <span className="sub">Archived sessions are hidden in Agent Monitor only: Claude Code keeps the transcripts (<code>claude --resume</code> still works) and the cost stays in Usage. A session comes back by itself if you continue it, or restore it from Sessions → Archived.</span>
              {(() => { const open = picked.filter(id => { const l = liveById.get(id); return l && l.status !== 'ended'; }).length;
                return open ? <span className="sub warnline">{open === picked.length ? (open === 1 ? 'It is' : 'They are') : `${open} of them ${open === 1 ? 'is' : 'are'}`} open right now and will come back with the next action.</span> : null; })()}</div>
            <button className="btn danger" onClick={() => { if (armed) void remove(); }} disabled={!armed}>Yes, archive</button>
            <button className="btn" onClick={() => setConfirm(false)} ref={el => { if (el && !armed) el.focus(); }}>Cancel</button>
          </>}
        </div>)}
    </>
  );
}
