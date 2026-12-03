import type { FastifyInstance } from 'fastify';
import type { TipEngine } from '../tips/engine.js';
import { LIBRARY, RULES } from '../tips/catalog.js';

const ACTIONS = new Set(['dismiss', 'snooze', 'acted', 'shown'] as const);
type Action = 'dismiss' | 'snooze' | 'acted' | 'shown';

const PICKED: Record<string, (subject: string) => string> = {
  'plugin-match': s => `Installed ${s}`,
  'ctx-high': () => 'Compacted at a breakpoint of your choosing',
  'agents-cheap-search': () => 'Searches moved to a lighter model',
};

/** Smart tips: the Library, and the user's choices on a tip or a whole rule. */
export function registerTips(app: FastifyInstance, o: { tips: TipEngine; now: () => number; onChange: () => void }) {
  app.get('/api/tips/library', async () => ({ entries: LIBRARY }));

  app.get('/api/tips/muted', async () => ({ rules: o.tips.muted().filter(r => RULES[r]).map(rule => ({ rule, title: RULES[rule]!.title })) }));

  app.get('/api/tips/picked', async () => ({
    picked: o.tips.picked(o.now()).map(p => ({ ...p, text: (PICKED[p.rule] ?? (() => RULES[p.rule]?.title ?? p.rule))(p.subject) })),
  }));

  app.post('/api/tips/rules/:rule/:op', async (req, reply) => {
    const { rule, op } = req.params as { rule: string; op: string };
    if (!RULES[rule]) return reply.code(404).send({ error: 'unknown rule' });
    if (op === 'mute') o.tips.mute(rule);
    else if (op === 'unmute') o.tips.unmute(rule);
    else return reply.code(400).send({ error: 'op must be mute or unmute' });
    o.onChange();
    return { ok: true };
  });

  app.post('/api/tips/:key/:action', async (req, reply) => {
    const { key, action } = req.params as { key: string; action: string };
    if (!ACTIONS.has(action as Action)) return reply.code(400).send({ error: 'action must be dismiss, snooze, acted or shown' });
    if (!key || key.length > 400) return reply.code(400).send({ error: 'bad key' });
    if (!RULES[key.split(':')[0]!]) return reply.code(404).send({ error: 'unknown rule' });
    if (action === 'shown') { const first = o.tips.claim(key, o.now()); o.onChange(); return { ok: true, first }; }
    o.tips.act(key, action as Action, o.now());
    o.onChange();
    return { ok: true };
  });
}
