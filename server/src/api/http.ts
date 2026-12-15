import type { ClaudeCodeNews, UpdateStatus } from '@av/shared';
import { hostInfo, FIREWALL_RULE } from '../host.js';
import { HOOK_VERSION, newestHookVersion } from '../ingest/hookVersion.js';
import { readCcStats, parsePeriod } from './ccStats.js';
import { registerChat } from './chat.js';
import { registerCloud } from './cloud.js';
import { registerClaudeUpdate } from './claudeUpdate.js';
import { registerSearch } from '../search/routes.js';
import { registerAnalysis } from './analysis.js';
import { registerTips } from './tips.js';
import { registerChatFolders } from './chatFolders.js';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { PLANS, RETENTIONS, detectPlan, effectivePlan, modelAccess, perTokenPlan, planPriceEditable, type EventKind, type Settings } from '@av/shared';
import type { Config } from '../config.js';
import type { Repo } from '../db/repo.js';
import { schemaVersion } from '../db/db.js';
import type { LiveState } from '../live/liveState.js';
import type { Hub } from './ws.js';
import { purgeExpired } from '../retention.js';
import { costBreakdown, usageReport } from './usage.js';
import { loadPrices, priceFor } from '../ingest/pricing.js';
import { scanToolkit, type ToolkitReport } from '../ingest/toolkit.js';
import { readAccount, extraModelLabel } from '../ingest/account.js';
import { currentIngestStatus } from '../ingest/ingestStats.js';
import { DayError, dayReport } from './day.js';
import { swrCache } from './swrCache.js';
import type { TipEngine } from '../tips/engine.js';
import rateLimit from '@fastify/rate-limit';
import { appVersion, createUpdateChecker, type UpdateChecker } from '../update/updateCheck.js';
import type { ClaudeCodeChecker } from '../update/claudeCode.js';

export interface HttpDeps { repo: Repo; live: LiveState; hub: Hub; now?: () => number; webDir?: string; onChange?: () => void; /** an archive undone: read its transcript again */ onRestore?: (id: string) => void;
  /** scan the toolkit once at start-up, so the first visit to Extensions does not wait for it (the real server only) */
  warmToolkit?: boolean;
  /** the opt-in GitHub release check (index.ts); without one /api/update answers "off" */
  update?: UpdateChecker;
  /** what is new in Claude Code (the same update-check setting) */
  claudeCode?: ClaudeCodeChecker;
  /** the Claude Code version the chat helper reported (`claude --version`): wins over the newest transcript's */
  onClaudeCodeVersion?: (v: string) => void;
  /** smart tips (index.ts): fed the toolkit scan from here */
  tips?: TipEngine }

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const KINDS = new Set<EventKind>(['prompt', 'tool_call', 'agent_spawn', 'agent_done', 'permission_wait', 'narration', 'thinking', 'tool_result', 'permission_denied', 'agent_result', 'compact']);

function hostname(h: string | undefined): string {
  if (!h) return '';
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

const LOCAL_SUFFIXES = ['.localhost', '.test', '.local', '.internal', '.home.arpa', '.lan'];
/** Only names that can never be a public domain: single-label, or under a reserved/local-only suffix. */
export function localName(n: string): boolean {
  if (n.length > 253 || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(n)) return false;
  return !n.includes('.') || LOCAL_SUFFIXES.some(x => n.endsWith(x));
}

function validSettings(b: any): Partial<Settings> | string {
  if (!b || typeof b !== 'object') return 'body must be an object';
  const out: Partial<Settings> = {};
  if ('retentionDays' in b) { if (!RETENTIONS.includes(b.retentionDays)) return 'retentionDays must be 1, 7, 14 or 30'; out.retentionDays = b.retentionDays; }
  if ('theme' in b) { if (!['light', 'dim'].includes(b.theme)) return 'theme must be light or dim'; out.theme = b.theme; }
  if ('view' in b) { if (!['graph', 'wall'].includes(b.view)) return 'bad view'; out.view = 'graph'; } // 'wall': a tab from before the Wall was removed
  if ('sessionFilter' in b) { if (!['you', 'work', 'quiet', 'all'].includes(b.sessionFilter)) return 'bad sessionFilter'; out.sessionFilter = b.sessionFilter; }
  if ('plan' in b) { if (b.plan !== null && !PLANS.some(p => p.id === b.plan)) return 'plan must be one of ' + PLANS.map(p => p.id).join(', '); out.plan = b.plan; }
  if ('planPriceUsd' in b) { if (b.planPriceUsd !== null && (typeof b.planPriceUsd !== 'number' || !Number.isFinite(b.planPriceUsd) || b.planPriceUsd < 0 || b.planPriceUsd > 100000)) return 'planPriceUsd must be null or 0…100000'; out.planPriceUsd = b.planPriceUsd; }
  for (const k of ['notifyApproval', 'notifyFinished', 'notifySound', 'planConfirmed', 'notifyLimits'] as const) if (k in b) { if (typeof b[k] !== 'boolean') return `${k} must be boolean`; out[k] = b[k]; }
  if ('remindEveryMin' in b) { if (![0, 2, 5, 10, 15].includes(b.remindEveryMin)) return 'remindEveryMin must be 0, 2, 5, 10 or 15'; out.remindEveryMin = b.remindEveryMin; }
  if ('customHost' in b) {
    if (b.customHost === null || (typeof b.customHost === 'string' && !b.customHost.trim())) out.customHost = null;
    else if (typeof b.customHost !== 'string' || !localName(b.customHost.trim().toLowerCase())) return 'customHost must be a local-only name: one word, or ending in .localhost, .test, .local, .internal, .home.arpa or .lan';
    else out.customHost = b.customHost.trim().toLowerCase();
  }
  // stuck / waiting-too-long alerts: whole minutes, 0 = off
  for (const k of ['alertStuckMin', 'alertWaitMin'] as const) if (k in b) { if (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 240) return `${k} must be a whole number of minutes, 0 (off) to 240`; out[k] = b[k]; }
  if ('dailyBudgetUsd' in b) { if (b.dailyBudgetUsd !== null && (typeof b.dailyBudgetUsd !== 'number' || b.dailyBudgetUsd < 0)) return 'bad dailyBudgetUsd'; out.dailyBudgetUsd = b.dailyBudgetUsd; }
  // API-equivalent $ on a plan (an API key always shows its real spend)
  if ('showCost' in b) { if (typeof b.showCost !== 'boolean') return 'showCost must be boolean'; out.showCost = b.showCost; }
  if ('showBackground' in b) { if (typeof b.showBackground !== 'boolean') return 'showBackground must be boolean'; out.showBackground = b.showBackground; }
  // the opt-in GitHub release check
  if ('checkUpdates' in b) { if (typeof b.checkUpdates !== 'boolean') return 'checkUpdates must be boolean'; out.checkUpdates = b.checkUpdates; }
  if ('tips' in b) { if (!['on', 'quiet', 'off'].includes(b.tips)) return 'tips must be on, quiet or off'; out.tips = b.tips; }
  // the evening day summary: a switch and a local 24-hour time
  if ('notifyDaySummary' in b) { if (typeof b.notifyDaySummary !== 'boolean') return 'notifyDaySummary must be boolean'; out.notifyDaySummary = b.notifyDaySummary; }
  if ('daySummaryAt' in b) { if (typeof b.daySummaryAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.daySummaryAt)) return 'daySummaryAt must be a 24-hour time HH:MM'; out.daySummaryAt = b.daySummaryAt; }
  return out;
}

/** (@fastify/static 11 passes the Fastify reply here.) Installable-app (PWA) files: the shell, the service worker and the manifest are always revalidated, so a
 *  rebuilt image is picked up at once and nobody is left on a stale bundle; hashed build assets never change. */
export function webFileHeaders(reply: { header(name: string, value: string): unknown }, filePath: string): void {
  const base = path.basename(filePath);
  if (base.endsWith('.webmanifest')) reply.header('Content-Type', 'application/manifest+json; charset=utf-8');
  if (['index.html', 'sw.js', 'version.json'].includes(base) || base.endsWith('.webmanifest')) reply.header('Cache-Control', 'no-cache');
  else if (/[\\/]assets[\\/][^\\/]+-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(filePath)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
  else reply.header('Cache-Control', 'public, max-age=0');
}

const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v));

export async function buildHttp(cfg: Config, deps: HttpDeps): Promise<FastifyInstance> {
  const { repo, live, hub } = deps;
  const now = deps.now ?? Date.now;
  const update = deps.update ?? createUpdateChecker({ fetch: () => Promise.reject(new Error('no update checker')), now, installed: appVersion(),
    command: updateCommand(cfg.hostRepo, cfg.install), enabled: () => false });
  const app = Fastify({ logger: false });
  const fixed = new Set([...LOCAL_HOSTS, ...(process.env.AV_ALLOWED_HOSTS ?? '').split(',').filter(Boolean)]);
  let custom = repo.getSettings().customHost;
  const detectedPlan = () => { const a = readAccount(cfg.claudeJson, cfg.claudeDir).plan; return detectPlan(a?.tier ?? null, a?.seat ?? null); };
  const allowed = { has: (h: string) => fixed.has(h) || (!!custom && h === custom) };
  const instance = Math.random().toString(36).slice(2, 10);
  const alertCfg = (st: Settings) => live.setAlertConfig({ stuckMin: st.alertStuckMin, waitMin: st.alertWaitMin });
  alertCfg(repo.getSettings());

  app.addHook('onRequest', async (req, reply) => {
    if (!allowed.has(hostname(req.headers.host))) return reply.code(403).send({ error: 'forbidden host' });
    // Browsers always send Origin on WebSocket upgrades and cross-site/mutating requests; CORS does not protect WS.
    const origin = req.headers.origin;
    if (origin && origin !== 'null') {
      let o: URL | null = null;
      try { o = new URL(origin); } catch { /* malformed */ }
      const oh = o?.hostname ?? '';
      if (!o || (!allowed.has(oh) && !allowed.has(`[${oh}]`))) return reply.code(403).send({ error: 'forbidden origin' });
      // a write or the live socket: another program on this computer (localhost:8080 …) is a different origin too.
      // Allowed: the page's own origin (Host and Origin agree, also behind a port mapping or the Vite proxy),
      // or a local name on the dashboard's own port (the "Open it by name" pages). Reads stay open for the name probe.
      const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !!req.headers.upgrade;
      const port = o.port || (o.protocol === 'https:' ? '443' : '80');
      if (write && o.host !== String(req.headers.host ?? '').toLowerCase() && port !== String(cfg.publicPort)) return reply.code(403).send({ error: 'forbidden origin' });
    } else if (origin === 'null') return reply.code(403).send({ error: 'forbidden origin' });
  });

  // an empty body with content-type: application/json (browsers do this on DELETE) is just "no body"
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = String(body ?? '').trim();
    if (!text) return done(null, undefined);
    try { done(null, JSON.parse(text)); } catch (e) { (e as { statusCode?: number }).statusCode = 400; done(e as Error, undefined); }
  });
  await app.register(websocket);
  app.get('/ws', { websocket: true }, socket => { hub.add(socket as any, { type: 'snapshot', data: live.snapshot(now()) }); });

  app.get('/api/profile', async () => repo.getProfile());
  // the browser showed a limit warning: it is not pending any more (idempotent; first tab wins)
  app.post('/api/limits/warnings/:key/shown', async req => {
    const key = (req.params as { key: string }).key;
    repo.markWarningShown(key, Date.now());
    const t = Date.now();
    if (live.limits?.warnings) { live.limits = { ...live.limits, warnings: live.limits.warnings.map(w => (w.key === key && !w.shownAt ? { ...w, shownAt: t } : w)) }; deps.onChange?.(); }
    return { ok: true };
  });

  app.post('/api/profile', async (req, reply) => {
    const name = typeof (req.body as any)?.name === 'string' ? (req.body as any).name.trim() : '';
    if (!name || name.length > 40) return reply.code(400).send({ error: 'name must be 1–40 characters' });
    return repo.setProfile(name);
  });

  app.get('/api/settings', async () => repo.getSettings());
  app.patch('/api/settings', async (req, reply) => {
    const v = validSettings(req.body);
    if (typeof v === 'string') return reply.code(400).send({ error: v });
    const cur = repo.getSettings(), before = cur.retentionDays;
    // a typed price belongs to Team / Enterprise only: any other plan (an API key too) clears it
    const next = { ...cur, ...v };
    if (next.planPriceUsd !== null && !planPriceEditable(effectivePlan(next.plan, detectedPlan()))) v.planPriceUsd = null;
    const s = repo.updateSettings(v);
    custom = s.customHost;
    if ('alertStuckMin' in v || 'alertWaitMin' in v) { alertCfg(s); deps.onChange?.(); }
    if (v.retentionDays && v.retentionDays < before) purgeExpired(repo, now());
    // background runs: back everywhere, or out of the way again (their journal goes)
    if ('showBackground' in v && v.showBackground !== cur.showBackground) { if (v.showBackground) repo.showBackground(); else repo.hideBackground(); live.setShowBackground(!!v.showBackground); deps.onChange?.(); }
    // turned the update check on: ask GitHub now, not tomorrow
    if (v.checkUpdates && !cur.checkUpdates) { void update.check(); void deps.claudeCode?.check(); }
    return s;
  });

  app.get('/api/live', async () => live.snapshot(now()));
  // an open dashboard tab: "I am in view" / "I show desktop notifications myself" — helper/notify.mjs stays quiet meanwhile.
  // A write: the Origin guard above refuses other sites and other local programs' pages.
  app.post('/api/presence', async (req, reply) => {
    const b = req.body as { visible?: unknown; notify?: unknown } | undefined;
    if (!b || typeof b.visible !== 'boolean' || typeof b.notify !== 'boolean') return reply.code(400).send({ error: 'visible and notify must be boolean' });
    live.notePresence({ visible: b.visible, notify: b.notify }, now());
    return { ok: true };
  });

  // routes that read the disk are rate-limited (only these: global stays off); a page polls health every 2 s while indexing
  // the page shows `error` as it is (Update now, …): a plain sentence with what to do, not the bare "Too Many Requests"
  await app.register(rateLimit, { global: false, errorResponseBuilder: (_req, ctx) => {
    const s = Math.max(1, Math.ceil(ctx.ttl / 1000));
    return { statusCode: 429, error: `Too many tries — wait ${s} second${s === 1 ? '' : 's'}, then try again`, message: `Rate limit exceeded, retry in ${ctx.after}` };
  } });
  const perMinute = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });
  app.get('/api/storage', perMinute(120), async () => {
    const dbFile = path.join(cfg.dataDir, 'agents-view.db');
    const size = (f: string) => { try { return fs.statSync(f).size; } catch { return 0; } };
    const q = (sql: string) => repo.raw.prepare(sql).get() as Record<string, number | null>;
    const ev = q('SELECT COUNT(*) AS n, MIN(ts) AS oldest FROM events');
    return {
      dbFile, dbBytes: size(dbFile) + size(dbFile + '-wal'), location: process.env.AV_DATA_LABEL ?? cfg.dataDir,
      events: Number(ev.n ?? 0), oldestEventAt: ev.oldest ?? null, sessions: Number(q('SELECT COUNT(*) AS n FROM sessions').n ?? 0),
      usageRows: Number(q('SELECT COUNT(*) AS n FROM usage').n ?? 0), retentionDays: repo.getSettings().retentionDays,
      claudeDir: process.env.AV_CLAUDE_LABEL ?? cfg.claudeDir,
    };
  });

  app.get('/api/health', perMinute(600), async (req, reply) => {
    const ok = fs.existsSync(path.join(cfg.claudeDir, 'projects'));
    // the Settings "check my name" probe calls this from another local origin: allow reading the answer
    const origin = req.headers.origin;
    if (origin && origin !== 'null') reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin');
    const probe = String((req.query as Record<string, string>).probe ?? '').slice(0, 40);
    // optional helpers installed with `sh helper/install.sh`: seen when they have written something
    const seen = (p: string) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };
    const helpers: { limits: number | null; modes: number | null; hookAnswers?: boolean } = { limits: seen(cfg.limitsFile), modes: seen(cfg.modesDir) };
    // the newest mode file tells which hook is installed: hv ≥ 2 can hold a terminal prompt for the dashboard
    const hv = newestHookVersion(cfg.modesDir);
    if (hv !== undefined) helpers.hookAnswers = hv >= HOOK_VERSION; // 3: prompts whose search folder, sandbox flag or background run the line would not show stay in the terminal
    // a command that works from any folder: the project's full path on the host, quoted when it has spaces
    const repo = trimSlashes(cfg.hostRepo);
    const installCmd = `sh ${shellQuotePath(repo ? `${repo}/helper/install.sh` : 'helper/install.sh')}`;
    const bridgeCmd = `sh ${shellQuotePath(repo ? `${repo}/helper/bridge.sh` : 'helper/bridge.sh')}`;
    // what the ingester could not read (a newer transcript format?) and the first-index progress bar
    const { ingest, index } = currentIngestStatus();
    return { claudeDirOk: ok, claudeDir: cfg.claudeDir, version: appVersion(), instance, helpers, installCmd, bridgeCmd, ingest, index, schemaVersion: schemaVersion(deps.repo.raw), ...(probe ? { probe } : {}) };
  });

  // installed version + the opt-in release check: GitHub is asked only while settings.checkUpdates is on
  // the update routes read host files and can start a rebuild: limit them (a page polls status and console once a second)
  // an open page polls this: GitHub is asked again only when its last answer is over an hour old
  app.get('/api/update', perMinute(300), async () => ({ ...(await update.refreshIfStale(3_600_000)), lastRun: readLastRun(path.join(path.dirname(cfg.limitsFile), 'update.json')) }));
  // the console of the running / last update: the last 300 lines of update.log, without terminal colour codes
  app.get('/api/update/log', perMinute(300), async () => ({ lines: tailLines(path.join(path.dirname(cfg.limitsFile), 'update.log'), 300) }));
  // "Update now": the host bridge runs helper/update.sh (no local changes; it switches to main itself); the browser never reaches the bridge itself
  app.post('/api/update/run', perMinute(10), async (_req, reply) => {
    let token = '';
    try { token = fs.readFileSync(cfg.bridgeTokenFile, 'utf8').trim(); } catch { /* no bridge set up */ }
    const repoDir = trimSlashes(cfg.hostRepo);
    const bridgeCmd = `sh ${shellQuotePath(repoDir ? `${repoDir}/helper/bridge.sh` : 'helper/bridge.sh')}`;
    const noBridge = 'The chat helper is not running — start it, or run the command below in a terminal';
    if (!token) return reply.code(503).send({ error: noBridge, reason: 'not-running', fix: bridgeCmd });
    // a quick health check first: a helper that does not answer at all (a firewall on Linux) is told apart from one that is not running
    try { await fetch(cfg.bridgeUrl + '/health', { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2500) }); } catch (e) {
      if ((e as Error)?.name !== 'TimeoutError') return reply.code(503).send({ error: noBridge, reason: 'not-running', fix: bridgeCmd });
      const host = hostInfo(path.join(path.dirname(cfg.limitsFile), 'host.json'));
      return reply.code(503).send(host.docker === 'native' || host.firewallCmd
        ? { error: `The dashboard cannot reach the chat helper: it does not answer. A firewall on this computer${host.firewall ? ` (${host.firewall})` : ''} drops the connection from Docker — allow it once, then try again`, reason: 'no-answer', fix: host.firewallCmd ?? FIREWALL_RULE }
        : { error: 'The chat helper does not answer — restart it, then try again', reason: 'no-answer', fix: bridgeCmd });
    }
    try {
      const r = await fetch(cfg.bridgeUrl + '/update', { method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
      const body = await r.json().catch(() => ({})) as { error?: string; started?: boolean };
      if (r.status === 404) return reply.code(503).send({ error: 'The chat bridge is too old for one-click updates — run the command below once' });
      return reply.code(r.status).send(r.ok ? { started: true } : { error: body.error ?? `bridge answered ${r.status}` });
    } catch { return reply.code(503).send({ error: noBridge }); }
  });
  // where the dashboard runs (from the helper's host.json, else the container's kernel), so the UI names the right commands.
  // No CORS header: only the dashboard's own page reads it
  app.get('/api/host', perMinute(120), async () => hostInfo(path.join(path.dirname(cfg.limitsFile), 'host.json')));
  // what is new in Claude Code: the installed version against the official changelog (only while checkUpdates is on)
  app.get('/api/update/claude-code', perMinute(120), async () => {
    const off: ClaudeCodeNews = { enabled: false, installed: null, latest: null, releases: [], behind: 0, checkedAt: null, error: null };
    return deps.claudeCode ? deps.claudeCode.refreshIfStale(3_600_000) : off;
  });
  app.post('/api/update/check', perMinute(10), async (_req, reply) => {
    if (!repo.getSettings().checkUpdates) return reply.code(409).send({ error: 'update check is off' });
    return update.check();
  });

  // the day summary (History → Today, the evening notification): one local calendar day, read-only
  app.get('/api/day', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const tz = typeof q.tzName === 'string' && q.tzName.length <= 64 ? q.tzName : undefined;
    const st = repo.getSettings();
    const perToken = perTokenPlan(effectivePlan(st.plan, detectedPlan()));
    try {
      return dayReport(repo, { date: typeof q.date === 'string' && q.date ? q.date : undefined, now: now(), tzOffsetMin: num(q.tz) ?? 0, tz,
        retentionDays: st.retentionDays, live: live.snapshot(now()).sessions, onPlan: !perToken, perToken, showCost: perToken || st.showCost });
    } catch (e) {
      if (e instanceof DayError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  app.get('/api/usage', async req => {
    const q = req.query as Record<string, string>;
    const days = Math.min(Math.max(num(q.days) ?? 30, 1), 30);
    // the plan's current 5-hour / weekly windows (from Claude Code), to price the work done inside them
    const t = now(), l = live.limits, LEN = { fiveHour: 5 * 3_600_000, sevenDay: 7 * 86_400_000 } as const;
    const windows: { fiveHour?: number; sevenDay?: number } = {};
    for (const w of ['fiveHour', 'sevenDay'] as const) { const x = l?.[w]; if (x && x.resetsAt > t) windows[w] = x.resetsAt - LEN[w]; }
    const tz = typeof q.tzName === 'string' && q.tzName.length <= 64 ? q.tzName : undefined;
    return usageReport(repo, { days, now: t, tzOffsetMin: num(q.tz) ?? 0, tz, prices: loadPrices(cfg.claudeJson), windows });
  });

  // the scan reads every transcript of the window (≈1 GB for a busy month, seconds of work): answer from memory and
  // refresh in the background once a minute has passed, instead of making the visitor wait for every rescan
  const tkCache = swrCache<ToolkitReport>({ ttlMs: 60_000, now, load: key => scanToolkit({ claudeDir: cfg.claudeDir, claudeJson: cfg.claudeJson, days: Number(key), now: now() }) });
  if (deps.warmToolkit) tkCache.warm('30');
  deps.tips?.setToolkit(() => tkCache.peek('30') ?? null, () => tkCache.get('30'));
  app.get('/api/toolkit', async req => {
    const days = Math.min(Math.max(num((req.query as Record<string, string>).days) ?? 30, 1), 30);
    return tkCache.get(String(days));
  });

  app.get('/api/account', async () => {
    const a = readAccount(cfg.claudeJson, cfg.claudeDir);
    const detected = detectPlan(a.plan?.tier ?? null, a.plan?.seat ?? null), plan = effectivePlan(repo.getSettings().plan, detected);
    const prices = loadPrices(cfg.claudeJson);
    const used = repo.raw.prepare('SELECT model, COUNT(*) AS n, SUM(cost_usd) AS c, MAX(ts) AS last FROM usage WHERE ts >= ? GROUP BY model').all(now() - 30 * 86_400_000) as Record<string, any>[];
    const STD: [string, string, string][] = [['claude-opus-5-5', 'Opus 5.5', 'default · balanced'], ['claude-sonnet-5-5', 'Sonnet 5.5', 'fast everyday coding'], ['claude-haiku-5-5', 'Haiku 5.5', 'cheapest, quick tasks']];
    const list = [...STD.map(([id, label, description]) => ({ id, label, description, access: 'standard' as const })),
      ...a.extraModels.map(e => ({ id: e.id, label: extraModelLabel(e), description: e.description.split('·').pop()!.trim(), access: 'plan' as const }))];
    for (const u of used) if (!list.some(x => x.id === u.model)) list.push({ id: u.model, label: u.model.replace(/^claude-/, ''), description: 'used recently', access: 'used' as any });
    const total = used.reduce((t, u) => t + Number(u.c ?? 0), 0) || 1;
    const models = list.map(m => { const u = used.find(x => x.model === m.id); const p = priceFor(m.id, prices);
      return { ...m, planAccess: modelAccess(plan, m.id, a.plan?.tier ?? null), inUse: !!u, requests: Number(u?.n ?? 0), costUsd: Number(u?.c ?? 0), share: Number(u?.c ?? 0) / total, lastUsed: u?.last ?? null,
        prices: p ? { input: p.inputTokens, output: p.outputTokens, cacheRead: p.promptCacheReadTokens } : null, fast: p?.fast ? { input: p.fast.inputTokens, output: p.fast.outputTokens } : null }; });
    return { plan: a.plan, detectedPlan: detected, effectivePlan: plan, models, lifetime: a.lifetime, hourCounts: a.hourCounts, credits: a.credits };
  });

  app.get('/api/events', async req => {
    const q = req.query as Record<string, string>;
    const kind = KINDS.has(q.kind as EventKind) ? (q.kind as EventKind) : undefined;
    const kinds = (q.kinds ?? '').split(',').filter((k): k is EventKind => KINDS.has(k as EventKind));
    return repo.listEvents({ sessionId: q.sessionId || undefined, agentId: q.agentId || undefined, kind, ...(kinds.length ? { kinds } : {}), text: q.q || undefined,
      before: num(q.before), beforeId: q.beforeId || undefined, limit: Math.min(num(q.limit) ?? 200, 500) },
    // a conversation's journal includes its dashboard chat branches (each event keeps its own sessionId); branches=0 → this session only
    { withBranches: q.branches !== '0' });
  });

  app.get('/api/sessions', async req => {
    const q = req.query as Record<string, string>;
    return repo.listSessions({ from: num(q.from), to: num(q.to), cwd: q.cwd || undefined, branch: q.branch || undefined, limit: Math.min(num(q.limit) ?? 200, 1000) });
  });

  app.delete('/api/sessions/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,80}$/.test(id)) return reply.code(400).send({ error: 'bad id' });
    const at = now();
    // a dashboard chat copy is removed with its whole conversation (it is shown inside its original)
    const root = repo.getSessionSummary(id)?.id ?? id;
    repo.hideSession(root, at); live.hide(root, at); deps.onChange?.();
    return { ok: true };
  });

  /** archived sessions (Sessions → Archived), and undoing an archive */
  app.get('/api/sessions/archived', async () => repo.archivedSessions());
  app.post('/api/sessions/:id/restore', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,80}$/.test(id)) return reply.code(400).send({ error: 'bad id' });
    if (!repo.restoreSession(id)) return reply.code(404).send({ error: 'not archived' });
    live.unhide(id); deps.onRestore?.(id); deps.onChange?.();
    return { ok: true };
  });

  registerChat(app, cfg, live, now, () => deps.onChange?.(), repo);
  registerSearch(app, { repo, now }); // GET /api/search (full-text, FTS5)
  registerAnalysis(app, { repo, live, now }); // GET /api/analysis/<chart> (the Analysis tab)
  registerChatFolders(app, { repo, now }); // the Chats screen's folders
  registerCloud(app, { repo, now, bridgeUrl: cfg.bridgeUrl, tokenFile: cfg.bridgeTokenFile }); // cloud sessions started here
  // Claude Code's version, `claude update`, `claude respawn` (through the chat helper)
  registerClaudeUpdate(app, { bridgeUrl: cfg.bridgeUrl, tokenFile: cfg.bridgeTokenFile, onVersion: v => deps.onClaudeCodeVersion?.(v), onChange: () => deps.onChange?.() });
  if (deps.tips) registerTips(app, { tips: deps.tips, now, onChange: () => deps.onChange?.() }); // smart tips: Library and choices
  // Claude Code's own /stats, from its stats-cache.json; `today` is the browser's local date (YYYY-MM-DD)
  app.get('/api/analysis/stats', async req => {
    const x = req.query as Record<string, string | undefined>;
    const today = typeof x.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.today) ? x.today : new Date(now()).toISOString().slice(0, 10);
    return { stats: readCcStats(cfg.claudeDir, parsePeriod(x.period), today) };
  });

  app.get('/api/sessions/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const summary = repo.getSessionSummary(id);
    if (!summary) return reply.code(404).send({ error: 'not found' });
    // the summary is the whole conversation (a dashboard chat branch folds into its original): so are its agents, cost and model
    const ids = repo.conversationIds(summary.id);
    const m = repo.raw.prepare(`SELECT model FROM usage WHERE session_id IN (${ids.map(() => '?').join(',')}) AND agent_id = 'main' ORDER BY ts DESC LIMIT 1`).get(...ids) as { model?: string } | undefined;
    const agents = ids.flatMap(sid => repo.getSessionAgents(sid).map(a => (sid === summary.id ? a : { ...a, sessionId: sid })));
    return { summary: { ...summary, ...(m?.model ? { model: m.model } : {}) }, agents, costBreakdown: costBreakdown(repo, ids, loadPrices(cfg.claudeJson)) };
  });


  // the chat's side panel: task list, plans and links from the whole conversation (chat branches included)
  app.get('/api/sessions/:id/side', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,80}$/.test(id)) return reply.code(400).send({ error: 'bad id' });
    const summary = repo.getSessionSummary(id);
    if (!summary) return reply.code(404).send({ error: 'not found' });
    const q = req.query as Record<string, string | undefined>;
    if (q.agent !== undefined && !/^[\w-]{1,80}$/.test(q.agent)) return reply.code(400).send({ error: 'bad agent' });
    const agent = q.agent ?? 'main';
    return repo.sideEvents(repo.conversationIds(summary.id), agent, summary.id);
  });

  // "Files changed": the files a conversation's agents edited (chat branches included); ?path= gives one file's diffs, ?agent= narrows to one agent
  app.get('/api/sessions/:id/files', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,80}$/.test(id)) return reply.code(400).send({ error: 'bad id' });
    const summary = repo.getSessionSummary(id);
    if (!summary) return reply.code(404).send({ error: 'not found' });
    const q = req.query as Record<string, string | undefined>;
    const agent = q.agent && /^[\w-]{1,80}$/.test(q.agent) ? q.agent : undefined;
    const ids = repo.conversationIds(summary.id);
    if (typeof q.call === 'string' && q.call) return { change: /^[\w-]{1,120}$/.test(q.call) ? repo.fileChangeByCall(ids, q.call) : null };
    if (typeof q.path === 'string' && q.path) return { path: q.path, changes: repo.fileChanges(ids, q.path.slice(0, 4096), agent) };
    return repo.fileSummary(ids, agent);
  });

  const webDir = deps.webDir ?? process.env.AV_WEB_DIR ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../web/dist');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    // wildcard (default) resolves files per request, so rebuilt hashed assets are found without a restart
    await app.register(fastifyStatic, { root: webDir, cacheControl: false, setHeaders: webFileHeaders });
    app.setNotFoundHandler((req, reply) => {
      const url = req.url.split('?')[0];
      if (url.startsWith('/api/') || url.startsWith('/ws') || url.startsWith('/assets/') || /\.[a-z0-9]{1,5}$/i.test(url)) return reply.code(404).send({ error: 'not found' });
      return reply.type('text/html').sendFile('index.html');
    });
  }
  return app;
}

/** a path for a shell command: quoted when it has spaces or shell characters */
export function shellQuotePath(p: string): string {
  return /[\s'"$`\\]/.test(p) ? `'${p.replace(/'/g, `'\\''`)}'` : p;
}

/** the command that updates this install, run from any folder: npx for an npm install, else git pull + start.sh in its clone */
export function updateCommand(hostRepo: string, install: 'git' | 'npm' = 'git'): string {
  if (install === 'npm') return 'npx @piterprog/agents-view@latest';
  const repo = trimSlashes(hostRepo);
  // update.sh, like Update now: the newest release tag (not whatever is on main), refuses local changes, restarts
  return repo ? `cd ${shellQuotePath(repo)} && sh helper/update.sh` : 'sh helper/update.sh';
}

/** ~/.agents-view/update.json from helper/update.sh, checked field by field (it is a file on the host) */
export function readLastRun(file: string): UpdateStatus['lastRun'] {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (j.state !== 'running' && j.state !== 'ok' && j.state !== 'failed') return null;
    const n = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 20 ? v as number : 0);
    return { state: j.state, at: Number(j.at) || 0, message: String(j.message ?? '').slice(0, 200), version: String(j.version ?? '').slice(0, 40), step: n(j.step), total: n(j.total) };
  } catch { return null; }
}

/** the last `n` lines of a log on the host (at most the last 256 KB are read), ANSI escapes removed */
export function tailLines(file: string, n: number): string[] {
  try {
    const st = fs.statSync(file), len = Math.min(st.size, 256 * 1024);
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.size - len);
      // eslint-disable-next-line no-control-regex
      const lines = buf.toString('utf8').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n|\r/).filter(l => l.trim() !== '');
      return lines.slice(-n).map(l => l.slice(0, 400));
    } finally { fs.closeSync(fd); }
  } catch { return []; }
}

/** a path without its trailing slashes (a loop, not a regular expression: no backtracking on long inputs) */
export function trimSlashes(p: string): string {
  let end = p.length;
  while (end > 0 && p[end - 1] === '/') end--;
  return p.slice(0, end);
}

