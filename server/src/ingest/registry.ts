import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionStatus } from '@av/shared';

export interface SessionRegistryEntry {
  pid: number; sessionId: string; cwd: string; name?: string; nameSource?: string; nameSince?: number; kind?: string; waitingFor?: string;
  /** Remote Control: the claude.ai session this process is connected to (`session_…`), else absent */
  bridgeSessionId?: string;
  /** the Claude Code version this process runs (N.N.N) */
  version?: string;
  status: SessionStatus; startedAt: number; updatedAt: number;
}

/** the only form kept: Claude Code's own `session_<id>` (the link is https://claude.ai/code/<it>) */
export const REMOTE_ID = /^session_[A-Za-z0-9]{8,80}$/;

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
        ...(typeof j.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(j.version) ? { version: j.version } : {}),
        ...(typeof j.bridgeSessionId === 'string' && REMOTE_ID.test(j.bridgeSessionId) ? { bridgeSessionId: j.bridgeSessionId } : {}),
        status, startedAt: Number(j.startedAt ?? 0), updatedAt,
      });
    } catch { /* skip unreadable/partial file */ }
  }));
  return out.sort((a, b) => a.pid - b.pid);
}
