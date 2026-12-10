import { readStops } from './ingest/stops.js';
import { ModesReader } from './ingest/modes.js';
import { StatusReader } from './ingest/statusFiles.js';
import { HookReader } from './ingest/hookFiles.js';
import { JobsReader } from './ingest/jobs.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, type Config } from './config.js';
import { openDb } from './db/db.js';
import { TipEngine, TIPS_REFRESH_MS } from './tips/engine.js';
import { Repo } from './db/repo.js';
import { Ingester } from './ingest/ingester.js';
import { LiveState } from './live/liveState.js';
import { Hub } from './api/ws.js';
import { buildHttp, updateCommand } from './api/http.js';
import { appVersion, checksAllowed, createUpdateChecker } from './update/updateCheck.js';
import { createClaudeCodeChecker, installedClaudeCode } from './update/claudeCode.js';
import { startRetention } from './retention.js';
import type { AvEvent, UsageRec } from '@av/shared';
import { readLimits } from './ingest/limits.js';
import { trackLimits } from './live/limitsTrack.js';
import { costUsd, loadPrices } from './ingest/pricing.js';
import { readAccount } from './ingest/account.js';
import { detectPlan, effectivePlan, planWarnsOnLimits } from '@av/shared';

const DAY = 86_400_000;

/** Events worth pushing to browsers: none during the initial backfill, and at most the newest 500 per burst. */
export function broadcastable(events: AvEvent[], ready: boolean, max = 500): AvEvent[] {
  if (!ready) return [];
  return events.length > max ? events.slice(-max) : events;
}

/** Rebuild the live model from the DB (the ingester only emits *new* lines after a restart). */
export function hydrate(repo: Repo, live: LiveState, now: number, retentionDays = repo.getSettings().retentionDays): void {
  const showBg = repo.getSettings().showBackground;
  if (!showBg) repo.hideBackground(); // plugin helper runs, evals and tests in temp folders: out of the way (also ones stored before)
  live.setShowBackground(showBg);
  for (const h of repo.hiddenSessions()) live.hide(h.id, h.hiddenAt);
  for (const f of repo.forks()) live.setForkOf(f.id, f.forkOf, false, f.own); // links only: the stored sessions come next
  // the whole kept history: a session idle for days can still be open in a terminal and must not show zeros
  const recent = repo.listSessions({ from: now - retentionDays * DAY, limit: 1000 }, { fold: false }); // every part: dashboard copies are folded in the live model
  const recentIds = new Set(recent.map(s => s.id));
  for (const s of recent) {
    live.applySession({ id: s.id, name: s.name, cwd: s.cwd, branch: s.branch, source: s.source, startedAt: s.startedAt, lastEventAt: s.lastEventAt, ...(s.startedProvisional ? { startedProvisional: true } : {}), ...(s.permissionMode ? { permissionMode: s.permissionMode } : {}), ...(s.continuesFrom ? { continuesFrom: s.continuesFrom } : {}) });
    const agents = repo.getSessionAgents(s.id);
    for (const a of agents) live.applyAgent(s.id, { id: a.id, parentId: a.parentId, type: a.type, description: a.description, task: a.task, startedAt: a.startedAt, ...(a.endedAt ? { endedAt: a.endedAt } : {}), finished: !!a.endedAt });
    // replay the newest events for "last action", skills and MCP; the counts then come from the whole DB
    // scheduled jobs and their runs, whatever their age (a job made days ago still runs); the tail skips them so no run counts twice
    const SCHED = new Set(['schedule', 'schedule_fire']);
    // (the jobs themselves are few; of their runs the newest 1000 are enough for the card)
    live.applyEvents([...repo.listEvents({ sessionId: s.id, kind: 'schedule', limit: 1000 }), ...repo.listEvents({ sessionId: s.id, kind: 'schedule_fire', limit: 1000 })].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1)));
    live.applyEvents(repo.listEvents({ sessionId: s.id, limit: 1000 }).filter(e => !SCHED.has(e.kind)).reverse());
    for (const a of agents) live.seedTotals(s.id, a.id, a.tokens, a.toolCalls);
    const main = repo.mainTotals(s.id);
    live.seedTotals(s.id, 'main', main.tokens, main.toolCalls);
    live.seedSessionTotals(s.id, s.tokens, s.costUsd, s.cacheReadTokens ?? 0);
  }
  const rows = repo.raw.prepare('SELECT * FROM usage WHERE ts >= ? ORDER BY ts').all(now - DAY) as Record<string, any>[];
  const us: UsageRec[] = rows.map(r => ({ key: r.key, ts: r.ts, sessionId: r.session_id, agentId: r.agent_id, model: r.model, input: r.input, output: r.output, cacheWrite: r.cache_write, cacheWrite1h: r.cache_write_1h, cacheRead: r.cache_read, costUsd: r.cost_usd, ...(r.speed ? { speed: r.speed } : {}), ...(r.effort ? { effort: r.effort } : {}) }));
  live.applyUsage(us, { totals: false });
  // latest model per session/agent, also for sessions idle longer than the replay window (still open in a terminal)
  const models = repo.raw.prepare(`SELECT u.session_id AS s, u.agent_id AS a, u.model AS m, u.ts AS ts, u.speed AS sp, u.effort AS ef FROM usage u
    JOIN (SELECT session_id, agent_id, MAX(ts) AS mt FROM usage GROUP BY session_id, agent_id) x
    ON x.session_id = u.session_id AND x.agent_id = u.agent_id AND x.mt = u.ts`).all() as { s: string; a: string; m: string; ts: number; sp: string | null; ef: string | null }[];
  for (const m of models) live.seedModel(m.s, m.a, m.m, m.ts, m.sp === 'fast', m.ef ?? undefined);
  // context % of each session from its latest main request, whatever its age
  // plus the largest main context the session ever used (over 200k means a 1M window)
  // the largest context only among requests of the latest model (a 1M window earned on another model does not carry over)
  const ctx = repo.raw.prepare(`SELECT u.session_id AS s, u.ts AS ts, u.model AS m, (u.input + u.cache_read + u.cache_write + u.cache_write_1h) AS c,
    (SELECT MAX(v.input + v.cache_read + v.cache_write + v.cache_write_1h) FROM usage v WHERE v.session_id = u.session_id AND v.agent_id = 'main' AND v.model = u.model) AS mc FROM usage u
    JOIN (SELECT session_id, MAX(ts) AS mt FROM usage WHERE agent_id = 'main' GROUP BY session_id) x ON x.session_id = u.session_id AND x.mt = u.ts WHERE u.agent_id = 'main'`).all() as { s: string; ts: number; m: string; c: number; mc: number }[];
  for (const c of ctx) live.seedContext(c.s, c.ts, c.m, c.c, c.mc);
  // latest compaction of each main conversation (the replayed tail can miss it under many sub-agent events)
  const compactions = repo.raw.prepare(`SELECT e.id, e.ts, e.session_id AS s, e.target AS t FROM events e
    JOIN (SELECT session_id, MAX(ts) AS mt FROM events WHERE kind = 'compact' AND agent_id = 'main' GROUP BY session_id) x ON x.session_id = e.session_id AND x.mt = e.ts
    WHERE e.kind = 'compact' AND e.agent_id = 'main'`).all() as { id: string; ts: number; s: string; t: string | null }[];
  live.applyEvents(compactions.filter(c => recentIds.has(c.s)).map(c => ({ id: c.id, ts: c.ts, sessionId: c.s, agentId: 'main', kind: 'compact' as const, tool: 'Compact', ...(c.t ? { target: c.t } : {}) })));
}

export async function start(cfg: Config = loadConfig(process.env)) {
  const repo = new Repo(openDb(path.join(cfg.dataDir, 'agents-view.db')));
  // stored $ follow the current price table (a corrected price also fixes usage ingested before it)
  const prices = loadPrices(cfg.claudeJson);
  repo.recostUsage(u => costUsd(u, prices));
  const live = new LiveState(cfg.staleAfterMs);
  const hub = new Hub();
  // scheduled-task stops asked before a restart: known before the transcript replay, so their runs still remove the task
  live.applyStops(readStops(path.join(path.dirname(cfg.modesDir), 'stops'), Date.now()));
  hydrate(repo, live, Date.now());

  const ingester = new Ingester(cfg, repo);
  // live permission modes from the hook (optional helper): cheap directory poll
  const modes = new ModesReader(cfg.modesDir);
  // Claude Code background jobs (`claude agents`): needs input / working / completed + their one-line status
  const jobs = new JobsReader(path.join(cfg.claudeDir, 'jobs'));
  live.applyJobs(jobs.poll());
  setInterval(() => { const j = jobs.poll(); if (j.length) { live.applyJobs(j); dirty = true; } }, cfg.pollMs).unref();
  setInterval(() => { for (const m of modes.poll()) { live.setHookMode(m.sessionId, m.mode, m.ts); dirty = true; } }, cfg.pollMs).unref();
  const statusFiles = new StatusReader(cfg.statusDir);
  setInterval(() => { for (const u of statusFiles.poll()) { live.setStatusline(u.sessionId, u.status); dirty = true; } }, cfg.pollMs).unref();
  const hookFiles = new HookReader(cfg.hooksDir);
  // smart tips: rules over the live cards, the DB, the toolkit scan and the local plugin catalog
  const tips = new TipEngine({ repo, claudeDir: cfg.claudeDir });
  live.tipsFor = (sessions, limits, now) => tips.evaluate(sessions, limits, now);
  // the DB aggregates run on their own timer, never inside a snapshot (a large DB must not stall a request)
  const refreshTips = () => { try { tips.refreshHistory(Date.now()); } catch (e) { console.error('[tips]', e); } dirty = true; };
  setTimeout(refreshTips, 3000).unref();
  setInterval(refreshTips, TIPS_REFRESH_MS).unref();
  setInterval(() => { for (const u of hookFiles.poll()) { live.setHookState(u.sessionId, u.state); if (u.state.ask) tips.noteAsk(u.state.ask.tool, u.state.ask.target, u.state.ask.ts); dirty = true; } }, cfg.pollMs).unref();
  let dirty = true;
  ingester.on('registry', r => { live.applyRegistry(r); dirty = true; });
  ingester.on('session', m => { live.applySession(m); dirty = true; });
  ingester.on('agent', (sid, a) => { live.applyAgent(sid, a); dirty = true; });
  ingester.on('workflow', (sid, run) => { live.applyWorkflow(sid, run); dirty = true; });
  ingester.on('usage', u => { live.applyUsage(u); dirty = true; });
  let ready = false;
  ingester.on('events', e => { live.applyEvents(e); const b = broadcastable(e, ready); if (b.length) hub.broadcast({ type: 'events', data: b }); dirty = true; });
  ingester.on('error', e => console.error('[ingest]', e));

  let lastRegistry = '';
  ingester.on('registry', r => { const sig = JSON.stringify(r.map((x: any) => [x.sessionId, x.status])); if (sig !== lastRegistry) { lastRegistry = sig; dirty = true; } });

  // the GitHub release check: no request while settings.checkUpdates is off or before the first-start screen (it shows the switch)
  const update = createUpdateChecker({ fetch, now: Date.now, installed: appVersion(), command: updateCommand(cfg.hostRepo, cfg.install), enabled: () => checksAllowed(repo) });
  update.start();
  // the installed Claude Code: looked up at most every 10 minutes (it scans the transcript folders' mtimes)
  let ccSeen: { at: number; v: string | null } | null = null;
  // the version the chat helper reported (`claude --version`, after an update too) wins: a transcript only shows what last ran
  let ccReported: string | null = null;
  const ccInstalled = () => { if (ccReported) return ccReported; if (!ccSeen || Date.now() - ccSeen.at > TIPS_REFRESH_MS) ccSeen = { at: Date.now(), v: installedClaudeCode(cfg.claudeDir) }; return ccSeen.v; };
  // what is new in Claude Code: the same setting, the official changelog, the installed version from the newest transcript
  const claudeCode = createClaudeCodeChecker({ fetch, now: Date.now, enabled: () => checksAllowed(repo), installed: ccInstalled });
  claudeCode.start();
  tips.setClaudeCode(() => claudeCode.status());
  // the first answer (the same request start() made) refreshes the tips at once, not on the next 10-minute tick
  void claudeCode.check().then(() => refreshTips());
  const app = await buildHttp(cfg, { repo, live, hub, onChange: () => { dirty = true; }, onRestore: id => ingester.reread(id), warmToolkit: true, update, claudeCode, tips, onClaudeCodeVersion: v => { ccReported = v; } });
  await app.listen({ port: cfg.port, host: cfg.host });
  await ingester.start();
  ready = true;
  const stopRetention = startRetention(repo, Date.now, () => tips.liveKeys());

  let lastPush = 0, lastLimits = 0, limitsSig = '', lastTrack = 0, detected: { at: number; plan: ReturnType<typeof detectPlan> } | null = null;
  /** limit warnings only for a plan with limits: never for an API key (chosen in Settings, or detected) */
  const warnsOnLimits = (now: number) => {
    if (!detected || now - detected.at >= 60_000) { const a = readAccount(cfg.claudeJson, cfg.claudeDir).plan; detected = { at: now, plan: detectPlan(a?.tier ?? null, a?.seat ?? null) }; }
    return planWarnsOnLimits(effectivePlan(repo.getSettings().plan, detected.plan));
  };
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - lastLimits >= 5000) { lastLimits = now; const raw = readLimits(cfg.limitsFile, now); const warn = warnsOnLimits(now); // re-run at least every minute even when the file is unchanged: a window can reset (and its warnings expire) while Claude Code is quiet
      const sig = JSON.stringify([raw, warn]);
      if (sig !== limitsSig || now - lastTrack >= 60_000) { limitsSig = sig; lastTrack = now; live.limits = trackLimits(repo, raw, now, { warn }); dirty = true; } }
    if ((dirty && now - lastPush >= 1000) || now - lastPush >= 5000) {
      hub.broadcast({ type: 'snapshot', data: live.snapshot(now) });
      dirty = false; lastPush = now;
    }
  }, 250);

  const port = (app.server.address() as { port: number }).port;
  const address = `http://${cfg.host === '0.0.0.0' ? 'localhost' : cfg.host}:${port}`;
  return {
    app, repo, live, hub, ingester, address,
    async stop() { clearInterval(tick); stopRetention(); ingester.stop(); await app.close(); },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  start().then(s => console.log(`Agent Monitor listening on ${s.address}`)).catch(e => { console.error(e); process.exit(1); });
}
