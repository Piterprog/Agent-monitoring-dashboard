import type { LiveSession } from '@av/shared';
import { api as defaultApi, type Api } from './api';

/** A session the live model no longer holds (closed, from Sessions), shaped like a live one so the panel and the chat can show it. */
export async function loadEndedSession(id: string, api: Pick<Api, 'session'> = defaultApi): Promise<LiveSession> {
  const { summary, agents } = await api.session(id);
  const hasMain = agents.some(a => a.id === 'main');
  return {
    id: summary.id, name: summary.name, cwd: summary.cwd, branch: summary.branch, source: summary.source, status: 'ended',
    startedAt: summary.startedAt, lastEventAt: summary.lastEventAt, tokens: summary.tokens,
    ...(summary.cacheReadTokens ? { cacheReadTokens: summary.cacheReadTokens } : {}), costUsd: summary.costUsd,
    ...(summary.model ? { model: summary.model } : {}), ...(summary.forkOf ? { forkOf: summary.forkOf, ...(summary.forkOwn ? { forkOwn: true as const } : {}) } : {}),
    ...(summary.continuesFrom ? { continuesFrom: summary.continuesFrom } : {}), ...(summary.branches?.length ? { branches: summary.branches } : {}),
    ...(summary.resumeId ? { resumeId: summary.resumeId } : {}),
    agents: [...(hasMain ? [] : [{ id: 'main', parentId: null, type: 'main', description: 'Main conversation', task: '', status: 'ended' as const, startedAt: summary.startedAt, tokens: 0, toolCalls: 0, children: agents.filter(a => a.parentId === 'main').length }]), ...agents],
  } as LiveSession;
}
