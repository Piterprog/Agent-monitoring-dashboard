import { useEffect, useState } from 'react';
import type { DaySummary as Day, DayUnfinished } from '@av/shared';
import { duration, ktok, usd } from '../format';
import { costWords } from '../plan';
import { copyText } from '../clipboard';
import '../styles/day.css';

const OPEN_KEY = 'av-day-open';
const SHOWN = 6;
const p2 = (n: number) => String(n).padStart(2, '0');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** A calendar day string moved by `n` days ("2026-12-01", -1 → "2026-11-30"). */
export function shiftDate(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** "Mon, Nov 30" (month first, like the rest of the app) */
export const weekdayDate = (date: string) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
export const hourRange = (h: number) => `${p2(h)}:00–${p2((h + 1) % 24)}:00`;
const pct = (x: number) => `${Math.round(x)}%`;

/** what is still open, in words */
export function unfinishedWhy(u: DayUnfinished): string {
  if (u.reason === 'input') return 'waiting for input';
  if (u.reason === 'agents') return `${plural(u.agents, 'sub-agent')} still running`;
  return 'still working';
}

/** the card's reminder: "is waiting for input", "has 2 sub-agents still running", "is still working" */
export function unfinishedSentence(u: DayUnfinished): string {
  if (u.reason === 'input') return 'is waiting for input';
  if (u.reason === 'agents') return `has ${plural(u.agents, 'sub-agent')} still running`;
  return 'is still working';
}

/** The day as plain text with light markdown (bold title, "-" lists): pastes cleanly into a standup note or a chat. */
export function dayText(d: Day): string {
  const title = d.today ? `Today (${weekdayDate(d.date)})` : weekdayDate(d.date);
  const t = d.totals;
  if (!t.sessions && !d.unfinished.length) return `**${title}** — no Claude Code sessions`;
  const showCost = d.showCost !== false; // a plan hides the API-equivalent $ unless Settings say otherwise
  const head = [plural(t.sessions, 'session'), `${duration(t.activeMs)} worked`, ...(showCost ? [`${usd(t.costUsd)} ${d.perToken ? 'spent' : 'API-equivalent'}`] : []), `${ktok(t.tokens)} tokens`];
  if (t.subAgents) head.push(plural(t.subAgents, 'sub-agent'));
  if (d.hasEdits && t.edits) head.push(`${plural(t.edits, 'edit')}${t.files ? ` in ${plural(t.files, 'file')}` : ''}`);
  const lines = [`**${title}** — ${head.join(' · ')}`];
  const extra: string[] = [];
  if (d.busiestHour) extra.push(`Busiest hour: ${hourRange(d.busiestHour.hour)}`);
  const l = d.limits;
  if (l && (l.fiveHourMaxPct !== undefined || l.sevenDayEndPct !== undefined)) {
    extra.push(`Limits: ${[l.fiveHourMaxPct !== undefined ? `5-hour peak ${pct(l.fiveHourMaxPct)}` : '', l.sevenDayEndPct !== undefined ? `weekly ${pct(l.sevenDayEndPct)} at day end` : ''].filter(Boolean).join(', ')}`);
  }
  if (extra.length) lines.push(extra.join(' · '));
  if (d.sessions.length) {
    lines.push('', 'Sessions:');
    for (const s of d.sessions) {
      const bits = [duration(s.activeMs), ...(showCost ? [usd(s.costUsd)] : [])];
      if (s.subAgents) bits.push(plural(s.subAgents, 'sub-agent'));
      if (s.edits) bits.push(plural(s.edits, 'edit'));
      lines.push(`- ${s.name} (${s.project}) — ${bits.join(' · ')}`);
    }
  }
  if (d.unfinished.length) {
    lines.push('', 'Unfinished:');
    for (const u of d.unfinished) lines.push(`- ${u.name} (${u.project}) — ${unfinishedWhy(u)}`);
  }
  return lines.join('\n');
}

function readOpen(): boolean { try { return localStorage.getItem(OPEN_KEY) === '1'; } catch { return false; } }

/**
 * History → the "Today" card: a short review of one local calendar day (‹ › step back through the kept days):
 * four primary numbers, a quieter row of secondary ones, a calm reminder for what is still open (with Open),
 * the day's sessions as a table, and "Copy as text" for a standup. $ only when costs are shown.
 */
export function DaySummary({ get, onOpen }: { get: <T>(url: string) => Promise<T>; onOpen: (id: string) => void }) {
  /** null = today */
  const [date, setDate] = useState<string | null>(null);
  const [todayDate, setTodayDate] = useState<string | null>(null);
  const [d, setD] = useState<Day | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen0] = useState(readOpen);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [all, setAll] = useState(false);
  const setOpen = (v: boolean) => { setOpen0(v); try { localStorage.setItem(OPEN_KEY, v ? '1' : '0'); } catch { /* private mode */ } };

  useEffect(() => {
    let on = true;
    const load = () => {
      const tz = new Date().getTimezoneOffset();
      let tzName = '';
      try { tzName = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* old browser: the offset is enough */ }
      void get<Day>(`/api/day?tz=${tz}&tzName=${encodeURIComponent(tzName)}${date ? `&date=${date}` : ''}`)
        .then(r => {
          if (!on) return;
          // anything but a day summary (an old server, a proxy page) is a failed load, never a crash
          if (!r || typeof r !== 'object' || !r.totals || !Array.isArray(r.sessions) || !Array.isArray(r.unfinished)) { setErr(true); return; }
          setD(r); setErr(false); if (r.today) setTodayDate(r.date);
        })
        .catch(() => { if (on) setErr(true); });
    };
    load();
    // today keeps moving; an earlier day does not
    const t = date ? null : setInterval(load, 30_000);
    return () => { on = false; if (t) clearInterval(t); };
  }, [get, date]);
  useEffect(() => { setAll(false); }, [date]);

  const step = (n: number) => {
    const cur = d?.date ?? todayDate; if (!cur) return;
    const next = shiftDate(cur, n);
    setDate(todayDate && next >= todayDate ? null : next);
  };
  const copy = () => { if (!d) return; void copyText(dayText(d)).then(ok => { setCopied(ok ? 'ok' : 'fail'); setTimeout(() => setCopied('idle'), 2500); }); };

  if (err && !d) return <section className="card dsum" aria-label="Day summary"><div className="dsum-quiet">Could not load the day summary. It will try again.</div></section>;
  if (!d) return null;
  const t = d.totals, showCost = d.showCost !== false;
  const quiet = !t.sessions && !d.unfinished.length;
  const list = all ? d.sessions : d.sessions.slice(0, SHOWN);
  const l = d.limits;
  const more: { label: string; value: string; tip: string }[] = [];
  if (!quiet) {
    more.push({ label: 'Sub-agents', value: String(t.subAgents), tip: 'Sub-agents started that day' });
    if (d.busiestHour) more.push({ label: 'Busiest hour', value: hourRange(d.busiestHour.hour), tip: 'The hour with the most work' });
    if (l?.fiveHourMaxPct !== undefined) more.push({ label: '5-hour peak', value: pct(l.fiveHourMaxPct), tip: 'The highest 5-hour limit reading that day' });
    if (l?.sevenDayEndPct !== undefined) more.push({ label: 'Weekly limit', value: pct(l.sevenDayEndPct), tip: 'The weekly limit used when the day ended (today: now)' });
  }
  return (
    <section className="card dsum" aria-label="Day summary">
      <div className="dsum-h">
        <div className="dsum-day">
          <button type="button" className="dsum-step" aria-label="Previous day" title="The day before" disabled={d.date <= d.oldest} onClick={() => step(-1)}>‹</button>
          <h2 className="dsum-t"><b>{d.today ? 'Today' : weekdayDate(d.date)}</b>{d.today && <span aria-hidden="true"> · </span>}{d.today && <span className="dsum-date">{weekdayDate(d.date)}</span>}</h2>
          <button type="button" className="dsum-step" aria-label="Next day" title="The day after" disabled={d.today} onClick={() => step(1)}>›</button>
        </div>
        <div className="dsum-act">
          <button type="button" className={`btn dsum-copy copy-${copied}`} aria-label="Copy as text" title="A plain-text summary for a standup or a chat" onClick={copy}>{copied === 'ok' ? '✓ Copied' : copied === 'fail' ? 'Could not copy' : 'Copy as text'}</button>
          <button type="button" className="dsum-tog" aria-expanded={open} aria-label={open ? "Hide the day's sessions" : "Show the day's sessions"} title={open ? "Hide the day's sessions" : "Show the day's sessions"} onClick={() => setOpen(!open)}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className={open ? 'up' : ''}><path d="M3.5 5.25 7 8.75l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        </div>
      </div>
      {quiet ? <p className="dsum-quiet">{d.today ? 'Nothing yet today. Sessions show up here as soon as Claude Code runs.' : 'No Claude Code sessions on this day.'}</p> : <>
        <div className="dsum-kpis">
          <span className="dsum-kpi" title="Time worked: activity less than 90 s apart counts as one stretch of work"><b>{duration(t.activeMs)}</b><i>Time worked</i></span>
          <span className="dsum-kpi"><b>{t.sessions}</b><i>Sessions</i></span>
          <span className="dsum-kpi" title={`New tokens (input + output + cache writes); ${ktok(t.cacheReadTokens)} cache reads apart`}><b>{ktok(t.tokens)}</b><i>Tokens</i></span>
          {d.hasEdits && <span className="dsum-kpi" title={t.files ? `${plural(t.files, 'file')} changed` : undefined}><b>{t.edits ?? 0}</b><i>Edits</i></span>}
          {showCost && <span className="dsum-kpi" title={costWords(d.perToken).tip}><b>{usd(t.costUsd)}</b><i>{d.perToken ? 'Spent' : 'API-equivalent'}</i></span>}
        </div>
        {more.length > 0 && <div className="dsum-more">{more.map(m => <span key={m.label} title={m.tip}><i>{m.label}</i> <b>{m.value}</b></span>)}</div>}
      </>}
      {/* folded by default: the table below lists the sessions; what is still open always shows */}
      {!quiet && (open || d.unfinished.length > 0) && <div className="dsum-b">
        {d.unfinished.length > 0 && <ul className="dsum-open" aria-label={d.today ? 'Still open' : 'Still open at day end'}>
          {d.unfinished.map(u => (
            <li key={`${u.id}:${u.reason}`}>
              <span className="dsum-note"><b><bdi>{u.name}</bdi></b> in <bdi>{u.project}</bdi> {unfinishedSentence(u)}{d.today ? '' : ' at day end'}</span>
              <button type="button" className="btn tiny" aria-label={`Open ${u.name}`} onClick={() => onOpen(u.id)}>Open</button>
            </li>))}
        </ul>}
        {!open ? null : d.sessions.length > 0 ? <table className="dsum-tbl" aria-label="The day's sessions">
          <thead><tr><th>Session</th><th>Folder</th><th className="n">Worked</th>{d.hasEdits && <th className="n">Edits</th>}{showCost && <th className="n">$</th>}</tr></thead>
          <tbody>{list.map(s => (
            <tr key={s.id}>
              <td className="dsum-name"><button type="button" title={`${s.name} — ${s.cwd}\nOpen the replay`} onClick={() => onOpen(s.id)}><bdi>{s.name}</bdi></button></td>
              <td className="dsum-proj" title={s.cwd}><bdi>{s.project}</bdi></td>
              <td className="n">{duration(s.activeMs)}</td>
              {d.hasEdits && <td className="n dim" title={s.files ? `${plural(s.files, 'file')} changed` : undefined}>{s.edits ? plural(s.edits, 'edit') : '—'}</td>}
              {showCost && <td className="n">{usd(s.costUsd)}</td>}
            </tr>))}</tbody>
        </table> : <p className="dsum-quiet">No session activity this day.</p>}
        {open && d.sessions.length > SHOWN && <button type="button" className="btn tiny dsum-all" onClick={() => setAll(v => !v)}>{all ? 'Show fewer' : `Show all ${d.sessions.length}`}</button>}
      </div>}
    </section>
  );
}
