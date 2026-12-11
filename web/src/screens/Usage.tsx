import { pctCostTip, pctShown, resetLabel } from '../components/LimitsBar';
import { planDisplay, valueLine, type PlanDisplay } from '../plan';
import { modelLabel, projectName } from '../format';
import { prettyMcp } from '../components/ToolChips';
import { useEffect, useRef, useState } from 'react';
import { parseBudget } from '../budget';
import type { Limits } from '@av/shared';
import { dupTags, ktok, toolName, usd } from '../format';
import { download, csvCell } from '../download';
import { useTick } from '../useTick';
import { TaskCost, type ByTask } from '../components/TaskCost';
import { MODEL_FAMILIES, type ModelFamily } from '@av/shared';
import { FAMILY_COLOR } from './analysis/ModelMix';
import { dayName, useTips } from './analysis/kit';

/** one model's work on one day (requests, new tokens, API-equivalent $, last request) */
export interface DayModel { requests: number; tokens: number; costUsd: number; last: number }
export interface ModelRow { name: string; family: ModelFamily; costUsd: number; tokens: number; requests: number }
type Day = UsageReport['byDay'][number];
const familyOf = (f: string): ModelFamily => ((MODEL_FAMILIES as readonly string[]).includes(f) ? f as ModelFamily : 'other');
const famRank = (f: ModelFamily) => MODEL_FAMILIES.indexOf(f);
/** add model ids up under their display name ("Opus 5.5"): the biggest share first */
function groupModels(entries: [string, DayModel][]): ModelRow[] {
  const by = new Map<string, ModelRow>();
  for (const [id, x] of entries) {
    const l = modelLabel(id);
    const r = by.get(l.name) ?? { name: l.name, family: familyOf(l.family), costUsd: 0, tokens: 0, requests: 0 };
    r.costUsd += x.costUsd; r.tokens += x.tokens; r.requests += x.requests; by.set(l.name, r);
  }
  return [...by.values()].sort((a, b) => b.costUsd - a.costUsd);
}
/** which models did a day's work */
export const dayModels = (d: Pick<Day, 'byModel'>): ModelRow[] => groupModels(Object.entries(d.byModel ?? {}));
/** the models of the last `n` calendar days (1 = today) */
/** a share as Analysis shows it: never "100%" while another part has some, "<1%" for a sliver */
export function sharePct(v: number, of: number): string {
  if (v <= 0 || of <= 0) return '0%';
  const x = (v / of) * 100;
  // "the rest" must be more than float error (several model ids added up in another order)
  return x < 1 ? '<1%' : x >= 99.5 && v < of * (1 - 1e-9) ? '>99%' : `${Math.round(x)}%`;
}
const newTokens = (d: Day) => d.input + d.output + d.cacheWrite;

export interface UsageReport {
  byDay: { day: string; input: number; output: number; cacheWrite: number; cacheRead: number; costUsd: number; costByType: { input: number; output: number; cacheWrite: number; cacheRead: number }; byModel?: Record<string, DayModel> }[];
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
  windowTop?: { fiveHour?: { id: string; name: string; startedAt?: number; costUsd: number }[]; sevenDay?: { id: string; name: string; startedAt?: number; costUsd: number }[] };
}

const COL = { output: 'var(--c-out)', cacheWrite: 'var(--c-cw)', cacheRead: 'var(--c-cr)', input: 'var(--c-inp)' } as const;

/** A bar row: label, value, an optional tag (shown after the label) and an optional tooltip. */
type Row = [string, number, string?, string?];
/** `full`: the value a full bar stands for (100 for a % share, the period total for $) — a share is drawn against the whole;
 *  without it (counts) the largest row fills the bar. */
export function HBars({ rows, fmt, colors, stacked, full }: { rows: Row[]; fmt: (v: number) => string; colors?: Record<string, string>; stacked?: boolean; full?: number }) {
  const mx = full && full > 0 ? full : Math.max(1e-9, ...rows.map(r => r[1]));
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
    out.push(by.get(key) ?? { day: key, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: 0, costByType: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, byModel: {} });
  }
  return out;
}

const TYPES = ['cacheRead', 'cacheWrite', 'output', 'input'] as const;
const LEGEND_TYPES = ['output', 'cacheWrite', 'cacheRead', 'input'] as const;
const typeName = (k: typeof TYPES[number]) => (k === 'cacheRead' ? 'cache read' : k === 'cacheWrite' ? 'cache write' : k);

/** The space on each side of a day's bar: 3px on a wide chart, under 1px on a phone (where 3px would leave hairlines). */
export const barGap = (bw: number) => (bw >= 14 ? 3 : Math.max(0.5, bw * 0.1));
/** Label every n-th day so that labels stay at least 56px apart. */
export const labelEvery = (bw: number) => Math.max(1, Math.ceil(56 / bw));

/** Usage by day: coloured by model (default) or by token type; a whole-height hover area per day; today labelled with its tokens.
 *  share: each day's bars as its share of the period's usage (%) instead of $ (a plan with $ hidden). */
function Stacked({ days: raw, span, share = false, title }: { days: UsageReport['byDay']; span: number; share?: boolean; title?: React.ReactNode }) {
  // measure the real width so the chart fills the card instead of letterboxing
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(860);
  // a report without per-day models (an older server) can only stack by token type
  const [by, setBy] = useState<'model' | 'type'>(() => (raw.some(d => d.byModel) ? 'model' : 'type'));
  useEffect(() => { const el = ref.current; if (!el || typeof ResizeObserver === 'undefined') return; const ro = new ResizeObserver(([e]) => setW(Math.max(160, Math.round(e.contentRect.width)))); ro.observe(el); return () => ro.disconnect(); }, []);
  const days = fillDays(raw, span);
  const H = 190, top = 20, pad = 52, bw = (W - pad) / Math.max(days.length, 1);
  const base = H - 18, ih = base - top;
  const every = labelEvery(bw);
  // as a share: every $ is divided by the period's total, so the chart shows % of usage and never a $ figure
  const total = days.reduce((a, d) => a + d.costUsd, 0) || 1;
  const val = (v: number) => (share ? (v / total) * 100 : v);
  const pctOf = (v: number, of = total) => sharePct(v, of);
  const ticks = niceTicks(Math.max(0, ...days.map(d => val(d.costUsd))));
  const mx = ticks[ticks.length - 1];
  const todayKey = days[days.length - 1]?.day;
  // the period's models, in family order (the legend and the stacking order)
  const legendModels = groupModels(days.flatMap(d => Object.entries(d.byModel ?? {}))).sort((a, b) => famRank(a.family) - famRank(b.family) || b.costUsd - a.costUsd);
  const tip = (d: Day) => {
    const head = `${d.day === todayKey ? 'Today' : dayName(d.day)} · ${ktok(newTokens(d))} tokens · ${share ? `${pctOf(d.costUsd)} of the period's usage` : usd(d.costUsd)}`;
    if (d.costUsd <= 0 && newTokens(d) <= 0) return `${head}\nno usage`;
    const lines = by === 'model'
      // in the legend's order; a share is of the day's usage (weighted by API prices), not of its tokens
      ? [...dayModels(d)].sort((a, b) => famRank(a.family) - famRank(b.family) || b.costUsd - a.costUsd).map(m => `${m.name} · ${pctOf(m.costUsd, d.costUsd)} of the day${share ? '' : ` · ${usd(m.costUsd)}`} · ${m.requests.toLocaleString()} req`)
      : LEGEND_TYPES.filter(k => d.costByType[k] > 0).map(k => `${typeName(k)} · ${pctOf(d.costByType[k], d.costUsd)} of the day${share ? '' : ` · ${usd(d.costByType[k])}`}`);
    return [head, ...lines].join('\n');
  };
  const today = days[days.length - 1];
  // one tab stop for the chart; the arrows move from day to day and the tooltip follows the focus (like Analysis)
  const { box, mark, onKeyDown, layer } = useTips();
  return (
    <>
      <div className="ud-h">{title}<div className="seg ubyseg" role="group" aria-label="Color the bars">
        <button className={by === 'model' ? 'on' : ''} aria-pressed={by === 'model'} onClick={() => setBy('model')}>Models</button>
        <button className={by === 'type' ? 'on' : ''} aria-pressed={by === 'type'} onClick={() => setBy('type')}>Token types</button>
      </div></div>
      <div ref={ref} style={{ width: '100%' }}><div ref={box} className="tipbox" onKeyDown={onKeyDown}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: 'block' }} role="group" aria-label={share ? 'Usage by day' : 'Cost by day'} className="uchart">
        {ticks.map(t => { const y = base - (t / mx) * ih; return <g key={t}><line x1={pad} x2={W} y1={y} y2={y} stroke="var(--line2)" /><text x={pad - 6} y={y + 4} textAnchor="end">{share ? `${t}%` : tickLabel(t, ticks[1] - ticks[0])}</text></g>; })}
        {today && <rect className="todaybg" x={pad + (days.length - 1) * bw + 1} y={top} width={Math.max(1, bw - 2)} height={base - top} rx={3} />}
        {days.map((d, i) => {
          let y = base;
          const g = barGap(bw), x = pad + i * bw + g, w = Math.max(1, bw - 2 * g);
          const seg = (key: string, v: number, fill: string, fam?: ModelFamily) => {
            const h = (val(v) / mx) * ih;
            if (h <= 0) return null; y -= h;
            return <rect key={key} x={x} y={y} width={w} height={h} fill={fill} rx={2} {...(fam ? { 'data-family': fam } : {})} />;
          };
          const parts = by === 'model'
            ? [...dayModels(d)].sort((a, b) => famRank(a.family) - famRank(b.family)).map(m => seg(m.name, m.costUsd, FAMILY_COLOR[m.family], m.family))
            : TYPES.map(k => seg(k, d.costByType[k], COL[k]));
          const last = i === days.length - 1;
          // the last label ends at the edge instead of being cut by it
          return <g key={d.day}>{parts}{((days.length - 1 - i) % every === 0) && <text className="dlab" x={last ? W - 2 : pad + i * bw + bw / 2} y={H - 3} textAnchor={last ? 'end' : 'middle'}>{dayName(d.day, false)}</text>}</g>;
        })}
        {today && (newTokens(today) > 0 || today.costUsd > 0) && (() => {
          // above the grid, right-aligned over today's column, in the chart's own unit (share or $); tokens are in the hover
          return <text className="todaylab" x={W - 2} y={10} textAnchor="end">Today · {share ? pctOf(today.costUsd) : usd(today.costUsd)}</text>;
        })()}
        {/* on top: one hover area per day, the full height, so a tiny bar still has its numbers */}
        {days.map((d, i) => <rect key={'h' + d.day} className="dayhit" x={pad + i * bw} y={0} width={bw} height={base} fill="transparent"
          {...mark({ value: share ? `${pctOf(d.costUsd)} of the period's usage` : usd(d.costUsd), label: d.day === todayKey ? 'Today' : dayName(d.day), extra: [`${ktok(newTokens(d))} tokens`, ...tip(d).split('\n').slice(1)] })} />)}
      </svg>{layer}</div></div>
      <div className="legend">{by === 'model'
        ? legendModels.map(m => <span key={m.name}><i style={{ background: FAMILY_COLOR[m.family] }} />{m.name}</span>)
        : LEGEND_TYPES.map(k => <span key={k}><i style={{ background: COL[k] }} />{typeName(k)}</span>)}</div>
    </>
  );
}

/** "Top projects": the full folder with ~ for home (two folders with the same name stay apart), the full path in the tooltip. */
export const projectRow = ([key, v]: [string, number]): Row => key.startsWith('/')
  ? [projectName(key), v, undefined, key]
  : key === 'Background runs' ? [key, v, undefined, "Sessions in a temporary folder (/tmp, /private/tmp, /var/folders, ~/.agents-view/…): plugin helper runs, evals, scripts, test chats — hidden elsewhere, counted here"] : [key, v];
/** "Most used tools": MCP servers by the names the cards use, the raw id in the tooltip. */
export const toolRow = ([key, v]: [string, number]): Row => key.startsWith('mcp:') ? [`MCP ${prettyMcp(key.slice(4))}`, v, undefined, key] : [toolName(key), v, undefined, key];

/** plan: how the plan in force is shown (planDisplay); left out = the account is still unknown (a plan, never a bill). */
/** onOpenSession: open a session (By task, the planner's biggest users); left out = names are plain text. */
interface Props { load: (days: number) => Promise<UsageReport>; limits: Limits | null | undefined; budget: number | null; onBudget: (v: number | null) => void; retentionDays?: number; onSettings?: () => void; /** Settings → Connections, where the limits helper is installed */ onEnableLimits?: () => void; plan?: PlanDisplay; onOpenSession?: (id: string) => void }
const UNKNOWN = planDisplay({ plan: null, planPriceUsd: null }, null);

export function Usage({ load, limits, budget, onBudget, retentionDays = 30, onSettings, onEnableLimits = onSettings, plan = UNKNOWN, onOpenSession }: Props) {
  const perToken = plan.perToken;
  // $ only with an API key or when asked for (Settings → Show API-equivalent cost); else shares of usage and limits
  const showCost = plan.showCost;
  // the DB only holds what retention keeps: never claim a longer window than that
  const span = Math.min(30, retentionDays);
  const [r, setR] = useState<UsageReport | null>(null);
  useTick(1000);
  const [failed, setFailed] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    let on = true;
    const go = () => void load(span).then(x => { if (on) { setR(x); setFailed(false); } }, () => { if (on) setFailed(true); });
    go(); const t = setInterval(go, 15_000); return () => { on = false; clearInterval(t); };
  }, [load, span, retry]);
  if (!r) return failed
    ? <div className="sub" role="alert" style={{ padding: 20 }}>Could not load usage. <button type="button" className="btn" onClick={() => setRetry(n => n + 1)}>Retry</button></div>
    : <div className="sub" style={{ padding: 20 }}>Loading…</div>;
  const label = plan.cost.long;
  const tokTotal = (m: UsageReport['tokenMix']) => m.input + m.output + m.cacheWrite + m.cacheRead;
  // a window the dashboard does not keep is never shown, and the same window is never shown twice
  const tiles: [string, UsageReport['totals']['today']][] = [['Today', r.totals.today], ...(span > 7 ? [['7 days', r.totals.d7] as [string, UsageReport['totals']['today']]] : []), ...(span > 1 ? [[`${span} days`, r.totals.d30] as [string, UsageReport['totals']['today']]] : [])];
  // a ranking without $: each row's share of the period's usage (the same cost-weighted share, never shown as $)
  const periodTotal = r.totals.d30.costUsd;
  const shareRows = (rows: Row[]): Row[] => { const t = periodTotal > 0 ? periodTotal : rows.reduce((a, x) => a + x[1], 0) || 1; return rows.map(([a, v, tag, tip]) => [a, (v / t) * 100, tag, tip] as Row); };
  const pct1 = (v: number) => (v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`);
  const money = (rows: Row[]) => (showCost ? { rows, fmt: usd, full: periodTotal > 0 ? periodTotal : undefined } : { rows: shareRows(rows), fmt: pct1, full: 100 });
  const exportCsv = () => download('agents-view-usage.csv', 'day,input,output,cache_write,cache_read,cost_usd\n' + r.byDay.map(d => [d.day, d.input, d.output, d.cacheWrite, d.cacheRead, d.costUsd.toFixed(4)].map(csvCell).join(',')).join('\n'), 'text/csv');
  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h1>Usage</h1><div className="psub">{span === 1 ? 'today' : `last ${span} days`}{span < 30 ? ` (history is kept ${span === 1 ? '1 day' : `${span} days`} — change in ⚙ Settings)` : ''}{showCost ? <> · $ = {label}, priced per model from Claude Code's own price table (incl. 1-hour cache writes)</> : <> · % = share of usage: each part of the work weighted by API prices</>}</div>
          <div className="psub usage-note">{!showCost
            ? <>What you use is your plan's limits; lists show shares of usage; for dollars at API prices, turn on <i>Show API-equivalent cost</i> in ⚙ Settings.</>
            : perToken
            ? <>With an API key these dollars are charged. The exact bill is in the Anthropic Console (Usage / Cost); Claude Code's <code>/cost</code> runs about 5–15% higher than here, because background calls (titles, summaries, auto-mode checks) are not written to transcripts.</>
            : <>On a subscription this is not a bill: it is what the same work would cost through the API. What you really use is your plan's limits — {limits?.fiveHour || limits?.sevenDay ? 'shown in Analysis.' : <>{onEnableLimits ? <button className="linkbtn" onClick={onEnableLimits}>enable limits</button> : 'enable limits in Settings → Connections'} to see it here.</>} Claude Code's <code>/cost</code> runs about 5–15% higher than here (background calls are not written to transcripts).</>}</div></div>
        <span className="uexp">{/* the two exports stay together */}<button className="btn" onClick={exportCsv}>⬇ Export CSV</button><button className="btn" onClick={() => download('agents-view-usage.json', JSON.stringify(r, null, 2), 'application/json')}>⬇ Export JSON</button></span></div>
      <div className="ugrid">
        <div className={`card ktiles n${tiles.length + 1}`} style={{ gridColumn: 'span 12' }}>
          {tiles.map(([h, t]) => <div key={h}><h3 aria-level={2}>{h}</h3>{showCost
            ? <><div className="big mono">{usd(t.costUsd)}</div><div className="sub tokline" title="New tokens: input + output + cache writes. Cache reads are the conversation re-read on every turn — usually most of the cost."><span className="qn">{ktok(t.tokens)}</span> new tokens{t.cacheRead ? <><br />+ <span className="qn">{ktok(t.cacheRead)}</span> cache reads</> : null}</div></>
            : <><div className="big mono" title="New tokens: input + output + cache writes">{ktok(t.tokens)}</div><div className="sub tokline" title="Cache reads are the conversation re-read on every turn — usually most of the usage.">new tokens{t.cacheRead ? <><br />+ <span className="qn">{ktok(t.cacheRead)}</span> cache reads</> : null}</div></>}</div>)}
          {!showCost && limits?.sevenDay ? <div title="Your plan's weekly limit, from Claude Code — Analysis has every limit and the forecast"><h3 aria-level={2}>Weekly limit</h3>{limits.sevenDay.resetsAt > Date.now()
            ? <><div className="big mono">{pctShown(limits.sevenDay.usedPct)}% used</div><div className="sub">{resetLabel(limits.sevenDay.resetsAt, true)}</div></>
            : <><div className="big mono">reset</div><div className="sub">waiting for a new reading from Claude Code</div></>}</div>
          : !showCost ? <div title="Cache reads: the conversation re-read on every turn. Cheap per token, but most of the volume."><h3 aria-level={2}>Cache reads</h3><div className="big mono">{((r.tokenMix.cacheRead / Math.max(1, tokTotal(r.tokenMix))) * 100).toFixed(1)}%</div><div className="sub">of token volume ({span === 1 ? 'today' : `${span} days`})</div></div>
          : <div title={`What the cache reads would have cost as fresh input at API prices, minus the extra paid to write the cache.${perToken ? ' With an API key this is money you did not pay.' : ' Not money you saved on a plan.'}`}><h3 aria-level={2}>Caching avoided</h3>{r.cacheSavedUsd > 0
            ? <><div className="big mono" style={{ color: 'var(--ok-ink)' }}>{usd(r.cacheSavedUsd)}</div><div className="sub">at API prices · {((r.tokenMix.cacheRead / Math.max(1, tokTotal(r.tokenMix))) * 100).toFixed(1)}% of all tokens were cache reads</div></>
            : <><div className="big mono">{r.cacheSavedUsd < 0 ? `−${usd(-r.cacheSavedUsd)}` : usd(0)}</div><div className="sub">caching cost more than it saved at API prices</div></>}</div>}
        </div>
        <div className="card plansum" style={{ gridColumn: 'span 12' }}>
          <div className="planrow">{plan.label && <span className="pl-n">★ {plan.label}{perToken ? ' · billed per token' : plan.priceText ? ` · ${plan.priceText}` : ''}</span>}
            {/* the plan's limits in one line; the bars, warnings and forecast are in Analysis → Plan & limits */}
            {perToken ? null : limits?.fiveHour || limits?.sevenDay
              ? <span className="ps-lims">{([['fiveHour', 'Session'], ['sevenDay', 'Week']] as const).map(([k, name]) => { const w = limits[k]; if (!w) return null; const tip = showCost ? pctCostTip(r.windowCost?.[k], w.usedPct) : undefined;
                  return <span key={k} className="ps-lim" {...(tip ? { title: tip, tabIndex: 0 } : {})}>{name} <b className="mono">{w.resetsAt > Date.now() ? `${pctShown(w.usedPct)}%` : 'reset' /* past its reset: as the header says */}</b></span>; })}</span>
              : <span className="sub">Limits not set up</span>}
            {!perToken && <a className="ps-link" href="#/analysis">{limits?.fiveHour || limits?.sevenDay ? 'Limits & forecast' : 'Set up'} in Analysis →</a>}
            {onSettings && <button className="planchg" onClick={onSettings} title="Pick your plan in Settings">Change plan</button>}</div>
          {(() => { const v = perToken || !showCost ? null : valueLine(r.totals.d30.costUsd, plan.price, Math.min(30, retentionDays), plan.perSeat); return v ? <div className="sub valueline">{v}</div> : null; })()}
          {showCost && <div className="lim" title={perToken ? 'A daily target for real spend (billed per token). Today is the sum of all sessions.' : 'A daily target in API-equivalent dollars — on a plan this is not a bill and does not change your limits.'}><span>My daily budget</span>
            {budget ? <div className={`lbar ${r.totals.today.costUsd > budget ? 'hot' : ''}`}><div style={{ width: `${Math.min(100, (r.totals.today.costUsd / budget) * 100)}%` }} /></div> : <div className="sub">not set</div>}
            <span className="mono sub">{usd(r.totals.today.costUsd)} / $<BudgetBox budget={budget} onBudget={onBudget} /></span></div>}
        </div>
        <div className="card" style={{ gridColumn: 'span 12' }}><Stacked days={r.byDay} span={span} share={!showCost} title={showCost ? <h3 aria-level={2}>Cost by day</h3> : <h3 aria-level={2}>Usage by day <small>each day's share of the period's usage</small></h3>} /></div>
        {r.byTask && <div className="card" style={{ gridColumn: 'span 12' }}><h3 aria-level={2}>By task <small>{showCost ? '$' : 'share of usage'} by ticket id in the session name or branch, else the git branch, else the project folder</small></h3><TaskCost byTask={r.byTask} span={span} onOpenSession={onOpenSession} showCost={showCost} /></div>}
        <div className="card" style={{ gridColumn: 'span 6' }}><h3 aria-level={2}>Top projects <small>{showCost ? '$' : 'share of usage'}</small></h3><HBars {...money(r.byProject.map(projectRow))} stacked /></div>
        <div className="card" style={{ gridColumn: 'span 6' }}><h3 aria-level={2}>Top sessions <small>{showCost ? '$' : 'share of usage'}</small></h3><HBars {...money((() => { const tags = dupTags(r.bySession); return r.bySession.map(s => [s.name, s.costUsd, tags.get(s.id)] as Row); })())} stacked /></div>
        <div className="card" style={{ gridColumn: 'span 6' }}><h3 aria-level={2}>Most used tools <small>by calls</small></h3><HBars rows={r.topTools.map(toolRow)} fmt={v => v.toLocaleString()} /></div>
        <div className="card" style={{ gridColumn: 'span 6' }}><h3 aria-level={2}>Token mix ({span}d) <small>{showCost ? '$' : 'share of usage'} · tokens in the tooltip</small></h3>
          {(() => {
            // the bars use the text's measure: each type's share of usage (weighted by API prices; $ when shown); tokens in the tooltip
            const c = r.costByType, mix = r.tokenMix, keys = [['output', 'output'], ['cache write', 'cacheWrite'], ['cache read', 'cacheRead'], ['input', 'input']] as const;
            const colors = { output: COL.output, 'cache write': COL.cacheWrite, 'cache read': COL.cacheRead, input: COL.input };
            // biggest first, like the other rankings (a steady tie order: the list above)
            const big = (rows: Row[]) => rows.map((x, i) => [x, i] as const).sort((a, b) => (b[0][1] as number) - (a[0][1] as number) || a[1] - b[1]).map(([x]) => x);
            if (!c) return <HBars rows={big(keys.map(([n, k]) => [n, mix[k]] as Row))} fmt={ktok} colors={colors} />;
            const t = c.input + c.output + c.cacheWrite + c.cacheRead || 1;
            return <HBars rows={big(keys.map(([n, k]) => [n, showCost ? c[k] : (c[k] / t) * 100, undefined, `${n} · ${ktok(mix[k])} tokens`] as Row))} fmt={showCost ? usd : pct1} full={showCost ? t : 100} colors={colors} />;
          })()}
          <div className="sub" style={{ marginTop: 8 }}>{(() => { const c = r.costByType; if (!c) return null; const t = c.input + c.output + c.cacheWrite + c.cacheRead || 1; const pc = (v: number) => pct1((v / t) * 100).replace('%', '');
              if (!showCost) return `Cache reads are ${pc(c.cacheRead)}% of usage (weighted by API prices), cache writes ${pc(c.cacheWrite)}%, output ${pc(c.output)}%, input ${pc(c.input)}%. A cache read is cheap per token, but every turn re-reads the whole conversation.`;
              return `Cache reads are ${pc(c.cacheRead)}% of the cost (${usd(c.cacheRead)}), cache writes ${pc(c.cacheWrite)}%, output ${pc(c.output)}%, input ${pc(c.input)}%. A cache read is cheap per token, but every turn re-reads the whole conversation.`; })()}</div></div>
      </div>
    </>
  );
}

/** the daily budget on the plan line: follows a budget set elsewhere (Settings), saves only a change, explains a typo */
function BudgetBox({ budget, onBudget }: { budget: number | null; onBudget: (v: number | null) => void }) {
  const [text, setText] = useState(budget?.toString() ?? '');
  const [err, setErr] = useState('');
  // follow a budget changed elsewhere while rendering (an effect ran after mount too, and wiped what was typed in the first frame)
  const [seen, setSeen] = useState(budget);
  if (budget !== seen) { setSeen(budget); setText(budget?.toString() ?? ''); setErr(''); }
  const commit = () => {
    const b = parseBudget(text);
    if (!b.ok) { setErr(b.error); return; }
    setErr('');
    if (b.value !== budget) onBudget(b.value);
  };
  return <>
    <input aria-label="Daily budget" value={text} placeholder="—" inputMode="decimal" aria-invalid={!!err} onChange={e => { setText(e.target.value); setErr(''); }} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} style={{ width: 52, background: 'var(--panel2)', border: `1px solid ${err ? 'var(--bad)' : 'var(--line)'}`, color: 'var(--txt)', borderRadius: 4, padding: '1px 4px', font: 'inherit' }} />
    {err && <small className="bad" role="alert"> {err}</small>}
  </>;
}
