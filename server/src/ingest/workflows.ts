import fs from 'node:fs/promises';
import path from 'node:path';
import { redact, truncate } from './redact.js';

/**
 * Claude Code's Workflow tool (multi-agent runs). Per session it writes:
 *   <sid>/subagents/workflows/<runId>/agent-*.jsonl + .meta.json   the run's agents (read like sub-agents)
 *   <sid>/subagents/workflows/<runId>/journal.jsonl                 launched / started {agentId, label, phase} / result {agentId}
 *   <sid>/workflows/<runId>.json                                    written once the run ends: name, status, phases, per-agent state
 *   <sid>/workflows/scripts/<name>-<runId>.js                       the script (only its name and phase titles are read)
 * Only names, phase titles, states and counts are kept: never a prompt, a result, the script, logs or a summary.
 */
export type WorkflowStatus = 'running' | 'completed' | 'killed' | 'failed';
export interface WorkflowRunInfo {
  id: string;
  name: string;
  status: WorkflowStatus;
  startedAt?: number;
  endedAt?: number;
  /** phase titles in order */
  phases: string[];
  /** per agent: its label, phase title and whether it handed back a result */
  agents: Record<string, { label: string; phase?: string; done: boolean }>;
  /** why a run stopped (redacted, short) */
  error?: string;
}

export const RUN_ID = /^wf_[A-Za-z0-9_-]{1,40}$/;
const STATUSES = new Set<WorkflowStatus>(['running', 'completed', 'killed', 'failed']);
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? truncate(redact(v.trim().replace(/[\x00-\x1f\x7f]/g, ' ')), max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/** the name and phase titles from the script's `export const meta = {…}` (its first 8 KB; the rest is never looked at) */
export function scriptMeta(head: string): { name?: string; phases: string[] } {
  const m = /export\s+const\s+meta\s*=\s*\{([\s\S]*?)\n\}/.exec(head.slice(0, 8192));
  if (!m) return { phases: [] };
  const body = m[1];
  const name = /\bname\s*:\s*['"`]([^'"`\n]{1,80})['"`]/.exec(body)?.[1];
  const ph = /\bphases\s*:\s*\[([\s\S]*?)\]/.exec(body)?.[1] ?? '';
  const phases = [...ph.matchAll(/\btitle\s*:\s*['"`]([^'"`\n]{1,80})['"`]/g)].map(x => x[1]);
  return { ...(name ? { name } : {}), phases };
}

async function readHead(file: string, bytes: number): Promise<string> {
  const h = await fs.open(file, 'r');
  try { const b = Buffer.alloc(bytes); const { bytesRead } = await h.read(b, 0, bytes, 0); return b.subarray(0, bytesRead).toString('utf8'); } finally { await h.close(); }
}

/** One run, from whatever of its files exist. `sessionDir` = projects/<dir>/<sid>. Null for a bad id or nothing to read. */
export async function readWorkflowRun(sessionDir: string, runId: string): Promise<WorkflowRunInfo | null> {
  if (!RUN_ID.test(runId)) return null;
  const run: WorkflowRunInfo = { id: runId, name: runId, status: 'running', phases: [], agents: {} };
  let found = false;

  // the script: name (from its file name or meta) and the phase titles, before any agent ran
  try {
    const scripts = path.join(sessionDir, 'workflows', 'scripts');
    const f = (await fs.readdir(scripts)).find(x => x.endsWith(`-${runId}.js`));
    if (f) {
      found = true;
      const fromFile = f.slice(0, -(`-${runId}.js`.length));
      const meta = scriptMeta(await readHead(path.join(scripts, f), 8192));
      run.name = text(meta.name ?? fromFile, 80) ?? runId;
      run.phases = meta.phases.map(p => text(p, 80)!).filter(Boolean);
    }
  } catch { /* no scripts folder */ }

  // the journal: who started in which phase, who handed back
  try {
    const dir = path.join(sessionDir, 'subagents', 'workflows', runId);
    const st = await fs.stat(path.join(dir, 'journal.jsonl'));
    found = true;
    run.startedAt = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs;
    const lines = (await fs.readFile(path.join(dir, 'journal.jsonl'), 'utf8')).split('\n');
    for (const l of lines) {
      if (!l.trim()) continue;
      let j: { type?: unknown; agentId?: unknown; label?: unknown; phase?: unknown };
      try { j = JSON.parse(l); } catch { continue; }
      const id = typeof j.agentId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(j.agentId) ? j.agentId : null;
      if (!id) continue;
      if (j.type === 'started') {
        const phase = text(j.phase, 80);
        run.agents[id] = { label: text(j.label, 120) ?? id, ...(phase ? { phase } : {}), done: run.agents[id]?.done ?? false };
        if (phase && !run.phases.includes(phase)) run.phases.push(phase);
      } else if (j.type === 'result') {
        run.agents[id] = { ...(run.agents[id] ?? { label: id }), done: true };
      }
    }
  } catch { /* not started yet, or already gone */ }

  // the run file (once it ended): the final status and every agent's state
  try {
    const j = JSON.parse(await fs.readFile(path.join(sessionDir, 'workflows', `${runId}.json`), 'utf8'));
    found = true;
    if (STATUSES.has(j.status)) run.status = j.status;
    else if (typeof j.status === 'string') run.status = 'failed';
    run.name = text(j.workflowName, 80) ?? run.name;
    const start = num(j.startTime);
    if (start) run.startedAt = start;
    const dur = num(j.durationMs);
    if (start && dur !== undefined) run.endedAt = start + dur;
    if (Array.isArray(j.phases)) {
      const titles = j.phases.map((p: { title?: unknown }) => text(p?.title, 80)).filter(Boolean) as string[];
      if (titles.length) run.phases = titles;
    }
    // only the message: the first line, without "Error: " (the stack has Claude Code's internal paths)
    if (run.status !== 'completed' && typeof j.error === 'string') { const e = text(j.error.split('\n')[0].replace(/^\w*Error:\s*/, ''), 300); if (e) run.error = e; }
    if (Array.isArray(j.workflowProgress)) for (const p of j.workflowProgress) {
      if (p?.type !== 'workflow_agent' || typeof p.agentId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(p.agentId)) continue;
      const prev = run.agents[p.agentId];
      const phase = text(p.phaseTitle, 80) ?? prev?.phase;
      run.agents[p.agentId] = { label: text(p.label, 120) ?? prev?.label ?? p.agentId, ...(phase ? { phase } : {}), done: p.state === 'done' || !!prev?.done };
    }
  } catch { /* still running: no run file yet */ }

  return found ? run : null;
}
