import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { Repo } from '../db/repo.js';
import { redact } from '../ingest/redact.js';

/** a cloud session id as Claude Code prints it, and its link */
const CLOUD_ID = /^session_[A-Za-z0-9]{8,80}$/;
const linkOf = (id: string) => `https://claude.ai/code/${id}`;
const textOk = (t: unknown): t is string => typeof t === 'string' && t.trim().length > 0 && t.length <= 20000;

/** Cloud sessions (claude --cloud) started from the dashboard: the chat helper starts them and sends follow-ups; Claude Code
 *  keeps nothing of them on this computer, so the list is the dashboard's own (task and title redacted). */
export function registerCloud(app: FastifyInstance, o: { repo: Repo; now: () => number; bridgeUrl: string; tokenFile: string }) {
  const { repo } = o;
  const token = () => { try { return fs.readFileSync(o.tokenFile, 'utf8').trim() || null; } catch { return null; } };
  /** the helper's answer, or the reply already sent */
  const helper = async (p: string, body: unknown, reply: any): Promise<any | null> => {
    const t = token();
    if (!t) { reply.code(503).send({ error: 'the chat helper is not running' }); return null; }
    let r: Response;
    try { r = await fetch(o.bridgeUrl + p, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify(body) }); }
    catch { reply.code(503).send({ error: 'the chat helper is not running' }); return null; }
    const j = await r.json().catch(() => ({})) as any;
    if (r.status === 404 && j?.error === 'not found') { reply.code(409).send({ error: 'Restart the chat helper to run sessions in the cloud (sh helper/bridge.sh).' }); return null; }
    if (!r.ok) { reply.code(r.status >= 500 ? 502 : r.status).send({ error: typeof j?.error === 'string' ? j.error.slice(0, 300) : 'the chat helper could not do it' }); return null; }
    return j;
  };

  app.get('/api/cloud', async () => ({ sessions: repo.cloudSessions() }));

  app.post('/api/cloud', async (req, reply) => {
    const b = (req.body ?? {}) as { cwd?: unknown; task?: unknown; model?: unknown };
    if (typeof b.cwd !== 'string' || !b.cwd.startsWith('/') || b.cwd.includes('\0') || b.cwd.length > 1024) return reply.code(400).send({ error: 'bad folder' });
    if (!textOk(b.task) || b.task.trim().startsWith('-')) return reply.code(400).send({ error: 'bad task' });
    if (b.model !== undefined && b.model !== '' && (typeof b.model !== 'string' || !/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/.test(b.model))) return reply.code(400).send({ error: 'bad model' });
    const j = await helper('/cloud/start', { cwd: b.cwd, task: b.task.trim(), ...(b.model ? { model: b.model } : {}) }, reply);
    if (!j) return reply;
    if (typeof j.id !== 'string' || !CLOUD_ID.test(j.id) || j.url !== linkOf(j.id)) return reply.code(502).send({ error: 'Claude Code answered without a cloud session link' });
    const title = redact(typeof j.title === 'string' && j.title.trim() ? j.title.trim().slice(0, 200) : b.task.trim().split('\n')[0]!.slice(0, 80));
    repo.addCloudSession({ id: j.id, title, cwd: b.cwd, task: redact(b.task.trim()) }, o.now());
    return repo.cloudSession(j.id);
  });

  app.post('/api/cloud/:id/message', async (req, reply) => {
    const { id } = req.params as { id: string };
    const c = CLOUD_ID.test(id) ? repo.cloudSession(id) : null;
    if (!c) return reply.code(404).send({ error: 'not a cloud session started here' });
    const b = (req.body ?? {}) as { message?: unknown };
    if (!textOk(b.message)) return reply.code(400).send({ error: 'bad message' });
    const j = await helper('/cloud/message', { id, message: b.message, cwd: c.cwd }, reply);
    if (!j) return reply;
    repo.touchCloudSession(id, o.now());
    return { ok: true };
  });

  app.delete('/api/cloud/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!repo.removeCloudSession(id)) return reply.code(404).send({ error: 'not on the list' });
    return { ok: true };
  });
}
