#!/usr/bin/env node
// Writes a made-up Claude Code home for README screenshots: live sessions with sub-agents (one nested), a session
// waiting for approval, a completed one, scheduled tasks (two CronCreate jobs and a /loop), a Workflow run with a pull
// request a command opened, and 30 days of closed sessions for Usage / Analysis. Nothing here is real.
//
//   node scripts/demo/make-demo.mjs <out-dir>
//   AV_CLAUDE_DIR=<out>/claude AV_CLAUDE_JSON=<out>/claude.json AV_LIMITS_FILE=<out>/agents-view/limits.json \
//     AV_DATA_DIR=<out>/data AV_PORT=7431 npx tsx server/src/index.ts      (from the repo root, after npm run build)
//
// Timestamps are relative to now: run it right before taking the screenshots (live sessions go quiet after 10 min).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const out = path.resolve(process.argv[2] ?? 'demo-home');
fs.rmSync(out, { recursive: true, force: true });
const claude = path.join(out, 'claude'), av = path.join(out, 'agents-view');
for (const d of ['sessions', 'projects']) fs.mkdirSync(path.join(claude, d), { recursive: true });
for (const d of ['status', 'modes', 'hooks']) fs.mkdirSync(path.join(av, d), { recursive: true });

const NOW = Date.now(), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = a => a[Math.floor(rnd() * a.length)];
const uuid = () => { const h = crypto.createHash('sha1').update(String(rnd())).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const iso = t => new Date(t).toISOString();
const MODELS = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5' };
const write = (f, lines) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n'); };

/** One transcript (the main thread or a sub-agent), built step by step. */
class Tx {
  constructor({ sid, cwd, branch, model, agentId }) { Object.assign(this, { sid, cwd, branch, model, agentId }); this.lines = []; this.last = null; this.n = 0; }
  base(type, t, extra) {
    const u = uuid();
    const d = { parentUuid: this.last, isSidechain: !!this.agentId, userType: 'external', cwd: this.cwd, sessionId: this.sid, version: '2.1.330', gitBranch: this.branch, entrypoint: 'cli', type, uuid: u, timestamp: iso(t), ...(this.agentId ? { agentId: this.agentId } : {}), ...extra };
    this.last = u; this.lines.push(d); return d;
  }
  meta(d) { this.lines.push({ ...d, sessionId: this.sid }); }
  prompt(t, text) { this.base('user', t, { message: { role: 'user', content: text } }); }
  usage(scale = 1) {
    const cw = Math.round((800 + rnd() * 4000) * scale), out = Math.round((60 + rnd() * 900) * scale);
    return { input_tokens: Math.round(4 + rnd() * 40), output_tokens: out, cache_read_input_tokens: Math.round((20_000 + rnd() * 90_000) * scale), cache_creation_input_tokens: cw, cache_creation: { ephemeral_5m_input_tokens: cw, ephemeral_1h_input_tokens: 0 }, service_tier: 'standard' };
  }
  reply(t, content, { stop = 'tool_use', scale = 1, model = this.model, ctx } = {}) {
    const id = `msg_${uuid().replace(/-/g, '').slice(0, 20)}`;
    this.base('assistant', t, { requestId: `req_${id.slice(4)}`, message: { id, type: 'message', role: 'assistant', model, content, stop_reason: stop, usage: ctx ? { ...this.usage(scale), cache_read_input_tokens: ctx } : this.usage(scale) } });
  }
  tool(t, name, input, result = 'ok', opts) {
    const id = `toolu_${uuid().replace(/-/g, '').slice(0, 22)}`;
    this.reply(t, [{ type: 'tool_use', id, name, input }], opts);
    if (result !== null) this.base('user', t + 1500, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result }] } });
    return id;
  }
  /** A schedule tool (CronCreate / ScheduleWakeup) and what Claude Code answered (its toolUseResult). */
  schedule(t, name, input, answer) {
    const id = `toolu_${uuid().replace(/-/g, '').slice(0, 22)}`;
    this.reply(t, [{ type: 'tool_use', id, name, input }]);
    this.base('user', t + 800, { toolUseResult: answer, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Scheduled.' }] } });
  }
  /** A run of a scheduled job: Claude Code sends the job's prompt by itself. */
  fire(t, jobId, text) { this.base('user', t, { isMeta: true, wakeupSource: 'schedule_wakeup', scheduledTaskId: jobId, message: { role: 'user', content: text } }); }
  say(t, text, opts) { this.reply(t, [{ type: 'text', text }], { stop: 'end_turn', ...opts }); }
  /** a slash command you typed (Claude Code writes its name and arguments as a user line) */
  command(t, name, args = '') { this.base('user', t, { message: { role: 'user', content: `<command-message>${name.slice(1)}</command-message>\n<command-name>${name}</command-name>\n<command-args>${args}</command-args>` } }); }
  /** Claude Code compacted the context (auto = on its own, mid-task) */
  compact(t, trigger, pre, post) { this.base('system', t, { subtype: 'compact_boundary', content: 'Conversation compacted', compactMetadata: { trigger, preTokens: pre, postTokens: post } }); }
  turnDone(t, ms) { this.base('system', t, { subtype: 'turn_duration', durationMs: ms, messageCount: 12, isMeta: false }); }
}

const projDir = cwd => path.join(claude, 'projects', cwd.replace(/[/.]/g, '-'));
const HOME = '/home/alex';

/** A sub-agent of `tx`: its own transcript and meta. Returns the toolUseId its parent used to launch it. */
function subagent(tx, { t0, type, desc, task, model, steps, finished, depth = 1, nested }) {
  const agentId = 'a' + crypto.createHash('sha1').update(desc + t0).digest('hex').slice(0, 16);
  const callId = tx.tool(t0, 'Agent', { description: desc, subagent_type: type, prompt: task }, null);
  const sa = new Tx({ sid: tx.sid, cwd: tx.cwd, branch: tx.branch, model, agentId });
  sa.prompt(t0 + 1000, task);
  let t = t0 + 4000;
  // a running agent's steps (or, with a nested one, up to its launch) spread up to a few seconds ago, so the header's Tokens / min is alive
  const gap = finished ? 8000 : ((nested && !nested.finished ? NOW - 150_000 : NOW - 6000 - rnd() * 20000) - t) / steps.length;
  for (const [name, input] of steps) { t += gap; sa.tool(t - gap, name, input, 'ok', { scale: 0.6 }); }
  if (nested) { nested.t0 ??= t; subagent(sa, nested); if (!nested.finished) t += 3000; }
  if (finished) { sa.say(t, `Done: ${desc.toLowerCase()}.`, { scale: 0.5 }); }
  const dir = path.join(projDir(tx.cwd), tx.sid, 'subagents');
  write(path.join(dir, `agent-${agentId}.jsonl`), sa.lines);
  fs.writeFileSync(path.join(dir, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: type, description: desc, toolUseId: callId, spawnDepth: depth, finished: !!finished, model, isBuiltIn: type !== 'code-reviewer' }));
  if (finished) tx.base('user', t + 1000, { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId, content: [{ type: 'text', text: `Done: ${desc.toLowerCase()}.` }] }] } });
  return callId;
}

let pid = 40100;
function register(sid, cwd, status, startedAt, since, extra = {}) {
  fs.writeFileSync(path.join(claude, 'sessions', `${++pid}.json`), JSON.stringify({ pid, sessionId: sid, cwd, status, startedAt, updatedAt: since, ...extra }));
}
function finish(tx, title, mode) {
  tx.meta({ type: 'custom-title', customTitle: title });
  if (mode) tx.meta({ type: 'permission-mode', permissionMode: mode });
  write(path.join(projDir(tx.cwd), `${tx.sid}.jsonl`), tx.lines);
}

// ── live sessions ────────────────────────────────────────────────────────────
{ // 1. api-gateway: Opus, auto mode, three sub-agents, one of them runs its own sub-agent
  const sid = uuid(), cwd = `${HOME}/projects/api-gateway`, t0 = NOW - 7 * MIN;
  const tx = new Tx({ sid, cwd, branch: 'feat/rate-limits', model: MODELS.opus });
  tx.meta({ type: 'permission-mode', permissionMode: 'auto' });
  tx.prompt(t0, 'Add per-tenant rate limits to the public API, with tests and a migration');
  tx.tool(t0 + 4000, 'Skill', { skill: 'test-driven-development' });
  tx.tool(t0 + 9000, 'Read', { file_path: `${cwd}/src/middleware/limits.ts` });
  tx.tool(t0 + 15000, 'mcp__github__search_issues', { query: 'rate limit 429' });
  tx.tool(t0 + 22000, 'Grep', { pattern: 'tenantId' });
  // a /loop: Claude watches the canary deploy and wakes itself up in a few minutes (before the sub-agents, so the card shows them)
  tx.schedule(t0 + 30_000, 'ScheduleWakeup', { delaySeconds: 600, reason: 'waiting for the canary deploy to finish', prompt: '/loop watch the canary deploy of the rate limits' },
    { scheduledFor: t0 + 30_000 + 600_000, clampedDelaySeconds: 600, wasClamped: false, stopped: false });
  subagent(tx, { t0: NOW - 4 * MIN, type: 'Explore', desc: 'Map every public route', task: 'List every public route and its handler', model: MODELS.haiku, steps: [['Glob', { pattern: 'src/routes/**/*.ts' }], ['Read', { file_path: `${cwd}/src/routes/orders.ts` }], ['Grep', { pattern: 'router\\.(get|post)' }]] });
  subagent(tx, { t0: NOW - 3 * MIN - 20000, type: 'general-purpose', desc: 'Draft the Redis limiter', task: 'Write a sliding-window limiter backed by Redis', model: MODELS.sonnet, steps: [['Read', { file_path: `${cwd}/src/cache/redis.ts` }], ['Write', { file_path: `${cwd}/src/middleware/slidingWindow.ts`, content: 'x' }]],
    nested: { type: 'Explore', desc: 'Check Redis client usage', task: 'Find how the Redis client is created and reused', model: MODELS.haiku, steps: [['Grep', { pattern: 'createClient' }], ['Read', { file_path: `${cwd}/src/cache/pool.ts` }]], depth: 2 } });
  subagent(tx, { t0: NOW - 2 * MIN, type: 'code-reviewer', desc: 'Review the migration', task: 'Review migrations/0042_tenant_limits.sql', model: MODELS.sonnet, steps: [['Read', { file_path: `${cwd}/migrations/0042_tenant_limits.sql` }], ['Bash', { command: 'npm run db:check' }]] });
  subagent(tx, { t0: NOW - 6 * MIN, type: 'Explore', desc: 'Find existing 429 handling', task: 'Find where 429 responses are produced', model: MODELS.haiku, steps: [['Grep', { pattern: '429' }]], finished: true });
  finish(tx, 'Per-tenant rate limits', 'auto');
  // connected to Remote Control (/remote-control): the card's Remote badge, the link and QR code in its dialog
  register(sid, cwd, 'busy', t0, t0, { bridgeSessionId: 'session_01DemoRemoteControl00' });
  fs.writeFileSync(path.join(av, 'status', `${sid}.json`), JSON.stringify({ ts: NOW, effort: 'high', contextLeftPct: 71, lines: { added: 214, removed: 37 } }));
}
{ // 2. web-shop: Sonnet, waiting for approval
  const sid = uuid(), cwd = `${HOME}/projects/web-shop`, t0 = NOW - 12 * MIN;
  const tx = new Tx({ sid, cwd, branch: 'fix/checkout-total', model: MODELS.sonnet });
  tx.prompt(t0, 'The cart total is off by one cent with three items — find out why and fix it');
  tx.tool(t0 + 5000, 'Read', { file_path: `${cwd}/src/cart/total.ts` });
  tx.tool(t0 + 12000, 'Edit', { file_path: `${cwd}/src/cart/total.ts`, old_string: 'a', new_string: 'b' });
  tx.tool(t0 + 30000, 'Bash', { command: 'npm test -- cart' });
  tx.tool(NOW - 40_000, 'Bash', { command: 'git push origin fix/checkout-total' }, null);
  finish(tx, 'Checkout total off by a cent', 'default');
  register(sid, cwd, 'waiting', t0, NOW - 38_000, { waitingFor: 'approve Bash' });
  fs.writeFileSync(path.join(av, 'hooks', `${sid}.json`), JSON.stringify({ ask: { tool: 'Bash', target: 'git push origin fix/checkout-total', ts: NOW - 38_000 } }));
  fs.writeFileSync(path.join(av, 'status', `${sid}.json`), JSON.stringify({ ts: NOW, contextLeftPct: 88 }));
}
{ // 3. docs-site: Haiku, plan mode, working with two sub-agents
  const sid = uuid(), cwd = `${HOME}/projects/docs-site`, t0 = NOW - 5 * MIN;
  const tx = new Tx({ sid, cwd, branch: 'docs/getting-started', model: MODELS.sonnet });
  tx.prompt(t0, 'Plan a rewrite of the getting-started guide for the new CLI');
  tx.tool(t0 + 6000, 'Skill', { skill: 'writing-plans' });
  tx.tool(t0 + 12000, 'mcp__notion__search', { query: 'CLI onboarding notes' });
  { const top = Math.ceil(NOW / HOUR) * HOUR; // the next full hour
    tx.schedule(t0 + 20000, 'CronCreate', { cron: '0 * * * *', recurring: true, prompt: 'Look for new issues labelled docs and draft a reply to each' },
      { id: 'd0c5h1r9', humanSchedule: 'Every hour', recurring: true, durable: false, nextFireAt: top }); }
  subagent(tx, { t0: NOW - 3 * MIN, type: 'Explore', desc: 'Collect every CLI flag', task: 'List every flag the CLI accepts with its help text', model: MODELS.haiku, steps: [['Grep', { pattern: '\\.option\\(' }], ['Read', { file_path: `${cwd}/cli/src/args.ts` }]] });
  subagent(tx, { t0: NOW - 2 * MIN - 30000, type: 'general-purpose', desc: 'Find broken links', task: 'Find links in docs/ that point nowhere', model: MODELS.haiku, steps: [['Glob', { pattern: 'docs/**/*.md' }], ['Bash', { command: 'npx lychee docs/' }]],
    nested: { t0: NOW - 2 * MIN, type: 'Explore', desc: 'Check external links', task: 'Check which external links answer', model: MODELS.haiku, steps: [['WebFetch', { url: 'https://example.com' }]], finished: true, depth: 2 } });
  finish(tx, 'Getting-started rewrite plan', 'plan');
  register(sid, cwd, 'busy', t0, t0);
  fs.writeFileSync(path.join(av, 'status', `${sid}.json`), JSON.stringify({ ts: NOW, contextLeftPct: 93 }));
}
{ // 4. mobile-app: completed 25 min ago
  const sid = uuid(), cwd = `${HOME}/projects/mobile-app`, t0 = NOW - 48 * MIN;
  const tx = new Tx({ sid, cwd, branch: 'feat/offline-sync', model: MODELS.opus });
  tx.prompt(t0, 'Make offline edits sync when the app comes back online');
  const CI = 'Check the CI runs on main and summarise any new failures';
  tx.schedule(t0 + 20_000, 'CronCreate', { cron: '*/30 * * * *', recurring: true, prompt: CI }, { id: 'c1m0b5ya', humanSchedule: 'Every 30 minutes', recurring: true, durable: false, nextFireAt: NOW - 42 * MIN });
  for (let i = 0; i < 8; i++) {
    tx.tool(t0 + 60_000 + i * 90_000, pick(['Read', 'Edit', 'Bash', 'Grep']), { file_path: `${cwd}/src/sync/queue.ts`, command: 'npm test', pattern: 'navigator.onLine' });
    if (i === 3) tx.fire(NOW - 42 * MIN, 'c1m0b5ya', CI);
    // the context filled up twice mid-task and Claude Code compacted on its own (Tips → Next for you: compact by hand)
    if (i === 1) tx.command(t0 + 140_000, '/context');
    if (i === 2 || i === 6) tx.compact(t0 + 100_000 + i * 90_000, 'auto', 955_000, 48_000);
  }
  tx.tool(NOW - 27 * MIN, 'mcp__github__create_pull_request', { title: 'Offline sync queue' });
  tx.say(NOW - 25 * MIN, 'Offline edits now queue locally and sync on reconnect. PR #318 is open; all 142 tests pass.');
  tx.turnDone(NOW - 25 * MIN, 23 * MIN);
  tx.fire(NOW - 12 * MIN, 'c1m0b5ya', CI);
  tx.say(NOW - 11 * MIN, 'CI on main is green: 3 runs since the last check, no new failures.', { scale: 0.4, ctx: 885_000 });
  finish(tx, 'Offline sync queue', 'acceptEdits');
  register(sid, cwd, 'idle', t0, NOW - 25 * MIN);
  // the context is nearly full and the turn is done: the smart tip "Compact at this breakpoint" pops up
  fs.writeFileSync(path.join(av, 'status', `${sid}.json`), JSON.stringify({ ts: NOW, contextLeftPct: 8 }));
}
{ // 5. search-service: completed; its searches ran on Opus (Explore takes the main model): a smart tip suggests a Haiku searcher
  const sid = uuid(), cwd = `${HOME}/projects/search-service`, t0 = NOW - 35 * MIN;
  const tx = new Tx({ sid, cwd, branch: 'feat/typo-tolerance', model: MODELS.opus });
  tx.prompt(t0, 'Add typo tolerance to product search');
  for (const [i, desc] of ['Find the query parser', 'Find the ranking code', 'Find the search tests'].entries())
    subagent(tx, { t0: t0 + (i + 1) * 60_000, type: 'Explore', desc, task: desc, model: MODELS.opus, steps: [['Grep', { pattern: 'query' }], ['Read', { file_path: `${cwd}/src/search/query.ts` }]], finished: true });
  tx.tool(t0 + 5 * MIN, 'Edit', { file_path: `${cwd}/src/search/query.ts`, old_string: 'a', new_string: 'b' });
  tx.say(NOW - 18 * MIN, 'Typo tolerance is in: one edit allowed for words of 5+ letters. Tests pass.');
  tx.turnDone(NOW - 18 * MIN, 17 * MIN);
  finish(tx, 'Typo tolerance in search', 'acceptEdits');
  register(sid, cwd, 'idle', t0, NOW - 18 * MIN);
  fs.writeFileSync(path.join(av, 'status', `${sid}.json`), JSON.stringify({ ts: NOW, contextLeftPct: 64 }));
}

{ // 6. payments: a Workflow run (Claude Code's multi-agent tool) — Find done, Verify running, Report still to come —
  //    and a pull request a command opened (Claude Code's gitOperation record) that Claude never named in its replies
  const sid = uuid(), cwd = `${HOME}/projects/payments`, t0 = NOW - 9 * MIN;
  const tx = new Tx({ sid, cwd, branch: 'chore/release-audit', model: MODELS.opus });
  tx.meta({ type: 'permission-mode', permissionMode: 'auto' });
  tx.prompt(t0, 'Audit the payments service before the release: find issues per area, verify each, then report');
  { const id = `toolu_${uuid().replace(/-/g, '').slice(0, 22)}`;
    tx.reply(t0 + 3000, [{ type: 'tool_use', id, name: 'Bash', input: { command: 'gh pr create --fill --draft' } }]);
    tx.base('user', t0 + 6000, { toolUseResult: { stdout: 'https://github.com/acme/payments/pull/512\n', stderr: '', gitOperation: { pr: { number: 512, url: 'https://github.com/acme/payments/pull/512', action: 'created' } } },
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'https://github.com/acme/payments/pull/512' }] } }); }
  const RUN = 'wf_7c41d2e0-a9b', NAME = 'release-audit', sdir = path.join(projDir(cwd), sid);
  tx.tool(t0 + 20_000, 'Workflow', { scriptPath: `${HOME}/.claude/projects/x/${sid}/workflows/scripts/${NAME}-${RUN}.js` }, null);
  fs.mkdirSync(path.join(sdir, 'workflows', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(sdir, 'workflows', 'scripts', `${NAME}-${RUN}.js`), `export const meta = {\n  name: '${NAME}',\n  description: 'Find, verify and report issues before a release',\n  phases: [\n    { title: 'Find' },\n    { title: 'Verify' },\n    { title: 'Report' },\n  ],\n}\n`);
  const AG = [['find:api', 'Find', true, MODELS.sonnet], ['find:billing', 'Find', true, MODELS.sonnet], ['find:webhooks', 'Find', true, MODELS.sonnet], ['find:refunds', 'Find', true, MODELS.sonnet],
    ['verify:idempotency', 'Verify', true, MODELS.opus], ['verify:currency-rounding', 'Verify', false, MODELS.opus], ['verify:webhook-retries', 'Verify', false, MODELS.opus]];
  const rdir = path.join(sdir, 'subagents', 'workflows', RUN), journal = [{ type: 'launched' }];
  AG.forEach(([label, phase, done, model], i) => {
    const agentId = 'a' + crypto.createHash('sha1').update(label).digest('hex').slice(0, 16);
    const start = t0 + 25_000 + (phase === 'Find' ? i * 4000 : 4 * MIN + i * 3000);
    const sa = new Tx({ sid, cwd, branch: tx.branch, model, agentId });
    sa.prompt(start, `${label}: look for problems in this area`);
    const end = done ? start + (phase === 'Find' ? 3 * MIN : 2 * MIN) : NOW - 5000 - i * 4000;
    for (let k = 0, n = 4; k < n; k++) sa.tool(start + 3000 + (k * (end - start - 6000)) / n, pick(['Read', 'Grep', 'Bash']), { file_path: `${cwd}/src/${label.split(':')[1]}.ts`, pattern: 'amount', command: 'npm test' }, 'ok', { scale: 0.7 });
    if (done) sa.say(end, 'Done.', { scale: 0.4 });
    write(path.join(rdir, `agent-${agentId}.jsonl`), sa.lines);
    fs.writeFileSync(path.join(rdir, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', description: label, workflowPhase: phase, model }));
    journal.push({ type: 'started', key: label, agentId, label, phase });
    if (done) journal.push({ type: 'result', key: label, agentId });
  });
  write(path.join(rdir, 'journal.jsonl'), journal);
  finish(tx, 'Release audit of payments', 'auto');
  register(sid, cwd, 'busy', t0, t0);
  fs.writeFileSync(path.join(av, 'status', `${sid}.json`), JSON.stringify({ ts: NOW, effort: 'high', contextLeftPct: 82 }));
}

// ── 30 days of history ───────────────────────────────────────────────────────
const PROJECTS = ['api-gateway', 'web-shop', 'docs-site', 'mobile-app', 'infra', 'data-pipeline'];
const TASKS = ['Fix flaky checkout test', 'Upgrade to Node 24', 'Add CSV export', 'Speed up the search index', 'Refactor auth middleware', 'Write release notes', 'Investigate memory leak', 'Add dark mode', 'Migrate to the new queue', 'Clean up feature flags', 'Review open PRs', 'Add OpenTelemetry traces'];
for (let d = 29; d >= 1; d--) {
  const weekend = [0, 6].includes(new Date(NOW - d * DAY).getDay());
  const n = weekend ? Math.floor(rnd() * 2) : 2 + Math.floor(rnd() * 4);
  for (let k = 0; k < n; k++) {
    const proj = pick(PROJECTS), cwd = `${HOME}/projects/${proj}`, sid = uuid();
    const start = NOW - d * DAY - (14 - 9 * rnd()) * HOUR;
    const model = rnd() < 0.45 ? MODELS.opus : rnd() < 0.8 ? MODELS.sonnet : MODELS.haiku;
    const tx = new Tx({ sid, cwd, branch: pick(['main', `feat/${proj}-${k}`, 'fix/tests']), model });
    tx.prompt(start, pick(TASKS));
    const steps = 6 + Math.floor(rnd() * 30);
    let t = start + 3000;
    for (let i = 0; i < steps; i++) {
      if (i === 3 && rnd() < 0.5) { subagent(tx, { t0: t, type: pick(['Explore', 'general-purpose']), desc: 'Look around the codebase', task: 'Find the relevant files', model: MODELS.haiku, steps: [['Grep', { pattern: 'TODO' }], ['Read', { file_path: `${cwd}/README.md` }]], finished: true }); t += 40_000; continue; }
      tx.tool(t, pick(['Read', 'Read', 'Edit', 'Bash', 'Grep', 'Write']), { file_path: `${cwd}/src/${pick(['index.ts', 'App.tsx', 'components/Cart.tsx', 'styles/app.css', 'api/client.ts'])}`, command: pick(['npm test', 'npm test', 'git commit -am wip', 'git push']), pattern: 'x', content: 'x' }, 'ok', { scale: 1 + rnd() * 2 });
      t += 20_000 + rnd() * 120_000;
    }
    tx.say(t, 'Done.');
    tx.turnDone(t, t - start);
    finish(tx, pick(TASKS));
  }
}

// ── the official plugin marketplace, as Claude Code keeps a local copy of it (smart tips recommend from it) ──
{ const P = [['typescript-lsp', 'TypeScript/JavaScript language server for enhanced code intelligence', 'development'], ['frontend-design', 'Create distinctive, production-grade frontend interfaces with high design quality', 'development'],
    ['commit-commands', 'Commands for git commit workflows including commit, push, and PR creation', 'productivity'], ['code-review', 'Automated code review for pull requests using multiple specialized agents', 'productivity'],
    ['pyright-lsp', 'Python language server (Pyright) for type checking and code intelligence', 'development'], ['skill-creator', 'Create new skills, improve existing skills, and measure skill performance', 'development'],
    ['claude-code-setup', 'Analyze codebases and recommend tailored Claude Code automations', 'productivity']];
  const f = path.join(claude, 'plugins', 'marketplaces', 'claude-plugins-official', '.claude-plugin', 'marketplace.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ name: 'claude-plugins-official', plugins: P.map(([name, description, category]) => ({ name, description, category, author: { name: 'Anthropic' } })) }));
  fs.writeFileSync(path.join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'superpowers@claude-plugins-official': [{ scope: 'user', version: '7.0.2', installedAt: iso(NOW - 40 * DAY) }] } }));
}

// ── Claude Code's own config (the Claude Code screen): settings with hooks and a statusline, CLAUDE.md, an agent, a skill ──
{ fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({
    model: 'opus', effortLevel: 'high', alwaysThinkingEnabled: true, outputStyle: 'Explanatory',
    permissions: { defaultMode: 'acceptEdits', allow: ['Bash(npm test *)', 'Bash(git diff *)', 'Read(./src/**)', 'mcp__github'], ask: ['Bash(git push *)'], deny: ['Read(./.env)', 'Bash(rm -rf *)'] },
    hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '~/.claude/hooks/block-risky.sh', timeout: 10 }] }],
      PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx prettier --write "$CLAUDE_PROJECT_DIR" --log-level warn', timeout: 60 }] }],
      Notification: [{ matcher: 'permission_prompt|idle_prompt', hooks: [{ type: 'command', command: 'osascript -e \'display notification "Claude needs you" with title "Claude Code"\'' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'say "done"', async: true }] }],
    },
    statusLine: { type: 'command', command: "AV_WRAPPED_STATUSLINE='~/.claude/statusline.sh' sh ~/.agents-view/bin/agents-view-statusline.sh", padding: 1 },
  }, null, 2));
  fs.writeFileSync(path.join(claude, 'CLAUDE.md'), '# How I work\n\n- Write tests first; run them before you say it works.\n- Small commits, Conventional Commits.\n- Ask before adding a dependency.\n');
  fs.mkdirSync(path.join(claude, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'agents', 'code-reviewer.md'), '---\nname: code-reviewer\ndescription: Reviews a diff for bugs, missing tests and unclear names\ntools: Read, Grep, Glob, Bash\nmodel: sonnet\ncolor: blue\n---\nYou review code changes. Start with `git diff`, then read what the change touches.\n');
  fs.mkdirSync(path.join(claude, 'skills', 'release-notes'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'skills', 'release-notes', 'SKILL.md'), '---\nname: release-notes\ndescription: Writes release notes from the commits since the last tag\n---\nList the commits since the last tag and group them: features, fixes, other.\n');
  fs.mkdirSync(path.join(claude, 'commands'), { recursive: true });
  fs.writeFileSync(path.join(claude, 'commands', 'standup.md'), '---\ndescription: What I did yesterday and what is next\n---\nSum up my commits since yesterday morning.\n');
}

// ── account, limits, stats ───────────────────────────────────────────────────
fs.writeFileSync(path.join(out, 'claude.json'), JSON.stringify({ oauthAccount: { userRateLimitTier: 'default_claude_max_5x', subscriptionCreatedAt: '2026-03-01T00:00:00Z' } }));
const sec = t => Math.floor(t / 1000);
fs.writeFileSync(path.join(av, 'limits.json'), JSON.stringify({ ts: NOW, fiveHour: { usedPct: 41, resetsAt: sec(NOW + 2 * HOUR + 18 * MIN) }, sevenDay: { usedPct: 27, resetsAt: sec(NOW + 3 * DAY + 5 * HOUR) }, sevenDayOpus: { usedPct: 34, resetsAt: sec(NOW + 3 * DAY + 5 * HOUR) } }));
const hourCounts = Object.fromEntries([...Array(24)].map((_, h) => [String(h), h < 8 ? Math.round(rnd() * 3) : h < 19 ? 20 + Math.round(rnd() * 40) : Math.round(rnd() * 15)]));
fs.writeFileSync(path.join(claude, 'stats-cache.json'), JSON.stringify({ totalSessions: 412, totalMessages: 18_340, firstSessionDate: '2026-03-02', lastComputedDate: iso(NOW).slice(0, 10), hourCounts, modelUsage: {} }));
console.log(out);
