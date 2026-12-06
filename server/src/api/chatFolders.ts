import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { CHAT_FOLDER_COLORS, type ChatFolderColor } from '@av/shared';
import type { Repo } from '../db/repo.js';

const MAX_FOLDERS = 100;
const isColor = (c: unknown): c is ChatFolderColor => typeof c === 'string' && (CHAT_FOLDER_COLORS as readonly string[]).includes(c);
const cleanName = (n: unknown) => (typeof n === 'string' ? n.trim() : '');
const nameOk = (n: string) => n.length >= 1 && n.length <= 40;

/** The Chats screen's folders: made, renamed, recolored and removed by you; a session sits in at most one. */
export function registerChatFolders(app: FastifyInstance, o: { repo: Repo; now: () => number }) {
  const { repo } = o;
  app.get('/api/chat-folders', async () => repo.chatFolders());

  app.post('/api/chat-folders', async (req, reply) => {
    const b = (req.body ?? {}) as { name?: unknown; color?: unknown };
    const name = cleanName(b.name);
    if (!nameOk(name)) return reply.code(400).send({ error: 'name must be 1–40 characters' });
    if (!isColor(b.color)) return reply.code(400).send({ error: 'unknown color' });
    if (repo.chatFolders().folders.length >= MAX_FOLDERS) return reply.code(400).send({ error: 'too many folders' });
    const f = { id: randomUUID(), name, color: b.color };
    repo.addChatFolder(f, o.now());
    return f;
  });

  app.patch('/api/chat-folders/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!repo.chatFolder(id)) return reply.code(404).send({ error: 'no such folder' });
    const b = (req.body ?? {}) as { name?: unknown; color?: unknown };
    const p: { name?: string; color?: ChatFolderColor } = {};
    if (b.name !== undefined) { const n = cleanName(b.name); if (!nameOk(n)) return reply.code(400).send({ error: 'name must be 1–40 characters' }); p.name = n; }
    if (b.color !== undefined) { if (!isColor(b.color)) return reply.code(400).send({ error: 'unknown color' }); p.color = b.color; }
    repo.updateChatFolder(id, p);
    return repo.chatFolder(id);
  });

  app.delete('/api/chat-folders/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!repo.chatFolder(id)) return reply.code(404).send({ error: 'no such folder' });
    repo.deleteChatFolder(id);
    return { ok: true };
  });

  /** a project's color (a folder on disk, as the Chats list groups it); color null takes it away */
  app.put('/api/chat-folders/project-color', async (req, reply) => {
    const b = (req.body ?? {}) as { cwd?: unknown; color?: unknown };
    if (typeof b.cwd !== 'string' || !b.cwd.startsWith('/') || b.cwd.length > 1024 || b.cwd.includes('\0')) return reply.code(400).send({ error: 'bad folder' });
    if (b.color !== null && !isColor(b.color)) return reply.code(400).send({ error: 'unknown color' });
    if (b.color !== null && Object.keys(repo.chatFolders().projects ?? {}).length >= 500 && !repo.chatFolders().projects?.[b.cwd]) return reply.code(400).send({ error: 'too many project colors' });
    repo.setProjectColor(b.cwd, b.color);
    return { ok: true };
  });

  app.put('/api/chat-folders/items/:sessionId', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    if (!sessionId || sessionId.length > 200) return reply.code(400).send({ error: 'bad session id' });
    const folderId = ((req.body ?? {}) as { folderId?: unknown }).folderId;
    if (folderId !== null && typeof folderId !== 'string') return reply.code(400).send({ error: 'folderId must be a folder id or null' });
    if (folderId !== null && !repo.chatFolder(folderId)) return reply.code(404).send({ error: 'no such folder' });
    repo.setChatFolder(sessionId, folderId);
    return { ok: true };
  });
}
