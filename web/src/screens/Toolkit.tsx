import { Fragment, useEffect, useState } from 'react';
import { agoShort, fmtDay, fmtWhen, tierName, usd, duration } from '../format';
import { planDisplay, type PlanDisplay } from '../plan';
import { STATUS_MEANING, humanTool, statusNote, summaryOf, cleanMcpError } from './mcpText';
import { useTick } from '../useTick';
import { PLANS, detectPlan, type ModelAccess } from '@av/shared';
import { prettySkill } from '../components/ToolChips';
import '../styles/toolkit.css';
import type { Tip } from '@av/shared';
import { TipCard } from '../components/TipCard';
import type { TipHandlers } from '../tipHandlers';

type McpRow = { name: string; source: string; type: string | null; status: string; calls: number; errors: number; denied?: number; statusError?: string; p50ms: number | null; sessions: number; lastUsed: number | null; statusAt: number | null; tools?: { name: string; calls: number }[]; instructions?: string; failures?: { sessionId: string; project: string | null; at: number; error: string | null }[] };
export interface ToolkitData { mcp: McpRow[]; skillsUsed: { name: string; n: number; sessions: number; last: number }[]; skillsAvailable: string[]; plugins: { name: string; version: string | null; enabled?: boolean }[]; hooks: { name: string; n: number; fail: number; avgMs: number }[]; hooksConfigured?: string[]; agentTypes: string[]; effort: [string, number][]; speed: [string, number][]; skillInfo?: Record<string, string> }
export interface AccountData { plan: { tier: string | null; seat: string | null; since: string | null } | null; models: { id: string; label: string; description: string; access: string; /** what the plan in force allows (server: modelAccess) */ planAccess?: ModelAccess; inUse: boolean; requests: number; costUsd: number; share: number; lastUsed: number | null; prices: { input: number; output: number; cacheRead: number } | null; fast: { input: number; output: number } | null }[]; lifetime: { totalSessions: number | null; totalMessages: number | null; firstSession: string | null; asOf?: string | null } | null; hourCounts: Record<string, number> }

/** The Access column: what the plan in force allows for a model (planAccess), else what the account lists. */
function accessText(planAccess: ModelAccess | undefined, access: string, perToken: boolean): string {
  switch (planAccess) {
    case 'included': return perToken ? 'per token' : 'your plan';
    case 'credits': return 'usage credits';
    case 'premiumSeat': return 'premium seat only';
    case 'restricted': return 'verified organisations only';
    case 'none': return 'not on your plan';
    // a model id the dashboard does not know (seen in your usage): say so rather than guess its access
    case 'unknown': return access === 'used' ? 'unknown model' : access === 'plan' ? (perToken ? 'your account' : 'your plan') : access;
    default: return access === 'plan' ? (perToken ? 'your account' : 'your plan') : access;
  }
}

/** 'Not loaded' covers every state where recent sessions did not get the server's tools */
const NOT_LOADED = ['configured', 'pending', 'disconnected'];
/** Claude Code's /mcp words for a status */
const stLabel = (s: string) => (s === 'configured' || s === 'pending' || s === 'disconnected' ? 'not loaded' : s === 'needs auth' ? 'needs authentication' : s);
const stCls = (s: string) => s === 'connected' ? 'st-connected' : s === 'failed' ? 'st-failed' : s === 'needs auth' ? 'st-needs' : s === 'pending' ? 'st-pending' : 'st-configured';
const pretty = (n: string) => n.replace(/^claude_ai_/, 'claude.ai · ').replace(/^plugin_([^_]+)_/, 'plugin $1 · ').replace(/_/g, ' ');
// minutes, not seconds: the page re-reads the clock every 30 s, not every second
const agoTs = (t: number | null) => (t ? agoShort(Date.now() - t) : '—');
const ms = (v: number | null) => (v == null ? '—' : v >= 1000 ? (v / 1000).toFixed(1) + 's' : Math.round(v) + 'ms');

/** The last scan, kept for the next visit: the page opens at once and refreshes in the background. */
let lastScan: { tk: ToolkitData | null; ac: AccountData | null; at: number } = { tk: null, ac: null, at: 0 };
/** "1.4.0-beta.20261201+sha.abc" → "1.4.0": the semver part of a version (the whole one is in the tooltip) */
const shortVersion = (v?: string | null): string => (v ? /^v?\d+\.\d+(?:\.\d+)?/.exec(v)?.[0] ?? (v.length > 12 ? `${v.slice(0, 11)}…` : v) : '');
export const forgetToolkitScan = () => { lastScan = { tk: null, ac: null, at: 0 }; };

/** plan: the plan in force as every screen shows it (left out: the one the account reports); retentionDays: how long the dashboard keeps usage (the models' cost window);
 *  onOpenSession: opens a session (a failing server links to the sessions where it failed) — left out, only the resume command is shown. */
/** what each MCP filter shows (the status meanings, on hover) */
const FILTER_MEANING: Record<string, string | undefined> = {
  all: 'Every MCP server seen in the last 30 days',
  connected: STATUS_MEANING.connected,
  problems: `${STATUS_MEANING.failed} Or: ${STATUS_MEANING['needs auth']}`,
  available: STATUS_MEANING.available,
  configured: STATUS_MEANING.configured,
};

const CLOUD = 40;

export function Toolkit({ loadToolkit, loadAccount, plan, retentionDays = 30, onOpenSession, tips, tipHandlers }: { loadToolkit: () => Promise<ToolkitData>; loadAccount: () => Promise<AccountData>; plan?: PlanDisplay; retentionDays?: number; onOpenSession?: (id: string) => void;
  /** smart tips: plugin recommendations and the installed things you never use */ tips?: Tip[]; tipHandlers?: TipHandlers }) {
  const [err, setErr] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tk, setTk] = useState<ToolkitData | null>(lastScan.tk);
  const [ac, setAc] = useState<AccountData | null>(lastScan.ac);
  const [f, setF] = useState('all');
  const [openMcp, setOpenMcp] = useState<string | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const [allSkills, setAllSkills] = useState(false);
  const [updated, setUpdated] = useState(lastScan.at);
  useEffect(() => { const go = () => { setErr(''); void loadToolkit().then(x => { setTk(x); setUpdated(Date.now()); lastScan = { ...lastScan, tk: x, at: Date.now() }; }).catch(e => setErr(String(e?.message ?? e))); void loadAccount().then(a => { setAc(a); lastScan = { ...lastScan, ac: a }; }).catch(e => setErr(String(e?.message ?? e))); }; go(); const t = setInterval(go, 60_000); return () => clearInterval(t); }, [loadToolkit, loadAccount, attempt]);
  const now = useTick(30_000);
  if (!tk || !ac) return (
    <div aria-busy={!err}>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h1>Extensions</h1><div className="psub" style={{ maxWidth: 'none' }}>{err ? <>Could not scan your Claude Code sessions ({err}). <button className="btn tiny" onClick={() => setAttempt(n => n + 1)}>Retry</button></> : 'Scanning your Claude Code sessions…'}</div></div></div>
      <div className="ugrid">
        <div className="card skel" style={{ gridColumn: 'span 12', height: 92 }} />
        <div className="card skel" style={{ gridColumn: 'span 4', height: 214 }} />
        <div className="card skel" style={{ gridColumn: 'span 8', height: 214 }} />
        <div className="card skel" style={{ gridColumn: 'span 12', height: 130 }} />
        <div className="card skel" style={{ gridColumn: 'span 12', height: 320 }} />
      </div>
    </div>);
  const cnt = (s: string) => tk.mcp.filter(m => m.status === s).length;
  const errs = tk.mcp.reduce((a, m) => a + m.errors, 0), denied = tk.mcp.reduce((a, m) => a + (m.denied ?? 0), 0);
  const avail = new Set(tk.skillsAvailable);
  const usedAvail = tk.skillsUsed.filter(s => avail.has(s.name)).length;
  const unused = tk.skillsAvailable.length - usedAvail;
  const plugOn = tk.plugins.filter(p => p.enabled !== false).length;
  // hook events set up in settings.json whose runs Claude Code does not write to transcripts
  const silentHooks = (tk.hooksConfigured ?? []).filter(e => !tk.hooks.some(h => h.name.split(':')[0] === e));
  const keep = Math.min(30, Math.max(1, retentionDays));
  const anyFast = ac.models.some(m => m.fast);
  const detectedId = detectPlan(ac.plan?.tier ?? null, ac.plan?.seat ?? null);
  const detected = PLANS.find(p => p.id === detectedId)?.label ?? 'API key';
  // no plan passed in: the one the account reports (a Team / Enterprise seat wins over its tier, as everywhere else)
  const pd = plan ?? planDisplay({ plan: null, planPriceUsd: null }, detectedId);
  const planLabel = pd.label ?? detected;
  // $ per model (and the API price list) only when costs are shown: on a plan the share of usage says who spends
  const $ = pd.showCost;
  const acctBits = [ac.plan?.seat ? `${tierName(ac.plan.seat)} seat` : null, ac.plan?.tier ? `${tierName(ac.plan.tier)} limits` : null].filter(Boolean).join(' · ');
  const planSub = [pd.perToken ? 'billed per token' : pd.priceText,
    plan ? (planLabel === detected ? `matches your account${acctBits ? ` · ${acctBits}` : ''}` : `account reports ${detected}${acctBits ? ` (${acctBits})` : ''}`) : acctBits || null,
    ac.plan?.since ? `since ${fmtDay(ac.plan.since)}` : null].filter(Boolean).join(' · ');
  const asOf = ac.lifetime?.asOf ? `as of ${fmtDay(ac.lifetime.asOf)}` : null;
  const notLoaded = tk.mcp.filter(m => NOT_LOADED.includes(m.status)).length;
  const rows = tk.mcp.filter(m => f === 'all' || (f === 'problems' ? ['failed', 'needs auth'].includes(m.status) : f === 'configured' ? NOT_LOADED.includes(m.status) : m.status === f));
  const used = new Set(tk.skillsUsed.map(s => s.name));
  // the cloud never scrolls inside the page: the used ones (and the picked one) plus the first others up to CLOUD, then "Show all N"
  const cloudSkills = (() => {
    if (allSkills || tk.skillsAvailable.length <= CLOUD) return tk.skillsAvailable;
    const keep = new Set(tk.skillsAvailable.filter(n => used.has(n) || n === skill));
    for (const n of tk.skillsAvailable) { if (keep.size >= CLOUD) break; keep.add(n); }
    return tk.skillsAvailable.filter(n => keep.has(n));
  })();
  const cloudHidden = tk.skillsAvailable.length - cloudSkills.length;
  const hmax = Math.max(1, ...Object.values(ac.hourCounts));
  const hourOf = (h: number) => ac.hourCounts[h] ?? ac.hourCounts[String(h)] ?? 0;
  const busiest = Array.from({ length: 24 }, (_, h) => h).reduce((a, h) => (hourOf(h) > hourOf(a) ? h : a), 0);
  const hoursLabel = `Sessions started by hour of day, lifetime: busiest ${String(busiest).padStart(2, '0')}:00 (${hourOf(busiest)})`;
  const HB = ({ rows: r, fmt }: { rows: [string, number][]; fmt: (v: number) => string }) => { const mx = Math.max(1, ...r.map(x => x[1])); return <>{r.map(([t, v]) => <div key={t} className="hb"><span className="t" title={t}><span className="tn">{t}</span></span><div className="b"><div style={{ width: `${(v / mx) * 100}%` }} /></div><span className="v mono">{fmt(v)}</span></div>)}</>; };
  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h1>Extensions</h1><div className="psub" style={{ maxWidth: 'none' }}>Plan, models, MCP servers, skills, plugins, hooks & agents your Claude Code sessions use · last 30 days · <span className={`nowrap${now - updated < 2500 ? ' fresh' : ''}`}>updated {agoShort(now - updated)}</span>{err && <span className="tk-stale"> · refresh failed ({err}) — showing the last scan <button className="btn tiny" onClick={() => setAttempt(n => n + 1)}>Retry</button></span>}</div></div></div>
      {tipHandlers && <ToolkitTips tips={tips} h={tipHandlers} />}
      <div className="ugrid">
        <div className="card ktiles" style={{ gridColumn: 'span 12', display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 10 }}>
          <div><h3>MCP connected</h3><div className="big mono" style={{ color: 'var(--ok-ink)' }}>{cnt('connected')}</div></div>
          <div><h3>MCP failed</h3><div className="big mono" style={{ color: cnt('failed') ? 'var(--err)' : undefined }}>{cnt('failed')}</div></div>
          <div><h3 title="MCP servers that ask you to sign in (authenticate) again">MCP needs sign-in</h3><div className="big mono" style={{ color: cnt('needs auth') ? 'var(--wait)' : undefined }}>{cnt('needs auth')}</div></div>
          <div><h3>MCP available</h3><div className="big mono" title="Connectors and plugin servers that were never connected">{cnt('available')}</div>{notLoaded > 0 && <div className="sub" title="Configured, but no session loaded them in 30 days">+{notLoaded} not loaded</div>}</div>
          <div><h3>MCP calls</h3><div className="big mono">{tk.mcp.reduce((a, m) => a + m.calls, 0).toLocaleString()}</div><div className="sub" title="Errors: the server or tool failed. Denied: stopped by a permission rule, auto mode or by you — not the server's fault.">{errs} errors{denied ? ` · ${denied} denied` : ''}</div></div>
          <div><h3>Skills used</h3><div className="big mono">{tk.skillsAvailable.length ? <>{usedAvail}<span className="unit"> / {tk.skillsAvailable.length}</span></> : tk.skillsUsed.length /* no skill list found: just what was used */}</div></div>
          <div><h3>Plugins</h3><div className="big mono">{plugOn}</div><div className="sub">enabled, of {tk.plugins.length} installed</div></div>
        </div>
        <div className="card" style={{ gridColumn: 'span 4' }}><h3>Plan</h3>
          <div className="big">{planLabel}</div>{planSub && <div className="sub">{planSub}</div>}
          {ac.lifetime && <div className="sub" style={{ marginTop: 10 }}>Lifetime in Claude Code: <b className="qn">{ac.lifetime.totalSessions ?? '—'}</b> sessions · <b className="qn">{ac.lifetime.totalMessages == null ? '—' : ac.lifetime.totalMessages.toLocaleString()}</b> messages{ac.lifetime.firstSession ? ` · first ${fmtDay(ac.lifetime.firstSession)}` : ''}{asOf ? ` · ${asOf}` : ''}</div>}
          <h3 style={{ marginTop: 16 }}>Effort & speed <small>requests · 30 days</small></h3>
          <div className="chips">{!tk.effort.length && !tk.speed.length && <span className="sub">No effort or fast-mode settings recorded in 30 days</span>}{tk.effort.map(([k, n]) => <span key={'e' + k} className="chip">effort {k} · {n.toLocaleString()}</span>)}{tk.speed.map(([k, n]) => <span key={'s' + k} className="chip">speed {k} · {n.toLocaleString()}</span>)}</div></div>
        <div className="card flush" style={{ gridColumn: 'span 8', padding: 0, overflowX: 'auto' }}><h3 style={{ padding: '16px 16px 0' }}>Models — access & usage <small>{$ ? '$/MTok from Claude Code · ' : ''}usage over the last {keep === 1 ? 'day' : `${keep} days`}</small></h3>
          <table className="tbl"><thead><tr><th>Model</th><th>Access</th>{$ && <><th className="num">In</th><th className="num">Out</th><th className="num">Cache read</th></>}{$ && anyFast && <th className="num">Fast in/out</th>}<th className="num">Requests</th>{$ && <th className="num" title={[pd.perToken ? null : 'API-equivalent $ — what these tokens would cost at API prices, not a bill on your plan', keep < 30 ? `The dashboard keeps ${keep === 1 ? '1 day' : `${keep} days`} of usage (Settings → retention)` : null].filter(Boolean).join('. ') || undefined}>Cost {keep}d</th>}<th className="num" title={$ ? 'Share of the cost' : 'Share of usage: each model’s part of the API-equivalent cost, never shown as $'}>Share of usage</th><th>Last used</th></tr></thead>
            <tbody>{ac.models.map(m => <tr key={m.id}><td><b style={{ fontWeight: 500 }}>{m.label}</b> <span className="sub mono">{m.id}</span><div className="sub">{m.description}</div></td>
              <td>{(() => { const off = m.planAccess === 'none' || m.planAccess === 'restricted';
                return <>{(m.inUse || !off) && <span className={`pill ${m.inUse ? 'st-connected' : 'st-configured'}`}><i />{m.inUse ? 'in use' : 'available'}</span>} <span className="src">{accessText(m.planAccess, m.access, pd.perToken)}</span></>; })()}</td>
              {$ && <><td className="num">{m.prices ? '$' + m.prices.input : '—'}</td><td className="num">{m.prices ? '$' + m.prices.output : '—'}</td><td className="num">{m.prices ? '$' + m.prices.cacheRead : '—'}</td></>}
              {$ && anyFast && <td className="num">{m.fast ? `$${m.fast.input} / $${m.fast.output}` : '—'}</td>}<td className="num">{m.requests ? m.requests.toLocaleString() : '—'}</td>{$ && <td className="num">{m.inUse ? usd(m.costUsd) : '—'}</td>}
              <td className="num">{m.inUse ? (m.share * 100).toFixed(1) + '%' : '—'}</td><td className="when" title={m.lastUsed ? fmtWhen(m.lastUsed, Date.now(), true) : undefined}>{agoTs(m.lastUsed)}</td></tr>)}</tbody></table></div>
        <div className="card" style={{ gridColumn: 'span 12' }}><h3>When you work <small>sessions started by hour of day, lifetime (Claude Code's own stats{asOf ? `, ${asOf}` : ''})</small></h3>
          {!Object.values(ac.hourCounts).some(v => v > 0) ? <div className="sub tk-empty">No hour data yet — Claude Code fills it in its own stats (stats-cache.json) after a day of use.</div> : <>
          <div role="img" aria-label={hoursLabel} style={{ display: 'grid', gridTemplateColumns: 'repeat(24,1fr)', gap: 4, alignItems: 'end', height: 90 }}>{Array.from({ length: 24 }, (_, h) => { const v = ac.hourCounts[h] ?? ac.hourCounts[String(h)] ?? 0; return <div key={h} title={`${h}:00 — ${v} session${v === 1 ? '' : 's'} started`} style={{ height: Math.max(3, (v / hmax) * 80), borderRadius: 3, background: `color-mix(in srgb,var(--c-out) ${20 + (v / hmax) * 80}%,var(--panel2))` }} />; })}</div>
          <div className="tk-hours" style={{ display: 'grid', gridTemplateColumns: 'repeat(24,1fr)', gap: 4, marginTop: 4 }}>{Array.from({ length: 24 }, (_, h) => <span key={h}>{h % 3 === 0 ? h : ''}</span>)}</div></>}</div>
        <div className="card flush tk-mcpcard" style={{ gridColumn: 'span 12', padding: 0, overflowX: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 16px 8px' }}><h3 style={{ margin: 0 }} title="Status is what your sessions recorded at start and on change — not a live ping. Errors: calls the server or tool failed; denied: stopped by a permission rule, auto mode or by you.">MCP servers</h3><a className="linkbtn tk-manage" href="#/claude-code/mcp">Add or remove servers →</a>
            <div className="seg" role="radiogroup" aria-label="MCP filter" style={{ marginLeft: 'auto' }}>{([['all', 'All', tk.mcp.length], ['connected', 'Connected', cnt('connected')], ['problems', 'Problems', cnt('failed') + cnt('needs auth')], ['available', 'Available', cnt('available')], ['configured', 'Not loaded', notLoaded]] as [string, string, number][]).map(([k, l, n]) =>
              <button key={k} role="radio" aria-checked={f === k} className={f === k ? 'on' : ''} title={FILTER_MEANING[k]} onClick={() => setF(k)}>{l} <span className="mono" style={{ color: 'var(--dim)' }}>{n}</span></button>)}</div></div>
          <table className="tbl tk-mcp"><thead><tr><th>Status</th><th>Server</th><th>Source</th><th>Transport</th><th className="num">Calls</th><th className="num" title="The server or tool failed. Calls stopped by a permission rule, auto mode or by you are counted as denied, not as errors.">Errors</th><th className="num" title="Median time from call to result. Calls that waited for you to click Allow are left out.">p50 latency</th><th className="num">Sessions</th><th>Last used</th><th>Status as of</th></tr></thead>
            <tbody>{rows.map(m => <Fragment key={m.name}><tr className="r" role="button" tabIndex={0} aria-expanded={openMcp === m.name} aria-label={`${pretty(m.name)} — ${stLabel(m.status)}`} onClick={() => setOpenMcp(openMcp === m.name ? null : m.name)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenMcp(openMcp === m.name ? null : m.name); } }}><td><span className={`pill ${stCls(m.status)}`} title={STATUS_MEANING[m.status]}><i />{stLabel(m.status)}</span></td><td><b style={{ fontWeight: 500 }}>{pretty(m.name)}</b></td><td>{m.source && m.source !== 'unknown' ? <span className="src">{m.source}</span> : <span className="sub">—</span>}</td><td className="mono">{m.type ?? '—'}</td>
              <td className="num">{m.calls.toLocaleString()}</td><ErrCell m={m} />
              <td className="num">{ms(m.p50ms)}</td><td className="num">{m.sessions || '—'}</td><td className="when" title={m.lastUsed ? fmtWhen(m.lastUsed, Date.now(), true) : undefined}>{agoTs(m.lastUsed)}</td><td className="when" title={m.statusAt ? fmtWhen(m.statusAt, Date.now(), true) : undefined}>{agoTs(m.statusAt)}</td></tr>
              {openMcp === m.name && <tr className="mcpdet"><td colSpan={10}><McpDetail m={m} onOpenSession={onOpenSession} /></td></tr>}</Fragment>)}
              {!rows.length && <tr><td colSpan={10} className="sub tk-empty">{tk.mcp.length ? 'Nothing here — no server is in this group.' : 'No MCP servers seen in the last 30 days. Add one in Claude Code → MCP servers, or connect one in claude.ai → Settings → Connectors.'}</td></tr>}</tbody></table>
        </div>
        <div className="card" style={{ gridColumn: 'span 5' }}><h3>Skills used <small>invocations</small></h3>{tk.skillsUsed.length ? <HB rows={tk.skillsUsed.map(s => [prettySkill(s.name), s.n])} fmt={v => String(v)} /> : <div className="sub">No skills used in 30 days</div>}
          {tk.skillsAvailable.length > 0 && <div className="sub" style={{ marginTop: 8 }}>{unused} available skill{unused === 1 ? '' : 's'} not used in 30 days</div>}</div>
        <div className="card" style={{ gridColumn: 'span 7' }}><h3>All available skills {tk.skillsAvailable.length > 0 && <small>highlighted = used</small>}<a className="linkbtn tk-manage" href="#/claude-code/defs/skill">Create or edit skills →</a></h3>{!tk.skillsAvailable.length && <div className="sub">No skills found in ~/.claude/skills or in plugins</div>}<div className="chips skillcloud">{cloudSkills.map(n => <button key={n} type="button" aria-pressed={skill === n} className={`chip ${used.has(n) ? 'used' : ''} ${skill === n ? 'sel' : ''}`} onClick={() => setSkill(skill === n ? null : n)}>{prettySkill(n)}</button>)}</div>{cloudHidden > 0 ? <button type="button" className="linkbtn sk-more" aria-expanded={false} onClick={() => setAllSkills(true)}>Show all {tk.skillsAvailable.length}</button> : allSkills && tk.skillsAvailable.length > CLOUD && <button type="button" className="linkbtn sk-more" aria-expanded onClick={() => setAllSkills(false)}>Show fewer</button>}
          {skill && <div className="skilldet"><b>{prettySkill(skill)}</b><p>{tk.skillInfo?.[skill] ?? 'No description recorded.'}</p><small>How to use: type <code>/{skill}</code> in Claude Code, or just describe the task — Claude loads the skill when it fits.{used.has(skill) ? ` Used ${tk.skillsUsed.find(x => x.name === skill)?.n ?? 0}× in 30 days.` : ' Not used in the last 30 days.'}</small></div>}<div></div></div>
        <div className="card" style={{ gridColumn: 'span 4' }}><h3>Plugins <small>{plugOn} enabled · {tk.plugins.length} installed</small><a className="linkbtn tk-manage" href="#/claude-code/plugins">Install or manage →</a></h3>{!tk.plugins.length && <div className="sub">No plugins installed yet.</div>}{tk.plugins.map(p => <div key={p.name} className={`hb tk-plug${p.enabled === false ? ' tk-off' : ''}`}><span className="t"><span className="tk-pn">{p.name.split('@')[0]}{p.enabled === false && <span className="tk-tag" title="Installed but turned off in settings.json (enabledPlugins)">off</span>}</span>{p.name.includes('@') && <span className="sub tk-mk" title={p.name}>@{p.name.split('@')[1]}</span>}</span><span className="v mono" title={p.version ?? undefined}>{shortVersion(p.version)}</span></div>)}</div>
        <div className="card" style={{ gridColumn: 'span 4' }}><h3>Hooks <small>runs · failures · avg · 30 days</small></h3>{tk.hooks.length ? tk.hooks.map(h => <div key={h.name} className="hb tk-hook"><span className="t mono">{h.name}</span><span className="v mono">{h.n}</span><span className="v mono" style={{ color: h.fail ? 'var(--err)' : 'var(--dim)' }}>{h.fail}</span><span className="v mono">{h.avgMs < 1000 ? `${Math.round(h.avgMs)} ms` : duration(h.avgMs)}</span></div>) : <div className="sub">No hook runs recorded</div>}
          <div className="sub tk-note">Claude Code records only SessionStart hook runs in transcripts (plus errors from other hooks).{silentHooks.length > 0 && <> Also set up — they run, but their runs are not recorded: <span className="mono">{silentHooks.join(', ')}</span></>}</div></div>
        <div className="card" style={{ gridColumn: 'span 4' }}><h3>Agent types available<a className="linkbtn tk-manage" href="#/claude-code/defs/agent">Create agents →</a></h3>{tk.agentTypes.length ? <div className="chips">{tk.agentTypes.map(n => <span key={n} className="chip">{n}</span>)}</div> : <div className="sub">No agent types recorded in 30 days</div>}</div>
      </div>
    </>
  );
}

/** Errors are the server's or tool's failures, as a share of the calls that ran; denials (rules, auto mode, you) are listed apart. */
function ErrCell({ m }: { m: McpRow }) {
  const ran = Math.max(1, m.calls - (m.denied ?? 0));
  const rate = m.errors / ran;
  return <td className={`num ${m.errors && rate > 0.02 ? 'errrate' : ''}`}>{m.errors ? `${m.errors} (${(rate * 100).toFixed(1)}%)` : '—'}{m.denied ? <small className="tk-denied" title="Stopped by a permission rule, auto mode or by you — not a server error">{m.denied} denied</small> : null}</td>;
}

function McpDetail({ m, onOpenSession }: { m: McpRow; onOpenSession?: (id: string) => void }) {
  const [full, setFull] = useState(false);
  const isConnector = m.name.startsWith('claude_ai_');
  const firstTool = m.tools?.[0]?.name;
  const steps = m.status === 'connected'
    ? [<>Ask Claude in plain words — e.g. <q>use {pretty(m.name)} to {firstTool ? humanTool(firstTool).toLowerCase() : '…'}</q>.</>,
       <>Or name a tool directly: <code>mcp__{m.name}__{firstTool ?? '<tool>'}</code></>,
       <>Check or reconnect it with <code>/mcp</code> in Claude Code.</>]
    : m.status === 'needs auth'
      ? [<>Not signed in yet.</>, isConnector ? <>Connect it at claude.ai → Settings → Connectors</> : <>Run <code>/mcp</code> in Claude Code, pick <b>{pretty(m.name)}</b>, choose <b>Authenticate</b>.</>, <>Then ask Claude to use it in plain words.</>]
      : m.status === 'available'
        ? [<>{statusNote('available', m.source)}</>, isConnector ? <>Once connected, ask Claude to use it in plain words.</> : <>For a plugin server: run <code>/mcp</code> in Claude Code, pick <b>{pretty(m.name)}</b>, choose <b>Authenticate</b> — or disable the plugin.</>]
      : m.status === 'failed'
        ? [<>It failed to start {m.statusAt ? agoTs(m.statusAt) : 'in the last session'}{m.statusError ? <>: <code className="tk-err">{cleanMcpError(m.statusError)}</code></> : '.'}</>, <>Run <code>/mcp</code> in Claude Code to see the error and reconnect.</>, <>Check the server's command / URL in your MCP config.</>]
        : m.statusError
          ? [<>It failed to start {m.statusAt ? agoTs(m.statusAt) : 'in an older session'} and later sessions did not load it.</>, <>Last error: <code className="tk-err">{cleanMcpError(m.statusError)}</code></>, <>If you still need it, run <code>/mcp</code> in Claude Code to check it — otherwise remove it or the plugin that adds it.</>]
          : [<>Configured but not loaded in recent sessions.</>, <>Run <code>/mcp</code> in Claude Code to check it.</>];
  return (
    <div className="mcpd">
      <section><i>What it does</i>
        {m.instructions ? <><p className="mcp-sum">{summaryOf(m.instructions)}</p>
          {summaryOf(m.instructions).length < m.instructions.length && <button className="linkbtn" onClick={() => setFull(f => !f)}>{full ? 'Hide full instructions ▴' : 'Full instructions ▾'}</button>}
          {full && <p className="mcp-full">{m.instructions}</p>}</>
          : <p className="sub">This server gives Claude no description.</p>}
      </section>
      <section><i>Tools {m.tools?.length ? `· ${m.tools.length}` : ''}</i>
        {m.tools?.length ? <ul className="mcp-tools">{m.tools.map(t => <li key={t.name} title={`mcp__${m.name}__${t.name}`}><span>{humanTool(t.name)}</span>{t.calls ? <b className="mono">×{t.calls}</b> : null}</li>)}</ul> : <p className="sub">No tools recorded yet.</p>}
      </section>
      <section><i>How to use</i><ol className="mcp-steps">{steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
        {!!m.failures?.length && <div className="tk-fails"><i>Where it failed</i>
          {m.status === 'connected' && <p className="sub">Failed to start in {m.failures.length} session{m.failures.length === 1 ? '' : 's'} in 30 days — connected since.</p>}
          <ul>{(() => { const shown = new Set<string>(); return m.failures.map(x => { const err = x.error && x.error !== m.statusError ? cleanMcpError(x.error) : null; const first = !!err && !shown.has(err); if (err) shown.add(err); return <li key={x.sessionId}>
            <span className="tk-proj">{x.project ?? 'unknown folder'}</span> <span className="sub mono">{agoTs(x.at)}</span>
            {onOpenSession ? <button className="linkbtn" aria-label={`Open session ${x.sessionId.slice(0, 8)}`} onClick={() => onOpenSession(x.sessionId)}>Open</button> : null}
            <code className="tk-resume">claude --resume {x.sessionId}</code>
            {first ? <code className="tk-err">{err}</code> : err ? <span className="sub">same error as above</span> : null}</li>; }); })()}</ul></div>}
      </section>
    </div>
  );
}

/** Extensions: official plugins that fit the work your sessions do (max 3), and what you installed but never use. */
function ToolkitTips({ tips, h }: { tips?: Tip[]; h: TipHandlers }) {
  const rec = (tips ?? []).filter(t => t.rule === 'plugin-match').slice(0, 3);
  const more = (tips ?? []).filter(t => t.rule === 'skill-adopt' || t.rule === 'skills-unused');
  // one card per unused plugin can make a wall of near-identical cards above the stats: 3, then "Show N more"
  const [allMore, setAllMore] = useState(false);
  const MORE_SHOWN = 3;
  const moreShown = allMore ? more : more.slice(0, MORE_SHOWN);
  if (!rec.length && !more.length) return null;
  const card = (t: Tip) => <TipCard key={t.key} tip={t} onAct={h.act} onMute={h.mute} onAsk={h.ask} askDisabled={h.askDisabled(t)} />;
  return <div className="tk-tips">
    {!!rec.length && <section aria-labelledby="tk-rec-h" style={{ '--n': rec.length } as React.CSSProperties}><h2 id="tk-rec-h">Recommended for your work</h2><p className="sub">From the official marketplace, matched to what Claude did in your sessions lately.</p><div className="tk-tips-g">{rec.map(card)}</div></section>}
    {!!more.length && <section aria-labelledby="tk-more-h" style={{ '--n': moreShown.length } as React.CSSProperties}><h2 id="tk-more-h">Getting more from what you have</h2><p className="sub">From your own setup: what you already have, used better.</p><div className="tk-tips-g">{moreShown.map(card)}</div>
      {more.length > MORE_SHOWN && <button type="button" className="linkbtn tk-more-t" aria-expanded={allMore} onClick={() => setAllMore(a => !a)}>{allMore ? 'Show fewer' : `Show ${more.length - MORE_SHOWN} more`}</button>}</section>}
  </div>;
}
