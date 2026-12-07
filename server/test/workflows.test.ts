import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readWorkflowRun, scriptMeta } from '../src/ingest/workflows.js';

const RUN = 'wf_abc12345-678';
function session() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-wf-'));
  fs.mkdirSync(path.join(dir, 'workflows', 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'subagents', 'workflows', RUN), { recursive: true });
  return dir;
}
const SCRIPT = `export const meta = {
  name: 'audit-all',
  description: 'secret plan sk-ant-abcdefghijk12345',
  phases: [
    { title: 'Find', detail: 'one per area' },
    { title: 'Verify' },
  ],
}
const PROMPT = 'never read this'
`;
const journal = (dir: string, lines: object[]) => fs.writeFileSync(path.join(dir, 'subagents', 'workflows', RUN, 'journal.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n');

describe('scriptMeta', () => {
  it('reads the name and the phase titles from the meta block only', () => {
    expect(scriptMeta(SCRIPT)).toEqual({ name: 'audit-all', phases: ['Find', 'Verify'] });
    expect(scriptMeta('const x = 1')).toEqual({ phases: [] });
  });
});

describe('readWorkflowRun', () => {
  it('a running run: name and phases from the script, agents and hand-backs from the journal', async () => {
    const dir = session();
    fs.writeFileSync(path.join(dir, 'workflows', 'scripts', `audit-all-${RUN}.js`), SCRIPT);
    journal(dir, [{ type: 'launched' },
      { type: 'started', key: 'k1', agentId: 'a1', label: 'find:graph', phase: 'Find' },
      { type: 'started', key: 'k2', agentId: 'a2', label: 'find:chats', phase: 'Find' },
      { type: 'result', agentId: 'a1', key: 'k1', result: 'PRIVATE RESULT TEXT', toolsUsed: 3 }]);
    const r = (await readWorkflowRun(dir, RUN))!;
    expect(r).toMatchObject({ id: RUN, name: 'audit-all', status: 'running', phases: ['Find', 'Verify'] });
    expect(r.agents).toEqual({ a1: { label: 'find:graph', phase: 'Find', done: true }, a2: { label: 'find:chats', phase: 'Find', done: false } });
    expect(JSON.stringify(r)).not.toMatch(/PRIVATE|never read|sk-ant|one per area/);
  });

  it('a finished run: status, times and every agent\'s state from the run file (no prompt, result, script or logs kept)', async () => {
    const dir = session();
    journal(dir, [{ type: 'started', agentId: 'a1', label: 'find:graph', phase: 'Find' }]);
    fs.writeFileSync(path.join(dir, 'workflows', `${RUN}.json`), JSON.stringify({
      runId: RUN, workflowName: 'audit-all', status: 'completed', startTime: 1000, durationMs: 5000, script: SCRIPT, logs: ['PRIVATE LOG'], result: { r: 'PRIVATE' }, summary: 'PRIVATE SUMMARY',
      phases: [{ title: 'Find', detail: 'x' }, { title: 'Verify' }],
      workflowProgress: [{ type: 'workflow_phase', index: 1, title: 'Find' },
        { type: 'workflow_agent', agentId: 'a1', label: 'find:graph', phaseTitle: 'Find', state: 'done', promptPreview: 'PRIVATE PROMPT', resultPreview: 'PRIVATE', tokens: 10 },
        { type: 'workflow_agent', agentId: 'a2', label: 'verify:graph', phaseTitle: 'Verify', state: 'done' }],
    }));
    const r = (await readWorkflowRun(dir, RUN))!;
    expect(r).toMatchObject({ status: 'completed', startedAt: 1000, endedAt: 6000, phases: ['Find', 'Verify'] });
    expect(r.agents.a2).toEqual({ label: 'verify:graph', phase: 'Verify', done: true });
    expect(JSON.stringify(r)).not.toMatch(/PRIVATE/);
  });

  it('a stopped run keeps its (redacted) error; its unfinished agents stay not done', async () => {
    const dir = session();
    fs.writeFileSync(path.join(dir, 'workflows', `${RUN}.json`), JSON.stringify({ workflowName: 'w', status: 'killed', error: 'stopped by user token=abc123def', startTime: 5, durationMs: 1,
      workflowProgress: [{ type: 'workflow_agent', agentId: 'a1', label: 'x', state: 'progress' }] }));
    const r = (await readWorkflowRun(dir, RUN))!;
    expect(r.status).toBe('killed');
    expect(r.error).toContain('stopped by user');
    expect(r.error).not.toContain('abc123def');
    expect(r.agents.a1.done).toBe(false);
  });

  it('an error keeps only its message: no stack, no internal paths', async () => {
    const dir = session();
    fs.writeFileSync(path.join(dir, 'workflows', `${RUN}.json`), JSON.stringify({ workflowName: 'w', status: 'killed', startTime: 5, durationMs: 1,
      error: 'Error: Workflow aborted\n    at Ue (/$bunfs/root/chunk-kk3yaa57.js:111:8818)\n    at abort (unknown)' }));
    expect((await readWorkflowRun(dir, RUN))!.error).toBe('Workflow aborted');
  });

  it('refuses an odd run id and returns null when nothing exists', async () => {
    const dir = session();
    expect(await readWorkflowRun(dir, '../x')).toBeNull();
    expect(await readWorkflowRun(dir, 'wf_nothing')).toBeNull();
  });
});
