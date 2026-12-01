import { CopyButton } from '../components/CopyButton';
import { useInstallCmd } from '../installCmd';
import { dismiss, isDismissed, warningText } from '../limitAlerts';
import { LimitsBar, limitRows, limitsAge } from '../components/LimitsBar';
import { planDisplay, valueLine, type PlanDisplay } from '../plan';
import { modelLabel, shortPath } from '../format';
import { prettyMcp } from '../components/ToolChips';
import { useEffect, useRef, useState } from 'react';
import type { Limits, LimitWarning } from '@av/shared';
import { ago, dupTags, ktok, usd } from '../format';
import { download, csvCell } from '../download';
import { useTick } from '../useTick';
import { TaskCost, type ByTask } from '../components/TaskCost';
import { LimitPlanner, type WindowUser } from '../components/LimitPlanner';

export interface UsageReport {
  byDay: { day: string; input: number; output: number; cacheWrite: number; cacheRead: number; costUsd: number; costByType: { input: number; output: number; cacheWrite: number; cacheRead: number } }[];
  byProject: [string, number][]; bySession: { id: string; name: string; costUsd: number }[]; byAgentType: [string, number][];
  byModel: { model: string; requests: number; tokens: number; costUsd: number; last: number }[]; topTools: [string, number][]; cacheSavedUsd: number;
  totals: { today: { costUsd: number; tokens: number; cacheRead?: number }; d7: { costUsd: number; tokens: number; cacheRead?: number }; d30: { costUsd: number; tokens: number; cacheRead?: number } };
  costByType?: { input: number; output: number; cacheWrite: number; cacheRead: number };
  tokenMix: { input: number; output: number; cacheWrite: number; cacheRead: number };
  /** API-equivalent $ since the current 5-hour / weekly window started (left out when the kept days do not cover it) */
  windowCost?: { fiveHour?: number; sevenDay?: number };
  /** spend by task (ticket / branch / project) for today, 7 days and the whole report */
  byTask?: ByTask;
  /** the 3 conversations that spent most since each current limit window started */
  windowTop?: { fiveHour?: WindowUser[]; sevenDay?: WindowUser[] };
}

const COL = { output: 'var(--c-out)', cacheWrite: 'var(--c-cw)', cacheRead: 'var(--c-cr)', input: 'var(--c-inp)' } as const;

/** A bar row: label, value, an optional tag (shown after the label) and an optional tooltip. */
type Row = [string, number, string?, string?];
function HBars({ rows, fmt, colors, stacked }: { rows: Row[]; fmt: (v: number) => string; colors?: Record<string, string>; stacked?: boolean }) {
  const mx = Math.max(1e-9, ...rows.map(r => r[1]));
  // stacked: the full name on its own line, the bar and the value under it (long session names are never cut)
  return <>{rows.map(([t, v, tag, tip]) => <div key={t + (tag ?? '')} className={`hb ${stacked ? 'stacked' : ''}`}><span className="t" title={tip ?? (tag ? `${t} · started ${tag}` : t)}><span className="tn">{t}</span>{tag && <span className="tag mono">{tag}</span>}</span><div className="b"><div style={{ width: `${(v / mx) * 100}%`, ...(colors?.[t] ? { background: colors[t] } : {}) }} /></div><span className="v mono">{fmt(v)}</span></div>)}</>;
}

/** Round axis steps (1, 2, 2.5, 5 × 10ⁿ) from 0 up to a top that covers `max`. */
export function niceTicks(max: number, target = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const p = 10 ** Math.floor(Math.log10(max / target));
  // the finest round step that needs at most target + 1 intervals
  const step = [1, 2, 2.5, 5, 10, 20].map(m => m * p).find(x => Math.ceil(max / x - 1e-9) <= target + 1)!;
  const out: number[] = [];
  for (let v = 0; v < max + step - 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** The report URL: the viewer's offset and zone name (the server buckets days by the zone, across daylight-saving switches). */
export function usageUrl(days: number): string {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* no Intl zone: the offset alone */ }
  return `/api/usage?days=${days}&tz=${new Date().getTimezoneOffset()}${zone ? `&tzName=${encodeURIComponent(zone)}` : ''}`;
}

/** An axis label with as many decimals as the step needs: "$0", "$50", "$2.50", "$0.001" (never "<$0.01" on every line). */
export function tickLabel(v: number, step: number): string {
  if (v === 0) return '$0';
  let d = 0;
  while (d < 6 && Math.abs(Math.round(step * 10 ** d) - step * 10 ** d) > 1e-6) d++;
  if (d === 0) return '$' + v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return '$' + v.toFixed(Math.max(2, d));
}

/** One slot per calendar day (empty days included), ending today. */
export function fillDays(days: UsageReport['byDay'], span: number, today = new Date()): UsageReport['byDay'] {
  const by = new Map(days.map(d => [d.day, d]));
  const out: UsageReport['byDay'] = [];
  for (let i = span - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push(by.get(key) ?? { day: key, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0, costByType: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } });
  }
  return out;
}

/** share: each day's bars as its share of the period's usage (%) instead of $ (a plan with $ hidden). */
function Stacked({ days: raw, span, share = false }: { days: UsageReport['byDay']; span: number; share?: boolean }) {
  // measure the real width so the chart fills the card instead of letterboxing
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(860);
  useEffect(() => { const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return; const ro = new ResizeObserver(([e]) => setW(Math.max(320, Math.round(e.contentRect.width)))); ro.observe(el); return () => ro.disconnect(); }, []);
  const days = fillDays(raw, span);
  const H = 170, pad = 52, bw = (W - pad) / Math.max(days.length, 1);
  const every = Math.max(1, Math.ceil(48 / bw));
  // as a share: every $ is divided by the period's total, so the chart shows % of usage and never a $ figure
  const total = days.reduce((a, d) => a + d.costUsd, 0) || 1;
  const val = (v: number) => (share ? (v / total) * 100 : v);
  const pctOf = (v: number) => { const x = (v / total) * 100; return x > 0 && x < 1 ? '<1%' : `${Math.round(x)}%`; };
  const ticks = niceTicks(Math.max(0, ...days.map(d => val(d.costUsd))));
  const mx = ticks[ticks.length - 1];
  return (
    <>
      <div ref={ref} style={{ width: '100%' }}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block' }} role="img" aria-label={share ? 'Usage by day' : 'Cost by day'} className="uchart">
        {ticks.map(t => { const y = H - 18 - (t / mx) * (H - 30); return <g key={t}><line x1={pad} x2={W} y1={y} y2={y} stroke="var(--line2)" /><text x={pad - 6} y={y + 4} textAnchor="end">{share ? `${t}%` : tickLabel(t, ticks[1] - ticks[0])}</text></g>; })}
        {days.map((d, i) => {
          let y = H - 18;
          const parts = (['cacheRead', 'cacheWrite', 'output', 'input'] as const).map(k => {
            const v = d.costByType[k], h = (val(v) / mx) * (H - 30);
            if (h <= 0) return null; y -= h;
            return <rect key={k} x={pad + i * bw + 3} y={y} width={Math.max(1, bw - 6)} height={h} fill={COL[k]} rx={2}><title>{share
              ? `${d.day} · ${pctOf(d.costUsd)} of the period's usage\n${k === 'cacheRead' ? 'cache read' : k === 'cacheWrite' ? 'cache write' : k}: ${pctOf(v)}`
              : `${d.day} · ${usd(d.costUsd)} total\n${k === 'cacheRead' ? 'cache read' : k === 'cacheWrite' ? 'cache write' : k}: ${usd(v)}`}</title></rect>;
          });
          return <g key={d.day}>{parts}{((days.length - 1 - i) % every === 0) && <text x={pad + i * bw + bw / 2} y={H - 3} textAnchor="middle">{d.day.slice(5)}</text>}</g>;
        })}
      </svg></div>
      <div className="legend">{(['output', 'cacheWrite', 'cacheRead', 'input'] as const).map(k => <span key={k}><i style={{ background: COL[k] }} />{k === 'cacheWrite' ? 'cache write' : k === 'cacheRead' ? 'cache read' : k}</span>)}</div>
    </>
  );
}

/** "Top projects": the full folder with ~ for home (two folders with the same name stay apart), the full path in the tooltip. */
export const projectRow = ([key, v]: [string, number]): Row => key.startsWith('/')
  ? [shortPath(key), v, undefined, key]
  : key === 'Temporary folders' ? [key, v, undefined, "The dashboard's own throwaway chat tests (~/.agents-view/…) and OS temp folders (/tmp, /private/tmp, /var/folders)"] : [key, v];
/** "Most used tools": MCP servers by the names the cards use, the raw id in the tooltip. */
export const toolRow = ([key, v]: [string, number]): Row => key.startsWith('mcp:') ? [`MCP ${prettyMcp(key.slice(4))}`, v, undefined, key] : [key, v];
/** "Who spends": an agent whose type is not recorded says so. */
export const agentTypeRow = ([key, v]: [string, number]): Row => key === 'sub-agent' ? ['sub-agent (type unknown)', v, undefined, 'Sub-agents whose type is not recorded in the transcript (no subagent_type)'] : [key, v];

const SEVERITY: Record<LimitWarning['kind'], number> = { p80: 1, early: 2, p95: 3 };

/** The in-app warning lines: one per window (the most severe), read with the bar above them —
 *  the % is the current reading, and "runs out before the reset" stays only while the current forecast says so, with its time. */
export function limitLines(limits: Limits | null | undefined, now: number): LimitWarning[] {
  const top = new Map<LimitWarning['window'], LimitWarning>();
  for (const w of limits?.warnings ?? []) {
    if (w.resetsAt <= now) continue;
    const cur = limits?.[w.window];
    const same = cur && Math.abs(cur.resetsAt - w.resetsAt) < 5 * 60_000;
    let line: LimitWarning = same ? { ...w, usedPct: Math.max(w.usedPct, cur.usedPct) } : w;
    if (w.kind === 'early') {
      const f = limits?.forecast?.[w.window];
      if (!same || !f || 'insufficient' in f || !f.beforeReset || !f.runsOutAt) continue;
      line = { ...line, runsOutAt: f.runsOutAt };
    }
    const prev = top.get(w.window);
    if (!prev || SEVERITY[line.kind] > SEVERITY[prev.kind]) top.set(w.window, line);
  }
  return [...top.values()];
}

/** plan: how the plan in force is shown (planDisplay); left out = the account is still unknown (a plan, never a bill). */
/** onOpenSession: open a session (By task, the planner's biggest users); left out = names are plain text. */
interface Props { load: (days: number) => Promise<UsageReport>; limits: Limits | null | undefined; budget: number | null; onBudget: (v: number | null) => void; retentionDays?: number; onSettings?: () => void; plan?: PlanDisplay; onOpenSession?: (id: string) => void }
const SESSION_INFO = "“Current session” is Claude Code's 5-hour window for your whole account (all sessions, claude.ai and Desktop), not one chat.";
const UNKNOWN = planDisplay({ plan: null, planPriceUsd: null }, null);

export function Usage({ load, limits, budget, onBudget, retentionDays = 30, onSettings, plan = UNKNOWN, onOpenSession }: Props) {
  const perToken = plan.perToken;
  // $ only with an API key or when asked for (Settings → Show API-equivalent cost); else shares of usage and limits
  const showCost = plan.showCost;
  // the DB only holds what retention keeps: never claim a longer window than that
  const span = Math.min(30, retentionDays);
  const [r, setR] = useState<UsageReport | null>(null);
  useTick(1000);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const installCmd = useInstallCmd();
  useEffect(() => { let on = true; const go = () => void load(span).then(x => on && setR(x)); go(); const t = setInterval(go, 15_000); return () => { on = false; clearInterval(t); }; }, [load, span]);
  if (!r) return <div className="sub" style={{ padding: 20 }}>Loading…</div>;
  const label = plan.cost.long;
  const tokTotal = (m: UsageReport['tokenMix']) => m.input + m.output + m.cacheWrite + m.cacheRead;
  // a window the dashboard does not keep is never shown, and the same window is never shown twice
  const tiles: [string, UsageReport['totals']['today']][] = [['Today', r.totals.today], ...(span > 7 ? [['7 days', r.totals.d7] as [string, UsageReport['totals']['today']]] : []), ...(span > 1 ? [[`${span} days`, r.totals.d30] as [string, UsageReport['totals']['today']]] : [])];
  // the planner (right column) only with a live weekly reading on a plan with limits — else one column, no empty half
  const withPlanner = !perToken && !!limits?.sevenDay && limits.sevenDay.resetsAt > Date.now();
  // a ranking without $: each row's share of the period's usage (the same cost-weighted share, never shown as $)
  const periodTotal = r.totals.d30.costUsd;
  const shareRows = (rows: Row[]): Row[] => { const t = periodTotal > 0 ? periodTotal : rows.reduce((a, x) => a + x[1], 0) || 1; return rows.map(([a, v, tag, tip]) => [a, (v / t) * 100, tag, tip] as Row); };
  const pct1 = (v: number) => (v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`);
  const money = (rows: Row[]) => (showCost ? { rows, fmt: usd } : { rows: shareRows(rows), fmt: pct1 });
  const exportCsv = () => download('agents-view-usage.csv', 'day,input,output,cache_write,cache_read,cost_usd\n' + r.byDay.map(d => [d.day, d.input, d.output, d.cacheWrite, d.cacheRead, d.costUsd.toFixed(4)].map(csvCell).join(',')).join('\n'), 'text/csv');
  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h2>Usage</h2><div className="psub">{span === 1 ? 'today' : `last ${span} days`}{span < 30 ? ` (history is kept ${span === 1 ? '1 day' : `${span} days`} — change in ⚙ Settings)` : ''}{showCost ? <> · $ = {label}, priced per model from Claude Code's own price table (incl. 1-hour cache writes)</> : <> · % = share of usage: each part of the work weighted by API prices</>}</div>
          <div className="psub usage-note">{!showCost
            ? <>You pay for your plan, not per token: what you use is your plan's limits — {limits?.fiveHour || limits?.sevenDay ? 'shown under Plan & limits.' : <>{onSettings ? <button className="linkbtn" onClick={onSettings}>enable limits</button> : 'enable limits in Settings'} to see them here.</>} The lists below show each part's share of usage. Dollars at API prices are hidden: turn on <i>Show API-equivalent cost</i> in ⚙ Settings to see them.</>
            : perToken
            ? <>With an API key these dollars are charged. The exact bill is in the Anthropic Console (Usage / Cost); Claude Code's <code>/cost</code> runs about 5–15% higher than here, because background calls (titles, summaries, auto-mode checks) are not written to transcripts.</>
            : <>On a subscription this is not a bill: it is what the same work would cost through the API. What you really use is your plan's limits — {limits?.fiveHour || limits?.sevenDay ? 'shown under Plan & limits.' : <>{onSettings ? <button className="linkbtn" onClick={onSettings}>enable limits</button> : 'enable limits in Settings'} to see it here.</>} Claude Code's <code>/cost</code> runs about 5–15% higher than here (background calls are not written to transcripts).</>}</div></div>
        <button className="btn" onClick={exportCsv}>⬇ Export CSV</button><button className="btn" onClick={() => download('agents-view-usage.json', JSON.stringify(r, null, 2), 'application/json')}>⬇ Export JSON</button></div>
      <div className="ugrid">
        <div className={`card ktiles n${tiles.length + 1}`} style={{ gridColumn: 'span 12' }}>
          {tiles.map(([h, t]) => <div key={h}><h4>{h}</h4>{showCost
            ? <><div className="big mono">{usd(t.costUsd)}</div><div className="sub tokline" title="New tokens: input + output + cache writes. Cache reads are the conversation re-read on every turn — usually most of the cost."><span className="qn">{ktok(t.tokens)}</span> new tokens{t.cacheRead ? <><br />+ <span className="qn">{ktok(t.cacheRead)}</span> cache reads</> : null}</div></>
            : <><div className="big mono" title="New tokens: input + output + cache writes">{ktok(t.tokens)}</div><div className="sub tokline" title="Cache reads are the conversation re-read on every turn — usually most of the usage.">new tokens{t.cacheRead ? <><br />+ <span className="qn">{ktok(t.cacheRead)}</span> cache reads</> : null}</div></>}</div>)}
          {!showCost ? <div title="Cache reads: the conversation re-read on every turn. Cheap per token, but most of the volume."><h4>Cache reads</h4><div className="big mono">{((r.tokenMix.cacheRead / Math.max(1, tokTotal(r.tokenMix))) * 100).toFixed(1)}%</div><div className="sub">of all tokens ({span === 1 ? 'today' : `${span} days`})</div></div>
          : <div title={`What the cache reads would have cost as fresh input at API prices, minus the extra paid to write the cache.${perToken ? ' With an API key this is money you did not pay.' : ' Not money you saved on a plan.'}`}><h4>Caching avoided</h4>{r.cacheSavedUsd > 0
            ? <><div className="big mono" style={{ color: 'var(--ok)' }}>{usd(r.cacheSavedUsd)}</div><div className="sub">at API prices · {((r.tokenMix.cacheRead / Math.max(1, tokTotal(r.tokenMix))) * 100).toFixed(1)}% of all tokens were cache reads</div></>
            : <><div className="big mono">{r.cacheSavedUsd < 0 ? `−${usd(-r.cacheSavedUsd)}` : usd(0)}</div><div className="sub">caching cost more than it saved at API prices</div></>}</div>}
        </div>
        <div className="card plancard" style={{ gridColumn: 'span 12' }}>{perToken ? <h4>Plan <small>no plan limits — every token is billed</small></h4> : <h4>Plan &amp; limits <small>shared across Claude Desktop, claude.ai and Claude Code</small></h4>}
          <div className={`plangrid${withPlanner ? ' two' : ''}`}>
          <div className="pl-main">
          {plan.label && <div className="planrow"><span className="pl-n">★ {plan.label}{perToken ? ' · billed per token' : plan.priceText ? ` · ${plan.priceText}` : ''}</span>{onSettings && <button className="planchg" onClick={onSettings} title="Pick your plan in Settings">Change plan</button>}</div>}
          {(() => { const v = perToken || !showCost ? null : valueLine(r.totals.d30.costUsd, plan.price, Math.min(30, retentionDays), plan.perSeat); return v ? <div className="sub valueline">{v}</div> : null; })()}
          {!perToken && limitLines(limits, Date.now()).filter(w => !hidden.has(w.key) && !isDismissed(w.key)).map(w => (
            <div key={w.key} className={`limwarn ${w.kind}`} role="status"><span className="limwarn-i" aria-hidden="true">{w.kind === 'p80' ? '◔' : '⚠'}</span><span className="limwarn-t">{warningText(w, Date.now()).title}</span>
              <button className="limwarn-x" aria-label="Hide until the reset" title="Hide until the reset" onClick={() => { dismiss(w.key); setHidden(h => new Set(h).add(w.key)); }}>✕</button></div>))}
          {perToken ? null : limits?.fiveHour || limits?.sevenDay ? <>
              {/* the rows Claude Code's /usage shows, with its names; the window's $ (the % tooltip) only when $ is shown */}
              {limitRows(limits).map(row => <LimitsBar key={row.key} label={row.title} info={row.key === 'fiveHour' ? SESSION_INFO : undefined} window={row.window} forecast={row.forecast} lengthMs={row.lengthMs} week={row.week}
                costUsd={showCost && (row.key === 'fiveHour' || row.key === 'sevenDay') ? r.windowCost?.[row.key] : undefined} />)}
              {limits.stale && <div className="sub">{limitsAge(limits.ts)}</div>}</>
            : <div className="limhint"><div className="sub">Limits come from Claude Code itself (the same numbers as <code>/usage</code>). Run this once in a terminal on this computer:</div>
                <div className="cmdrow"><code className="cmd">{installCmd}</code><CopyButton text={installCmd} label="Copy install command" /></div></div>}
          {showCost && <div className="lim" title={perToken ? 'A daily target for real spend (billed per token). Today is the sum of all sessions.' : 'A daily target in API-equivalent dollars — on a plan this is not a bill and does not change your limits.'}><span>My daily budget</span>
            {budget ? <div className={`lbar ${r.totals.today.costUsd > budget ? 'hot' : ''}`}><div style={{ width: `${Math.min(100, (r.totals.today.costUsd / budget) * 100)}%` }} /></div> : <div className="sub">not set</div>}
            <span className="mono sub">{usd(r.totals.today.costUsd)} / $<input aria-label="Daily budget" defaultValue={budget ?? ''} placeholder="—" onBlur={e => onBudget(e.target.value.trim() ? Math.max(0, Number(e.target.value)) || null : null)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} style={{ width: 52, background: 'var(--panel2)', border: '1px solid var(--line)', color: 'var(--txt)', borderRadius: 4, padding: '1px 4px', font: 'inherit' }} /></span></div>}
          </div>
          {withPlanner && <LimitPlanner limits={limits!} windowTop={r.windowTop} windowCost={r.windowCost} onOpenSession={onOpenSession} showCost={showCost} />}
          </div>
        </div>
        <div className="card" style={{ gridColumn: 'span 12' }}>{showCost ? <h4>Cost by day <small>stacked by token type</small></h4> : <h4>Usage by day <small>share of usage, stacked by token type</small></h4>}<Stacked days={r.byDay} span={span} share={!showCost} /></div>
        {r.byTask && <div className="card" style={{ gridColumn: 'span 12' }}><h4>By task <small>{showCost ? '$' : 'share of usage'} by ticket id in the session name or branch, else the git branch, else the project folder</small></h4><TaskCost byTask={r.byTask} span={span} onOpenSession={onOpenSession} showCost={showCost} /></div>}
        <div className="card" style={{ gridColumn: 'span 4' }}><h4>Top projects <small>{showCost ? '$' : 'share of usage'}</small></h4><HBars {...money(r.byProject.map(projectRow))} stacked /></div>
        <div className="card" style={{ gridColumn: 'span 4' }}><h4>Top sessions <small>{showCost ? '$' : 'share of usage'}</small></h4><HBars {...money((() => { const tags = dupTags(r.bySession); return r.bySession.map(s => [s.name, s.costUsd, tags.get(s.id)] as Row); })())} stacked /></div>
        <div className="card" style={{ gridColumn: 'span 4' }}><h4>Who spends <small>share of usage by agent type</small></h4>
          <HBars rows={(() => { const t = r.byAgentType.reduce((a, x) => a + x[1], 0) || 1; return r.byAgentType.map(([k, v]) => agentTypeRow([k, (v / t) * 100])); })()} fmt={v => v.toFixed(1) + '%'} />
          <h4 style={{ marginTop: 16 }}>By model{showCost ? null : <> <small>share of usage</small></>}</h4><HBars {...money(r.byModel.map(m => [`${modelLabel(m.model).name} · ${m.requests.toLocaleString()} req`, m.costUsd] as Row))} /></div>
        <div className="card" style={{ gridColumn: 'span 6' }}><h4>Most used tools <small>calls</small></h4><HBars rows={r.topTools.map(toolRow)} fmt={v => v.toLocaleString()} /></div>
        <div className="card" style={{ gridColumn: 'span 6' }}><h4>Token mix ({span}d)</h4>
          <HBars rows={[['output', r.tokenMix.output], ['cache write', r.tokenMix.cacheWrite], ['cache read', r.tokenMix.cacheRead], ['input', r.tokenMix.input]]} fmt={ktok} colors={{ output: COL.output, 'cache write': COL.cacheWrite, 'cache read': COL.cacheRead, input: COL.input }} />
          <div className="sub" style={{ marginTop: 8 }}>{(() => { const c = r.costByType; if (!c) return null; const t = c.input + c.output + c.cacheWrite + c.cacheRead || 1; const pc = (v: number) => Math.round((v / t) * 100);
              if (!showCost) return `Cache reads are ${pc(c.cacheRead)}% of usage (weighted by API prices), cache writes ${pc(c.cacheWrite)}%, output ${pc(c.output)}%, input ${pc(c.input)}%. A cache read is cheap per token, but every turn re-reads the whole conversation.`;
              return `Cache reads are ${pc(c.cacheRead)}% of the cost (${usd(c.cacheRead)}), cache writes ${pc(c.cacheWrite)}%, output ${pc(c.output)}%, input ${pc(c.input)}%. A cache read is cheap per token, but every turn re-reads the whole conversation.`; })()}</div></div>
      </div>
    </>
  );
}
