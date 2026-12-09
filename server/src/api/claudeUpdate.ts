import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Claude Code itself, through the chat helper on the host: its version, `claude update`, and `claude respawn` for an idle
 *  background session (it picks up the new version, same id and conversation). All POST: each runs a command. */
export function registerClaudeUpdate(app: FastifyInstance, o: { bridgeUrl: string; tokenFile: string; onVersion: (v: string) => void; onChange: () => void }) {
  const token = () => { try { return fs.readFileSync(o.tokenFile, 'utf8').trim() || null; } catch { return null; } };
  /** the helper's answer, or null once an error reply was sent */
  const helper = async (p: string, body: unknown, reply: any): Promise<any | null> => {
    const t = token();
    if (!t) { reply.code(503).send({ error: 'the chat helper is not running' }); return null; }
    let r: Response;
    try { r = await fetch(o.bridgeUrl + p, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(660_000) }); }
    catch { reply.code(503).send({ error: 'the chat helper is not running' }); return null; }
    const j = await r.json().catch(() => ({})) as any;
    if (r.status === 404 && j?.error === 'not found') { reply.code(409).send({ error: 'Restart the chat helper to update Claude Code from the dashboard (sh helper/bridge.sh).' }); return null; }
    if (!r.ok) { reply.code(r.status >= 500 ? 502 : r.status).send({ error: typeof j?.error === 'string' ? j.error.slice(0, 300) : 'the chat helper could not do it', ...(j?.terminal === true ? { terminal: true } : {}) }); return null; }
    return j;
  };
  const versionOf = (v: unknown) => typeof v === 'string' && VERSION.test(v) ? v : null;

  app.post('/api/claude/version', async (_req, reply) => {
    const j = await helper('/claude/version', {}, reply);
    if (!j) return reply;
    const v = versionOf(j.version);
    if (!v) return reply.code(502).send({ error: 'claude --version gave no version' });
    o.onVersion(v);
    return { version: v };
  });

  app.post('/api/claude/update', async (_req, reply) => {
    const j = await helper('/claude/update', {}, reply);
    if (!j) return reply;
    const v = versionOf(j.version);
    if (v) o.onVersion(v);
    return { ok: j.ok === true, output: typeof j.output === 'string' ? j.output.slice(-4000) : '', ...(v ? { version: v } : {}) };
  });

  app.post('/api/sessions/:id/respawn', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!UUID.test(id)) return reply.code(400).send({ error: 'bad session id' });
    const j = await helper('/session/respawn', { sessionId: id }, reply);
    if (!j) return reply;
    o.onChange();
    return { ok: true };
  });
}
