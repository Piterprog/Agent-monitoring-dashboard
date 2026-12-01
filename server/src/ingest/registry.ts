import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionStatus } from '@av/shared';

export interface SessionRegistryEntry {
  pid: number; sessionId: string; cwd: string; name?: string; nameSource?: string; nameSince?: number; kind?: string; waitingFor?: string;
  status: SessionStatus; startedAt: number; updatedAt: number;
}

const MAP: Record<string, SessionStatus> = { busy: 'running', waiting: 'waiting', idle: 'idle' };

export async function readRegistry(dir: string, now: number, staleAfterMs: number): Promise<SessionRegistryEntry[]> {
  let files: string[];
  try { files = (await fs.readdir(dir)).filter(f => f.endsWith('.json')); } catch { return []; }
  const out: SessionRegistryEntry[] = [];
  await Promise.all(files.map(async f => {
    try {
      const j = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
      if (typeof j.sessionId !== 'string') return;
      let status: SessionStatus = MAP[j.status] ?? 'idle';
      const updatedAt = Number(j.updatedAt ?? j.statusUpdatedAt ?? 0);
      // only a *working* session can go quiet; waiting/idle legitimately stay unchanged until the user acts
      if (status === 'running' && now - updatedAt > staleAfterMs) status = 'stale';
      out.push({
        pid: Number(j.pid ?? path.basename(f, '.json')), sessionId: j.sessionId, cwd: String(j.cwd ?? ''),
        ...(j.name ? { name: String(j.name) } : {}), ...(j.nameSource ? { nameSource: String(j.nameSource) } : {}), ...(j.nameSince ? { nameSince: Number(j.nameSince) } : {}), ...(j.kind ? { kind: String(j.kind) } : {}), ...(j.waitingFor ? { waitingFor: String(j.waitingFor) } : {}),
        status, startedAt: Number(j.startedAt ?? 0), updatedAt,
      });
    } catch { /* skip unreadable/partial file */ }
  }));
  return out.sort((a, b) => a.pid - b.pid);
}
