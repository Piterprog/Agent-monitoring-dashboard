import { appVersion } from '../update/updateCheck.js';
import { HOOK_STOPS, HOOK_VERSION, newestHookVersion } from '../ingest/hookVersion.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { PassThrough, Readable, Transform, pipeline } from 'node:stream';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import type { LiveState } from '../live/liveState.js';
import type { Repo } from '../db/repo.js';
import { CHAT_EFFORTS } from '@av/shared';
import { redact, redactUrl } from '../ingest/redact.js';

/** the modes the dashboard offers (never bypassPermissions) */
const CHAT_MODES = ['ask', 'edits', 'auto', 'plan'];
/** empty or one of Claude Code's levels; anything else is refused */
/** pictures with a message: png / jpeg / gif / webp as base64, at most 5, 5 MB each (the helper checks the same) */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const badImages = (v: unknown) => v !== undefined && (!Array.isArray(v) || v.length > 5 || v.some((i: { mediaType?: unknown; data?: unknown }) => !i || !IMAGE_TYPES.includes(i.mediaType as string) || typeof i.data !== 'string' || !i.data || i.data.length > 7_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(i.data)));
/** big enough for 5 pictures */
const PICTURES_BODY = 40 * 1024 * 1024;
const badEffort = (e: unknown) => e !== undefined && e !== '' && !(CHAT_EFFORTS as readonly unknown[]).includes(e);

/** Chat with an existing session through the host bridge (helper/bridge.mjs). The browser never sees the token. */
/** the chat helper was started from another checkout than this dashboard (an update not followed by its restart),
 *  or is too old to say its version: the chat still works mostly, but newer requests may not */
export const helperOutdated = (app: string, h: { version?: string }) => !h.version || h.version !== app;

export function registerChat(app: FastifyInstance, cfg: Config, live: LiveState, now: () => number, onChange: () => void = () => {}, repo?: Repo): void {
  /** a session name: plain text, 1–80 characters once trimmed (as the chat helper checks) */
  const nameOk = (n: unknown): n is string => typeof n === 'string' && n.length <= 200 && !/[\x00-\x1f\x7f]/.test(n) && n.trim().length >= 1 && n.trim().length <= 80;
  const token = () => { try { return fs.readFileSync(cfg.bridgeTokenFile, 'utf8').trim() || null; } catch { return null; } };
  const call = (p: string, init: RequestInit = {}, t = token()) =>
    fetch(cfg.bridgeUrl + p, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` } });

  /** running chats by conversation (card id): the ids they run under and the Allow / Deny questions still open */
  const active = new Map<string, { ids: Set<string>; asked: Set<string> }>();
  const setWaiting = (key: string) => {
    const a = active.get(key);
    if (a) for (const id of a.ids) live.setChatWaiting(id, a.asked.size > 0, now());
    onChange();
  };

  /** the slash commands Claude Code reported at the start of the last chat (names only), for the message box's / list */
  let slash: string[] = [];
  /** your own slash commands and skills, read from ~/.claude (read-only): a new one made in Claude Code → Agents & skills
   *  is in the list at once, before any chat reports it */
  const ownCommands = (): string[] => {
    const out: string[] = [];
    try { for (const n of fs.readdirSync(path.join(cfg.claudeDir, 'commands'))) if (/^[A-Za-z0-9_][\w.-]{0,63}\.md$/.test(n)) out.push(n.slice(0, -3)); } catch { /* none */ }
    try { for (const n of fs.readdirSync(path.join(cfg.claudeDir, 'skills'))) if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(n) && fs.existsSync(path.join(cfg.claudeDir, 'skills', n, 'SKILL.md'))) out.push(n); } catch { /* none */ }
    return out;
  };
  app.get('/api/chat/commands', async () => ({ names: [...new Set([...slash, ...ownCommands()])] }));

  app.get('/api/chat/status', async () => {
    const t = token();
    if (!t) return { available: false, reason: 'no-token' };
    try {
      const r = await call('/health', { signal: AbortSignal.timeout(1500) }, t);
      if (!r.ok) return { available: false, reason: r.status === 401 ? 'bad-token' : 'not-running' };
      const h = await r.json() as { running?: string[]; version?: string; approvals?: boolean };
      void adopt(h.running ?? []); // runs this server does not follow (it restarted meanwhile): follow them again
      return { available: true, ...(h.running?.length ? { running: h.running } : {}), ...(helperOutdated(appVersion(), h) ? { outdated: true } : {}), ...(h.approvals === true ? { approvals: true } : {}),
        // a run would be a Claude Code background session (see bgAnswerable)
        ...(h.approvals === true && (newestHookVersion(cfg.modesDir) ?? 0) >= HOOK_VERSION ? { background: true } : {}),
        // a scheduled task can be stopped from here (the installed hook reads stops)
        ...((newestHookVersion(cfg.modesDir) ?? 0) >= HOOK_STOPS ? { stops: true } : {}) };
    } catch (e) {
      // refused = nothing listens; no answer at all = something drops the packets — on native Linux Docker, a host firewall
      // (ufw, firewalld) between the container and the helper on the Docker bridge address
      return { available: false, reason: (e as Error)?.name === 'TimeoutError' ? 'no-answer' : 'not-running' };
    }
  });

  /** Follow a run the bridge started: the card is Working, an Allow / Deny question makes it "Approval needed", a new copy
   *  (fork) becomes a branch of the conversation; when the stream ends, wait for the bridge to finish the run. */
  const relay = (r: Response, t: { root: string; resume: string; fork: boolean }): Transform => {
    const running = new Set([t.root, t.resume]);
    for (const id of running) live.setChat(id, true, now());
    const asked = new Set<string>();
    active.set(t.root, { ids: running, asked });
    onChange();
    // watch the stream: a new copy (fork) becomes a branch of the conversation; an Allow / Deny question makes the card "Approval needed"
    let seen = !t.fork, listed = false, buf = ''; // listed: the init's slash commands are read once, copy or not
    const text = new StringDecoder('utf8'); // a character split between two chunks stays whole
    const tap = new Transform({
      transform(chunk, _enc, cb) {
        // only complete lines: a line cut in two by the network must not be missed
        buf += text.write(chunk);
        const end = buf.lastIndexOf('\n');
        if (end >= 0) {
          for (const line of buf.slice(0, end).split('\n')) {
            const init = (!seen || !listed) && line.includes('"init"'), ask = line.includes('"can_use_tool"'), answered = line.includes('"bridge_answered"');
            if (!init && !ask && !answered) continue;
            let o: { type?: string; subtype?: string; session_id?: string; slash_commands?: unknown; terminal_slash_commands?: unknown; request_id?: string; request?: { subtype?: string } } | null = null;
            try { o = JSON.parse(line); } catch { /* not JSON */ }
            // answered (here, in another tab, or before a restart — a replay has it): no longer a reason for Approval needed
            if (o?.type === 'bridge_answered' && typeof o.request_id === 'string') { if (asked.delete(o.request_id)) setWaiting(t.root); continue; }
            if (o?.type === 'control_request' && o.request?.subtype === 'can_use_tool' && typeof o.request_id === 'string') { asked.add(o.request_id); setWaiting(t.root); continue; }
            const id = o?.type === 'system' && o.subtype === 'init' ? o.session_id : undefined;
            if (o?.type === 'system' && o.subtype === 'init' && Array.isArray(o.slash_commands)) {
              listed = true;
              // terminal-only ones (doctor, color …) and internal ones (__x) do not run in a chat
              const term = new Set(Array.isArray(o.terminal_slash_commands) ? o.terminal_slash_commands : []);
              const names = o.slash_commands.filter((n): n is string => typeof n === 'string' && /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$/.test(n) && !term.has(n)).slice(0, 500);
              if (names.length) slash = names;
            }
            if (id && !seen && /^[0-9a-f-]{36}$/.test(id)) {
              seen = true;
              if (id !== t.resume) { live.setForkOf(id, t.root); repo?.setForkOf(id, t.root); running.add(id); live.setChat(id, true, now()); onChange(); }
            }
          }
          buf = buf.slice(end + 1);
        }
        if (buf.length > 200_000) buf = buf.slice(-2000);
        cb(null, chunk);
      },
    });
    // pipeline (not pipe): a dropped bridge connection ends this reply instead of crashing the server
    const src = Readable.fromWeb(r.body as never);
    pipeline(src, tap, err => { if (err) tap.destroy(); });
    tap.on('close', () => { src.destroy(); void untilDone(t.root, () => [...running]); });
    return tap;
  };
  /** Follow runs the helper has that this server does not (it restarted while they went on — a Docker rebuild, an update):
   *  their replay sets the card Working, a question still open makes it Approval needed, and their end is seen again. */
  const adopting = new Set<string>();
  const adopt = async (ids: string[]) => {
    for (const id of ids) {
      if (active.has(id) || adopting.has(id) || !/^[0-9a-f-]{36}$/.test(id)) continue;
      adopting.add(id);
      try {
        const r = await call(`/attach?sessionId=${id}`, { signal: AbortSignal.timeout(5000) });
        if (r.ok && r.body && !active.has(id)) relay(r, { root: id, resume: id, fork: false }).resume();
        else void r.body?.cancel().catch(() => {});
      } catch { /* the helper is gone or busy: the next status asks again */ } finally { adopting.delete(id); }
    }
  };
  // at start: no page has to be open for a run that is still going to count (Working, Approval needed)
  const first = setTimeout(() => {
    void call('/health', { signal: AbortSignal.timeout(3000) }).then(r => (r.ok ? r.json() : {})).then(h => adopt((h as { running?: string[] }).running ?? [])).catch(() => {});
  }, 1500);
  first.unref?.();
  app.addHook('onClose', async () => clearTimeout(first));

  /** The browser's copy of a run: closing the tab ends only this copy — the server reads the run to its end,
   *  so a question asked with nobody watching still makes the card "Approval needed". */
  const browserCopy = (tap: Transform) => {
    const out = new PassThrough();
    tap.on('data', c => { if (!out.destroyed) out.write(c); });
    tap.on('end', () => out.end());
    tap.on('close', () => { if (!out.writableEnded) out.end(); });
    return out;
  };

  /** A Claude Code background session asks only through the hook: run as one only when the dashboard can answer its
   *  prompts (answering on in the helper, a current hook). Otherwise the chat way, whose Allow / Deny shows in the chat
   *  (--permission-prompt-tool stdio). */
  const bgAnswerable = async () => (await bgBlocker()) === null;
  /** why a run cannot be a background session: an old hook, answering off (or the helper not answering); null = it can */
  const bgBlocker = async (): Promise<'old-hook' | 'answers-off' | null> => {
    if ((newestHookVersion(cfg.modesDir) ?? 0) < HOOK_VERSION) return 'old-hook';
    try { const h = await (await call('/health', { signal: AbortSignal.timeout(3000) })).json() as { approvals?: boolean }; return h.approvals === true ? null : 'answers-off'; } catch { return 'answers-off'; }
  };
  app.post('/api/chat', { bodyLimit: PICTURES_BODY }, async (req, reply) => {
    const b = (req.body ?? {}) as { sessionId?: string; message?: string; model?: string; mode?: string; effort?: string; images?: unknown; background?: unknown; takeOver?: unknown };
    if (badImages(b.images)) return reply.code(400).send({ error: 'bad images' });
    if (typeof b.sessionId !== 'string') return reply.code(400).send({ error: 'bad sessionId' });
    if (b.takeOver !== undefined && typeof b.takeOver !== 'boolean') return reply.code(400).send({ error: 'bad takeOver' });
    if (badEffort(b.effort)) return reply.code(400).send({ error: 'bad effort' });
    // one conversation = the original and its dashboard chat branches (copies); the message goes to its newest part:
    // in place when nothing has it open, else into a new copy (two processes appending to one transcript split it)
    const lt = live.chatTarget(b.sessionId);
    const ht = lt ? null : repo?.chatTarget(b.sessionId) ?? null; // an older closed session known only from History
    const t = lt ?? (ht ? { root: ht.root, resume: ht.resume, fork: false } : null);
    const card = live.snapshot(now()).sessions.find(x => x.id === t?.root);
    const cwd = card?.cwd ?? (t ? live.cwdOf(t.root) : undefined) ?? ht?.cwd;
    if (!t || !cwd) return reply.code(404).send({ error: 'session not found' });
    if (card && (card.status === 'running' || card.status === 'waiting') && !(b.background === true && !b.images && card.status === 'waiting' && live.answersJob(card.id))) return reply.code(409).send({ error: 'the session is busy — wait until it is your turn' });
    // as Claude Code's own background session (listed in claude agents and /resume); pictures still go the chat way.
    // A helper too old to know it answers "not found": the chat way, as before.
    if (b.background === true && !b.images && !active.has(t.root) && (live.answersJob(card?.id ?? '') || await bgAnswerable())) {
      // Write into this session (the person chose it): the session open in its terminal itself, not a copy — the helper
      // closes Claude Code there first (one Ctrl+C) and continues it under its own id
      const takeOver = b.takeOver === true && live.inTerminal(t.root);
      let bg: Response;
      try {
        bg = await call('/bg/message', { method: 'POST', body: JSON.stringify({ sessionId: takeOver ? t.root : t.resume, cwd, message: b.message, model: b.model || undefined, mode: b.mode, effort: b.effort || undefined, ...(takeOver ? { takeOver: true } : {}) }) });
      } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
      const o = await bg.json().catch(() => ({})) as { error?: string; sessionId?: string; copy?: boolean };
      if (bg.ok && typeof o.sessionId === 'string') {
        if (o.copy) { live.setForkOf(o.sessionId, t.root); repo?.setForkOf(o.sessionId, t.root); onChange(); }
        reply.header('content-type', 'application/x-ndjson').header('cache-control', 'no-store');
        return reply.send(JSON.stringify({ type: 'bridge_bg', sessionId: o.sessionId, copy: !!o.copy }) + '\n');
      }
      if (!(bg.status === 404 && o.error === 'not found')) return reply.code(bg.status === 401 ? 503 : bg.status).send(o.error ? { error: o.error } : { error: 'bridge error' });
    }
    let r: Response;
    try {
      // runs are keyed by the conversation (the card's id): answer / stop / attach use that id whatever part runs
      r = await call('/chat', { method: 'POST', body: JSON.stringify({ sessionId: t.resume, key: t.root, cwd, message: b.message, model: b.model || undefined, mode: b.mode, effort: b.effort || undefined, ...(b.images ? { images: b.images } : {}), fork: t.fork }) });
    } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    if (!r.ok || !r.body) return reply.code(r.status === 401 ? 503 : r.status).send(await r.json().catch(() => ({ error: 'bridge error' })));
    reply.header('content-type', 'application/x-ndjson').header('cache-control', 'no-store');
    return reply.send(browserCopy(relay(r, t)));
  });

  /** Start a new session in a folder of yours: the server makes the id, the bridge checks the folder and runs `claude --session-id`.
   *  The answer is the id at once; the server reads the run itself and the browser follows it like any chat (attach). */
  app.post('/api/sessions/new', { bodyLimit: PICTURES_BODY }, async (req, reply) => {
    const b = (req.body ?? {}) as { cwd?: unknown; message?: unknown; model?: unknown; mode?: unknown; effort?: unknown; images?: unknown; trust?: unknown; name?: unknown; background?: unknown; remote?: unknown };
    if (badImages(b.images)) return reply.code(400).send({ error: 'bad images' });
    if (badEffort(b.effort)) return reply.code(400).send({ error: 'bad effort' });
    if (b.remote !== undefined && typeof b.remote !== 'boolean') return reply.code(400).send({ error: 'bad remote' });
    if (b.trust !== undefined && typeof b.trust !== 'boolean') return reply.code(400).send({ error: 'bad trust' });
    if (b.name !== undefined && b.name !== '' && !nameOk(b.name)) return reply.code(400).send({ error: 'bad name' });
    if (typeof b.cwd !== 'string' || !b.cwd.startsWith('/') || b.cwd.includes('\0') || b.cwd.length > 1024) return reply.code(400).send({ error: 'bad folder' });
    if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000) return reply.code(400).send({ error: 'bad message' });
    if (typeof b.mode !== 'string' || !CHAT_MODES.includes(b.mode)) return reply.code(400).send({ error: 'bad mode' });
    if (b.model !== undefined && b.model !== '' && (typeof b.model !== 'string' || !/^[a-z0-9.\-[\]]{1,64}$/.test(b.model))) return reply.code(400).send({ error: 'bad model' });
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : undefined;
    // a real Claude Code background session (claude --bg): Claude Code lists it (claude agents, /resume, attach by name).
    // Pictures, a folder trusted only here, or a helper too old to know it: the dashboard's own chat run, as before.
    // asked for a background session but it runs the dashboard's way: say why (the page tells you, it used to switch silently)
    let dashboardOnly: 'old-hook' | 'answers-off' | 'old-helper' | undefined;
    const blocker = b.background === true && !b.images && b.trust !== true ? await bgBlocker() : undefined;
    if (blocker) dashboardOnly = blocker;
    if (blocker === null) {
      let bg: Response;
      try {
        bg = await call('/bg/start', { method: 'POST', body: JSON.stringify({ cwd: b.cwd, message: b.message, model: b.model || undefined, mode: b.mode, effort: b.effort || undefined, ...(name ? { name } : {}), ...(b.remote === true ? { remote: true } : {}) }) });
      } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
      const o = await bg.json().catch(() => ({})) as { error?: string; sessionId?: string; shortId?: string };
      if (bg.ok && typeof o.sessionId === 'string') { onChange(); return { sessionId: o.sessionId, background: true }; }
      // started, but Claude Code had not listed it yet: its short id (the page finds the card by it)
      if (bg.ok && typeof o.shortId === 'string' && /^[0-9a-f]{8}$/.test(o.shortId)) { onChange(); return { shortId: o.shortId, background: true }; }
      if (!(bg.status === 404 && o.error === 'not found')) return reply.code(bg.status === 401 ? 503 : bg.status).send(o.error ? { error: o.error } : { error: 'bridge error' });
      dashboardOnly = 'old-helper';
    }
    const id = crypto.randomUUID();
    let r: Response;
    try {
      r = await call('/chat', { method: 'POST', body: JSON.stringify({ new: true, sessionId: id, key: id, cwd: b.cwd, message: b.message, model: b.model || undefined, mode: b.mode, effort: b.effort || undefined, ...(b.images ? { images: b.images } : {}), ...(b.trust === true ? { trust: true } : {}), ...(name ? { name } : {}) }) });
    } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    if (!r.ok || !r.body) return reply.code(r.status === 401 ? 503 : r.status).send(await r.json().catch(() => ({ error: 'bridge error' })));
    relay(r, { root: id, resume: id, fork: false }).resume();
    return { sessionId: id, ...(dashboardOnly ? { dashboardOnly } : {}) };
  });

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  /** Fork (the chat's /fork, the ⋯ menu's Fork…): a new Claude Code background session from the conversation so far — its
   *  own card and History row, never folded into the original, which is left as it is. Only as a background session the
   *  dashboard can answer; otherwise 409 `terminal: true` with what to fork in a terminal (claude --resume <id> --fork-session). */
  app.post('/api/sessions/:id/fork', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const b = (req.body ?? {}) as { message?: unknown; model?: unknown; mode?: unknown; effort?: unknown; name?: unknown };
    if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 20000) return reply.code(400).send({ error: 'bad message' });
    if (typeof b.mode !== 'string' || !CHAT_MODES.includes(b.mode)) return reply.code(400).send({ error: 'bad mode' });
    if (badEffort(b.effort)) return reply.code(400).send({ error: 'bad effort' });
    if (b.name !== undefined && b.name !== '' && !nameOk(b.name)) return reply.code(400).send({ error: 'bad name' });
    if (b.model !== undefined && b.model !== '' && (typeof b.model !== 'string' || !/^[a-z0-9.\-[\]]{1,64}$/.test(b.model))) return reply.code(400).send({ error: 'bad model' });
    const lt = UUID_RE.test(id) ? live.chatTarget(id) : null;
    const ht = lt || !UUID_RE.test(id) ? null : repo?.chatTarget(id) ?? null;
    const t = lt ?? (ht ? { root: ht.root, resume: ht.resume } : null);
    const cwd = live.snapshot(now()).sessions.find(x => x.id === t?.root)?.cwd ?? (t ? live.cwdOf(t.root) : undefined) ?? ht?.cwd;
    if (!t || !cwd) return reply.code(404).send({ error: 'session not found' });
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : undefined;
    const terminal = { terminal: true, resume: t.resume, cwd };
    if (!await bgAnswerable()) return reply.code(409).send({ error: 'The dashboard can fork only as a background session it can answer — turn on "Answer terminal prompts and questions here" in Settings → Connections, or fork it in a terminal', ...terminal });
    let bg: Response;
    try {
      bg = await call('/bg/fork', { method: 'POST', body: JSON.stringify({ sessionId: t.resume, cwd, message: b.message, model: b.model || undefined, mode: b.mode, effort: b.effort || undefined, ...(name ? { name } : {}) }) });
    } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const o = await bg.json().catch(() => ({})) as { error?: string; sessionId?: string };
    if (bg.status === 404 && o.error === 'not found') return reply.code(409).send({ error: 'Restart the chat helper to fork from the dashboard, or fork it in a terminal', ...terminal });
    if (!bg.ok || typeof o.sessionId !== 'string') return reply.code(bg.status === 401 ? 503 : bg.ok ? 502 : bg.status).send({ error: o.error ?? 'bridge error' });
    live.setForkOf(o.sessionId, t.root, true, true); repo?.setForkOf(o.sessionId, t.root, true);
    onChange();
    return { sessionId: o.sessionId };
  });

  /** Remote Control (the dashboard's "Remote Control…"): the session continues as a Claude Code background session connected
   *  to claude.ai (`claude --resume <id> --bg --remote-control`), so it can be opened on a phone; its link then comes with the
   *  card (`remoteUrl`). Open in a terminal → 409 `terminal` (type /remote-control there) unless takeOver (Write into this
   *  session) closes that idle terminal first. Only as a background session the dashboard can answer. */
  app.post('/api/sessions/:id/remote', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const b = (req.body ?? {}) as { takeOver?: unknown };
    if (b.takeOver !== undefined && typeof b.takeOver !== 'boolean') return reply.code(400).send({ error: 'bad takeOver' });
    const lt = UUID_RE.test(id) ? live.chatTarget(id) : null;
    const ht = lt || !UUID_RE.test(id) ? null : repo?.chatTarget(id) ?? null;
    const t = lt ?? (ht ? { root: ht.root, resume: ht.resume } : null);
    const cwd = live.snapshot(now()).sessions.find(x => x.id === t?.root)?.cwd ?? (t ? live.cwdOf(t.root) : undefined) ?? ht?.cwd;
    if (!t || !cwd) return reply.code(404).send({ error: 'session not found' });
    const takeOver = b.takeOver === true && live.inTerminal(t.root);
    const sessionId = takeOver ? t.root : t.resume;
    const terminal = { terminal: true, resume: sessionId, cwd };
    if (!await bgAnswerable()) return reply.code(409).send({ error: 'The dashboard can connect only a background session it can answer — turn on "Answer terminal prompts and questions here" in Settings → Connections, or type /remote-control in the session\'s terminal', ...terminal });
    let bg: Response;
    try {
      bg = await call('/bg/remote', { method: 'POST', body: JSON.stringify({ sessionId, cwd, ...(takeOver ? { takeOver: true } : {}) }) });
    } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const o = await bg.json().catch(() => ({})) as { error?: string; sessionId?: string; already?: boolean; terminal?: boolean };
    if (bg.status === 404 && o.error === 'not found') return reply.code(409).send({ error: 'Restart the chat helper to use Remote Control from the dashboard, or type /remote-control in the session\'s terminal', ...terminal });
    if (o.terminal) return reply.code(409).send({ error: o.error ?? 'it is open in a terminal', ...terminal });
    if (!bg.ok || typeof o.sessionId !== 'string') return reply.code(bg.status === 401 ? 503 : bg.ok ? 502 : bg.status).send({ error: o.error ?? 'bridge error' });
    onChange();
    return { sessionId: o.sessionId, ...(o.already ? { already: true } : {}) };
  });

  /** your recent project folders; ones deleted since are left out — the chat helper checks the disk (the container cannot);
   *  with the helper not running the list is shown as it is */
  app.get('/api/sessions/folders', async () => {
    const all = repo?.recentFolders() ?? [];
    if (!all.length) return { folders: all };
    try {
      const r = await call('/folders/startable', { method: 'POST', body: JSON.stringify({ paths: all.slice(0, 200).map(f => f.cwd) }), signal: AbortSignal.timeout(1500) });
      if (!r.ok) return { folders: all };
      const j = (await r.json()) as { paths?: string[]; trust?: Record<string, unknown> };
      const ok = new Set(j.paths ?? []);
      const trust = (c: string) => { const t = j.trust?.[c]; return t === 'claude' || t === 'here' || t === 'none' ? { trust: t } : {}; };
      return { folders: all.filter(f => ok.has(f.cwd)).map(f => ({ ...f, ...trust(f.cwd) })) };
    } catch { return { folders: all }; }
  });

  /** Settings → answer terminal prompts here: on / off, off by default (the bridge keeps it as ~/.agents-view/approvals.on, which the hook reads) */
  app.post('/api/chat/approvals', async (req, reply) => {
    const on = (req.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') return reply.code(400).send({ error: 'bad value' });
    let r: Response;
    try { r = await call('/approvals', { method: 'POST', body: JSON.stringify({ on }), signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    if (!r.ok) return reply.code(r.status === 401 || r.status === 404 ? 503 : r.status).send(r.status === 404 ? { error: 'restart the chat helper to change this' } : await r.json().catch(() => ({ error: 'bridge error' })));
    return { approvals: on };
  });

  /** Stop a scheduled task (CronCreate job or /loop). It lives inside the Claude Code process, so nothing reaches it at once: the
   *  bridge keeps it for the hook, and the task's next run tells Claude to delete it instead of doing it (a later run is skipped). */
  app.post('/api/sessions/:id/schedules/:task/stop', async (req, reply) => {
    const { id, task } = req.params as { id: string; task: string };
    const j = live.scheduleOf(id, task);
    if (!j) return reply.code(404).send({ error: 'no such scheduled task in an open session' });
    if ((newestHookVersion(cfg.modesDir) ?? 0) < HOOK_STOPS) return reply.code(409).send({ error: 'the installed hook cannot stop scheduled tasks yet: run the install command in Settings → Connections again' });
    // only the start the dashboard knows for sure (a stored prompt is redacted and cut): the hook matches a run that begins with it
    const known = (j.prompt ?? '').split('[REDACTED]')[0].replace(/…$/, '').trim();
    if (known.length < 8) return reply.code(409).send({ error: 'its prompt is not known well enough to recognise its runs: ask in its chat to stop it' });
    let r: Response;
    try { r = await call('/schedule/stop', { method: 'POST', body: JSON.stringify({ sessionId: id, id: task, via: j.via, prompt: known }), signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    if (!r.ok) return reply.code(r.status === 401 || r.status === 404 ? 503 : r.status).send(r.status === 404 ? { error: 'restart the chat helper to stop scheduled tasks from here' } : await r.json().catch(() => ({ error: 'bridge error' })));
    live.markScheduleStop(id, task, now());
    onChange();
    return { ok: true };
  });

  /** Allow / Deny for a terminal session's permission prompt that the hook holds for the dashboard (the terminal prompt shows too;
   *  whichever answers first wins). One answer for one prompt: the bridge checks it is still the waiting one. */
  /** a card, or a chat copy folded into one (its prompt and process are answered / stopped by its own id) */
  const onCard = (id: string) => live.snapshot(now()).sessions.some(x => x.id === id || !!x.branches?.some(b => b.id === id));
  app.post('/api/sessions/:id/permission', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const b = (req.body ?? {}) as { id?: unknown; allow?: unknown; answers?: unknown };
    if (!/^[0-9A-Za-z-]{8,64}$/.test(id) || typeof b.id !== 'string' || !/^[0-9a-f]{32}$/.test(b.id) || typeof b.allow !== 'boolean') return reply.code(400).send({ error: 'bad request' });
    // the picks for a question (AskUserQuestion), in question order
    if (b.answers !== undefined && (!Array.isArray(b.answers) || b.answers.length > 4 || b.answers.some(a => typeof a !== 'string' || a.length > 1000))) return reply.code(400).send({ error: 'bad answers' });
    if (!onCard(id)) return reply.code(404).send({ error: 'session not found' });
    let r: Response;
    try { r = await call('/permission', { method: 'POST', body: JSON.stringify({ sessionId: id, id: b.id, allow: b.allow, ...(b.answers ? { answers: b.answers } : {}) }), signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' }));
    if (!r.ok) return reply.code(r.status === 401 ? 503 : r.status === 404 ? 503 : r.status).send(r.status === 404 ? { error: 'restart the chat helper to answer from the dashboard' } : j);
    return { ok: true };
  });

  /** The side panel's Changes: what git shows as changed in a session's folder, now. The bridge runs git (it alone sees your disk);
   *  the diff is masked like everything else and passed through, never stored. POST: it runs git on your computer, so it never runs from a plain link. */
  app.post('/api/sessions/:id/git', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[\w-]{1,80}$/.test(id)) return reply.code(400).send({ error: 'bad id' });
    const cwd = live.snapshot(now()).sessions.find(x => x.id === id)?.cwd ?? repo?.getSessionSummary(id)?.cwd;
    if (!cwd) return reply.code(404).send({ error: 'session not found' });
    let r: Response;
    try { r = await call('/git/changes', { method: 'POST', body: JSON.stringify({ cwd }), signal: AbortSignal.timeout(12_000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { diff?: string; error?: string };
    if (!r.ok) return reply.code(r.status === 401 ? 503 : r.status === 404 ? 503 : r.status).send(r.status === 404 ? { error: 'restart the chat helper to see git changes' } : j);
    reply.header('cache-control', 'no-store');
    return { ...j, diff: redact(j.diff ?? '') };
  });

  /** New session's folder browser: the bridge lists the folders (it alone sees your disk); each gets its session count */
  app.get('/api/folders', async (req, reply) => {
    const p = (req.query as { path?: unknown }).path;
    if (p !== undefined && (typeof p !== 'string' || p.length > 1024)) return reply.code(400).send({ error: 'bad path' });
    let r: Response;
    try { r = await call(`/folders${p ? `?path=${encodeURIComponent(p)}` : ''}`, { signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { dirs?: { name: string; path: string; git: boolean }[]; error?: string };
    if (!r.ok) return reply.code(r.status === 401 ? 503 : r.status).send(j);
    const count = new Map((repo?.recentFolders(100_000) ?? []).map(f => [f.cwd, f.sessions]));
    return { ...j, dirs: (j.dirs ?? []).map(d => ({ ...d, sessions: count.get(d.path) ?? 0 })) };
  });

  /** The browser may drop (reload, sleep, server restart) — the run goes on; status follows the bridge, not the socket. */
  const untilDone = async (id: string, ids: () => string[] = () => [id]) => {
    // as long as the bridge runs it (a long task, a question waiting up to 4 h), capped at 12 h
    // one slow or failed answer is no proof the run ended (the helper may be busy for a moment): give up after 3 in a row
    for (let i = 0, miss = 0; i < 21_600; i++) {
      try {
        const h = await (await call('/health', { signal: AbortSignal.timeout(3000) })).json() as { running?: string[] };
        if (!h.running?.includes(id)) break;
        miss = 0;
      } catch { if (++miss >= 3) break; }
      await new Promise(r => setTimeout(r, 2000));
    }
    for (const x of ids()) live.setChat(x, false, now());
    active.delete(id);
    onChange();
  };

  app.get('/api/chat/attach/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply.code(400).send({ error: 'bad id' });
    let r: Response;
    try { r = await call(`/attach?sessionId=${id}`); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    if (!r.ok || !r.body) return reply.code(r.status === 401 ? 503 : r.status).send(await r.json().catch(() => ({ error: 'bridge error' })));
    reply.header('content-type', 'application/x-ndjson').header('cache-control', 'no-store');
    const src = Readable.fromWeb(r.body as never);
    src.on('error', () => src.destroy());
    return reply.send(src);
  });

  app.post('/api/chat/answer', async (req, reply) => {
    const b = (req.body ?? {}) as { sessionId?: string; requestId?: string; allow?: boolean; answers?: unknown };
    if (typeof b.sessionId !== 'string' || !/^[0-9a-f-]{36}$/.test(b.sessionId) || typeof b.requestId !== 'string' || !b.requestId || b.requestId.length > 200)
      return reply.code(400).send({ error: 'bad request' });
    try {
      // answers: your picks when Claude asked you something (AskUserQuestion); the bridge checks their shape
      const r = await call('/answer', { method: 'POST', body: JSON.stringify({ sessionId: b.sessionId, requestId: b.requestId, allow: b.allow === true, ...(b.answers !== undefined ? { answers: b.answers } : {}) }), signal: AbortSignal.timeout(5000) });
      // answered (or no longer pending at the bridge): the card is Working again once no question is left
      const a = typeof b.sessionId === 'string' ? active.get(b.sessionId) : undefined;
      if (a && typeof b.requestId === 'string' && (r.ok || r.status === 404) && a.asked.delete(b.requestId)) setWaiting(b.sessionId!);
      return reply.code(r.status === 401 ? 503 : r.status).send(await r.json().catch(() => ({ error: 'bridge error' })));
    }
    catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
  });

  /** Rename: Claude Code's own session name (a custom-title line, as /rename writes), through the chat helper. Refused while a
   *  reply runs or while it is open in a terminal (`open: true`: there, /rename does it). */
  app.post('/api/sessions/:id/rename', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const name = ((req.body ?? {}) as { name?: unknown }).name;
    if (!UUID_RE.test(id) || !nameOk(name)) return reply.code(400).send({ error: 'a name is 1–80 characters of plain text' });
    if (!live.snapshot(now()).sessions.some(x => x.id === id) && !repo?.chatTarget(id)) return reply.code(404).send({ error: 'session not found' });
    let r: Response;
    try { r = await call('/session/rename', { method: 'POST', body: JSON.stringify({ sessionId: id, name }), signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { error?: string };
    if (r.status === 404 && j.error === 'not found') return reply.code(503).send({ error: 'restart the chat helper to rename from the dashboard' });
    return reply.code(r.status === 401 ? 503 : r.status).send(j);
  });

  /** A tip's "Add rule": one allow rule into your user settings, after you confirmed the exact change in the dashboard.
   *  The chat helper checks the rule (a plain command prefix) and writes the file; the container never does. */
  app.post('/api/settings/allow-rule', async (req, reply) => {
    const b = (req.body ?? {}) as { rule?: unknown };
    if (typeof b.rule !== 'string' || b.rule.length > 120) return reply.code(400).send({ error: 'bad rule' });
    let r: Response;
    try { r = await call('/settings/allow', { method: 'POST', body: JSON.stringify({ rule: b.rule }), signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { error?: string };
    if (r.status === 404 && j.error === 'not found') return reply.code(503).send({ error: 'restart the chat helper to add rules from the dashboard' });
    return reply.code(r.status === 401 ? 503 : r.status).send(j);
  });

  /** Claude Code → Settings: the editable keys of Claude Code's settings.json (user, project or local), read and written by
   *  the chat helper on the host (the container only reads ~/.claude). A write is the person's Apply, refused when the file
   *  changed since it was read. Nothing is stored here. */
  /** an argument list as the browser may see it: each argument redacted, the value after a secret-named flag
   *  (--api-key VALUE) and a secret-named --flag=VALUE masked whole */
  const SECRET_FLAG = /^--?[\w-]*(?:pass|token|secret|key|auth|credential|cookie)[\w-]*$/i;
  const maskArgs = (args: string[]) => args.map((a, i) => {
    if (i > 0 && SECRET_FLAG.test(args[i - 1]!) && !a.startsWith('-')) return '[REDACTED]';
    const kv = /^(--?[\w-]+)=/.exec(a);
    if (kv && SECRET_FLAG.test(kv[1]!)) return `${kv[1]}=[REDACTED]`;
    return redact(a);
  });
  const configCall = async (route: string, body: object, reply: FastifyReply, timeoutMs = 8000, shape?: (j: Record<string, unknown>) => void) => {
    let r: Response;
    try { r = await call(route, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }); } catch (e) {
      // a slow claude is not a missing helper: say which, so nobody retries what is still running
      if ((e as Error)?.name === 'TimeoutError') return reply.code(504).send({ error: 'Claude Code took too long to answer — it may still finish; look again in a moment' });
      return reply.code(503).send({ error: 'chat helper is not running' });
    }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { error?: string };
    if (r.status === 404 && j.error === 'not found') return reply.code(503).send({ error: 'The chat helper is older than this screen — restart it (Settings → Connections shows how)' });
    if (r.status === 401) return reply.code(503).send({ error: 'The chat helper does not accept the dashboard’s key — restart it (Settings → Connections shows how)' });
    // a refusal may quote what claude printed: mask anything secret-shaped before the browser sees it
    if (typeof j.error === 'string') j.error = redact(j.error);
    if (r.ok && shape) shape(j as Record<string, unknown>);
    return reply.code(r.status).header('cache-control', 'no-store').send(j);
  };
  const scopeOf = (q: { scope?: unknown; cwd?: unknown }) => q.scope === 'user' ? { scope: 'user' }
    : (q.scope === 'project' || q.scope === 'local') && typeof q.cwd === 'string' && q.cwd.startsWith('/') && q.cwd.length < 4096 ? { scope: q.scope, cwd: q.cwd } : null;
  // a permission rule may hold a secret (Bash(curl -H "x-api-key: …")): the browser gets it masked; sent back unchanged it is
  // put back from the file as it is now (the helper's hash check makes sure that is the file the browser saw)
  const RULE_KEYS = ['allow', 'ask', 'deny'] as const;
  const maskRules = (j: Record<string, unknown>) => {
    const p = (j.values as { permissions?: Record<string, unknown> } | undefined)?.permissions;
    for (const k of RULE_KEYS) if (Array.isArray(p?.[k])) p[k] = (p[k] as unknown[]).map(r => typeof r === 'string' ? redact(r) : r);
  };
  app.get('/api/claude/settings', async (req, reply) => {
    const s = scopeOf(req.query as { scope?: unknown; cwd?: unknown });
    if (!s) return reply.code(400).send({ error: 'bad scope' });
    return configCall('/config/settings/read', s, reply, 8000, maskRules);
  });
  app.post('/api/claude/settings', async (req, reply) => {
    const b = (req.body ?? {}) as { scope?: unknown; cwd?: unknown; hash?: unknown; set?: unknown };
    const s = scopeOf(b);
    if (!s) return reply.code(400).send({ error: 'bad scope' });
    if (typeof b.hash !== 'string' || !b.set || typeof b.set !== 'object' || Array.isArray(b.set)) return reply.code(400).send({ error: 'bad body' });
    const set = { ...(b.set as Record<string, unknown>) };
    const masked = RULE_KEYS.some(k => Array.isArray(set[`permissions.${k}`]) && (set[`permissions.${k}`] as unknown[]).some(r => typeof r === 'string' && r.includes('[REDACTED]')));
    if (masked) {
      let cur: { values?: { permissions?: Record<string, unknown> } };
      try { cur = await (await call('/config/settings/read', { method: 'POST', body: JSON.stringify(s), signal: AbortSignal.timeout(8000) })).json(); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
      const orig = new Map<string, string>();
      for (const k of RULE_KEYS) for (const r of (cur.values?.permissions?.[k] as unknown[] | undefined) ?? []) if (typeof r === 'string') orig.set(redact(r), r);
      for (const k of RULE_KEYS) {
        const v = set[`permissions.${k}`];
        if (!Array.isArray(v)) continue;
        const back = v.map(r => typeof r === 'string' && r.includes('[REDACTED]') ? orig.get(r) : r);
        if (back.some(r => r === undefined)) return reply.code(400).send({ error: 'Write the rule out in full — [REDACTED] is only how a hidden secret is shown' });
        set[`permissions.${k}`] = back;
      }
    }
    return configCall('/config/settings/write', { ...s, hash: b.hash, set }, reply, 8000, maskRules);
  });
  // Claude Code → Hooks: the hooks and statusline of one settings file. A command that looks like it holds a secret is masked
  // here and marked `masked` (the browser can remove it, never edit it: the secret would be lost); other handler kinds
  // (http, prompt …) come by type only, never their URL, headers or prompt
  type HookCmd = { command?: string; masked?: boolean };
  const maskCmd = (h: HookCmd) => { if (typeof h.command === 'string') { const m = redact(h.command); if (m !== h.command) { h.command = m; h.masked = true; } } };
  const shapeHooks = (j: Record<string, unknown>) => {
    for (const groups of Object.values((j.hooks ?? {}) as Record<string, { hooks?: HookCmd[] }[]>)) for (const g of groups) for (const h of g.hooks ?? []) maskCmd(h);
    if (j.statusLine) maskCmd(j.statusLine as HookCmd);
  };
  app.get('/api/claude/hooks', async (req, reply) => {
    const s = scopeOf(req.query as { scope?: unknown; cwd?: unknown });
    if (!s) return reply.code(400).send({ error: 'bad scope' });
    return configCall('/config/hooks/read', s, reply, 8000, shapeHooks);
  });
  app.post('/api/claude/hooks', async (req, reply) => {
    const b = (req.body ?? {}) as { scope?: unknown; cwd?: unknown; hash?: unknown; change?: unknown };
    const s = scopeOf(b);
    if (!s) return reply.code(400).send({ error: 'bad scope' });
    if (typeof b.hash !== 'string' || !b.change || typeof b.change !== 'object' || Array.isArray(b.change)) return reply.code(400).send({ error: 'bad body' });
    const c = b.change as { command?: unknown };
    // a masked command shown to you is never written back as text
    if (typeof c.command === 'string' && c.command.includes('[REDACTED]')) return reply.code(400).send({ error: 'this command holds a hidden secret — write it out in full, or change it in the file' });
    return configCall('/config/hooks/write', { ...s, hash: b.hash, change: b.change }, reply, 8000, shapeHooks);
  });
  // Claude Code → MCP: the servers in Claude Code's config (names of env variables and headers only, never their values);
  // what could still hold a secret (a URL's query, an argument) is masked here before the browser sees it
  app.get('/api/claude/mcp', async (req, reply) => {
    const c = cwdOf((req.query as { cwd?: unknown }).cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    let r: Response;
    try { r = await call('/config/mcp/list', { method: 'POST', body: JSON.stringify(c), signal: AbortSignal.timeout(8000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { error?: string; servers?: { url?: string; command?: string; args?: string[] }[] };
    if (r.status === 404 && j.error === 'not found') return reply.code(503).send({ error: 'restart the chat helper to manage MCP servers from here' });
    if (!r.ok) return reply.code(r.status === 401 ? 503 : r.status).send(j);
    return reply.header('cache-control', 'no-store').send({ servers: (j.servers ?? []).map(s => ({ ...s, ...(s.url !== undefined ? { url: redactUrl(s.url) } : {}), ...(s.command !== undefined ? { command: redact(s.command) } : {}), ...(s.args ? { args: maskArgs(s.args) } : {}) })) });
  });
  app.post('/api/claude/mcp', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const c = cwdOf(b.cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    const { scope, name, transport, url, command, args, env, headers } = b;
    return configCall('/config/mcp/add', { ...c, scope, name, transport, url, command, args, env, headers }, reply, 70_000);
  });
  app.post('/api/claude/mcp/remove', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const c = cwdOf(b.cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    return configCall('/config/mcp/remove', { ...c, scope: b.scope, name: b.name }, reply, 70_000);
  });
  // Claude Code → Plugins: installed and available plugins and the marketplaces, through claude plugin (it takes a while)
  // a marketplace added from a URL with a token in it: never shown back (user:password and the query go)
  const maskSources = (j: Record<string, unknown>) => {
    if (Array.isArray(j.marketplaces)) for (const m of j.marketplaces as { source?: unknown }[]) if (typeof m?.source === 'string') m.source = /^[a-z][a-z0-9+.-]*:\/\//i.test(m.source) ? redactUrl(m.source) : redact(m.source);
  };
  app.get('/api/claude/plugins', async (req, reply) => {
    const c = cwdOf((req.query as { cwd?: unknown }).cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    return configCall('/config/plugins/list', c, reply, 120_000, maskSources);
  });
  app.post('/api/claude/plugins', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const c = cwdOf(b.cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    return configCall('/config/plugins/action', { ...c, action: b.action, id: b.id, scope: b.scope, ...(b.acceptCommand !== undefined ? { acceptCommand: b.acceptCommand } : {}) }, reply, 320_000, maskSources);
  });
  app.post('/api/claude/marketplaces', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    return configCall('/config/marketplace/action', { action: b.action, source: b.source, name: b.name }, reply, 320_000, maskSources);
  });
  // Claude Code → Memory: CLAUDE.md, rules and auto memory (yours, and one project folder's)
  const cwdOf = (c: unknown) => (c === undefined || c === '' ? {} : typeof c === 'string' && c.startsWith('/') && c.length < 4096 ? { cwd: c } : null);
  app.get('/api/claude/memory', async (req, reply) => {
    const c = cwdOf((req.query as { cwd?: unknown }).cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    return configCall('/config/memory/list', c, reply);
  });
  app.get('/api/claude/memory/file', async (req, reply) => {
    const q = req.query as { cwd?: unknown; path?: unknown };
    const c = cwdOf(q.cwd);
    if (!c || typeof q.path !== 'string' || q.path.length > 4096) return reply.code(400).send({ error: 'bad path' });
    return configCall('/config/memory/read', { ...c, path: q.path }, reply);
  });
  // a file of up to 512 K characters, 3 bytes each in some scripts (the helper checks the characters)
  const FILE_BODY = 2_000_000;
  app.post('/api/claude/memory/file', { bodyLimit: FILE_BODY }, async (req, reply) => {
    const b = (req.body ?? {}) as { cwd?: unknown; path?: unknown; hash?: unknown; text?: unknown };
    const c = cwdOf(b.cwd);
    if (!c || typeof b.path !== 'string' || typeof b.hash !== 'string' || typeof b.text !== 'string') return reply.code(400).send({ error: 'bad body' });
    return configCall('/config/memory/write', { ...c, path: b.path, hash: b.hash, text: b.text }, reply);
  });

  // Claude Code → Agents & skills: agents, skills, slash commands and output styles (yours, and one project folder's)
  app.get('/api/claude/defs', async (req, reply) => {
    const c = cwdOf((req.query as { cwd?: unknown }).cwd);
    if (!c) return reply.code(400).send({ error: 'bad cwd' });
    return configCall('/config/defs/list', c, reply);
  });
  app.get('/api/claude/defs/file', async (req, reply) => {
    const q = req.query as { cwd?: unknown; path?: unknown };
    const c = cwdOf(q.cwd);
    if (!c || typeof q.path !== 'string' || q.path.length > 4096) return reply.code(400).send({ error: 'bad path' });
    return configCall('/config/defs/read', { ...c, path: q.path }, reply);
  });
  app.post('/api/claude/defs/file', { bodyLimit: FILE_BODY }, async (req, reply) => {
    const b = (req.body ?? {}) as { cwd?: unknown; path?: unknown; hash?: unknown; text?: unknown };
    const c = cwdOf(b.cwd);
    if (!c || typeof b.path !== 'string' || typeof b.hash !== 'string' || typeof b.text !== 'string') return reply.code(400).send({ error: 'bad body' });
    return configCall('/config/defs/write', { ...c, path: b.path, hash: b.hash, text: b.text }, reply);
  });
  app.post('/api/claude/defs/delete', async (req, reply) => {
    const b = (req.body ?? {}) as { cwd?: unknown; path?: unknown; hash?: unknown };
    const c = cwdOf(b.cwd);
    if (!c || typeof b.path !== 'string' || typeof b.hash !== 'string') return reply.code(400).send({ error: 'bad body' });
    return configCall('/config/defs/delete', { ...c, path: b.path, hash: b.hash }, reply);
  });

  /** Stop session: Ctrl+C for a session open in a terminal or in the background (the chat helper checks it is that very
   *  Claude Code process). Claude Code ends it as usual; it can be resumed. POST only: never from a plain link. */
  app.post('/api/sessions/:id/stop', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!UUID_RE.test(id)) return reply.code(400).send({ error: 'bad request' });
    if (!onCard(id)) return reply.code(404).send({ error: 'session not found' });
    let r: Response;
    try { r = await call('/session/stop', { method: 'POST', body: JSON.stringify({ sessionId: id }), signal: AbortSignal.timeout(5000) }); } catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
    const j = await r.json().catch(() => ({ error: 'bridge error' })) as { error?: string };
    // an older chat helper has no such command
    if (r.status === 404 && j.error === 'not found') return reply.code(503).send({ error: 'restart the chat helper to stop sessions from the dashboard' });
    if (!r.ok) return reply.code(r.status === 401 ? 503 : r.status).send(j);
    return { ok: true };
  });

  app.post('/api/chat/stop', async (req, reply) => {
    const b = (req.body ?? {}) as { sessionId?: string };
    if (typeof b.sessionId !== 'string' || !/^[0-9a-f-]{36}$/.test(b.sessionId)) return reply.code(400).send({ error: 'bad id' });
    try { const r = await call('/stop', { method: 'POST', body: JSON.stringify({ sessionId: b.sessionId }), signal: AbortSignal.timeout(5000) }); return reply.code(r.status === 401 ? 503 : r.status).send(await r.json().catch(() => ({ error: 'bridge error' }))); }
    catch { return reply.code(503).send({ error: 'chat helper is not running' }); }
  });
}
