import { onTestFinished, describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import type { AvEvent, LiveAgent, LiveSession } from '@av/shared';
import { AgentDrawer } from './AgentDrawer';

const agent: LiveAgent = { id: 'A1', parentId: 'main', type: 'Explore', description: 'Research', task: 'Mine GitHub feature requests', status: 'running', startedAt: Date.now() - 60_000, tokens: 42_000, toolCalls: 3, children: 0 };
const session: LiveSession = { id: 'S', name: 'agents-view-system', cwd: '/w', branch: 'main', source: 'cli', status: 'running', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents: [agent] };
const ev = (id: string, ts: number, target: string): AvEvent => ({ id, ts, sessionId: 'S', agentId: 'A1', kind: 'tool_call', tool: 'Bash', target });

describe('AgentDrawer', () => {
  it('shows task, renders events newest first, Esc closes', async () => {
    const onClose = vi.fn();
    const load = vi.fn().mockResolvedValue([ev('b', 2000, 'second'), ev('a', 1000, 'first')]);
    render(<AgentDrawer session={session} agent={agent} liveEvents={[ev('c', 3000, 'third')]} loadEvents={load} onClose={onClose} />);
    expect(screen.getByText('Mine GitHub feature requests')).toBeInTheDocument();
    await screen.findByText('first');
    const rows = [...document.querySelectorAll('.jtarget')].map(n => n.textContent);
    expect(rows).toEqual(['third', 'second', 'first']);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('a background job that asks a question says so (not "permission") and offers claude attach', () => {
    const job = { ...session, kind: 'bg', status: 'waiting' as const, waitingFor: 'Proceed?', job: { state: 'blocked', needs: 'Proceed?' }, hasConversation: true, pid: 9, agents: [{ ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const }] };
    render(<AgentDrawer session={job as never} agent={job.agents[0] as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText(/Waiting for your answer/)).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for your permission/)).toBeNull();
    expect(screen.getAllByText(/claude attach /).length).toBeGreaterThan(0);
    // the Terminal button attaches it, and says why in its tooltip
    expect(screen.getByRole('button', { name: 'Terminal' }).title).toMatch(/claude attach[\s\S]*running in the background/i);
  });
  it('a question is said once: the header pill is just "Needs you", the box below quotes it (clamped, whole text in its tooltip)', () => {
    const q = 'drag the picture into the chat or save it to ~/Desktop and send the path';
    const job = { ...session, kind: 'bg', status: 'waiting' as const, waitingFor: q, job: { state: 'blocked', needs: q }, hasConversation: true, pid: 9, agents: [{ ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const }] };
    const { container } = render(<AgentDrawer session={job as never} agent={job.agents[0] as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const pill = container.querySelector('.dhead .spill')!;
    expect(pill.textContent).toMatch(/^Needs you · /);
    expect(pill.textContent).not.toContain('drag the picture');
    const quote = container.querySelector('.permbox .jq')!;
    expect(quote.textContent).toContain(q);
    expect(quote.getAttribute('title')).toBe(q);
    expect(quote.nextElementSibling?.tagName).not.toBe('BR'); // the quote is a block: no empty line after it
  });
  it('the session panel shows the whole session: its tokens incl. sub-agents, no "· –" filler, and the last prompt as task', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', task: '', description: '', tokens: 100_000 };
    const ses = { ...session, branch: '', tokens: 1_500_000, cacheReadTokens: 80_000_000, lastPrompt: { text: 'fix the login bug', ts: 1 }, agents: [main, { ...agent, tokens: 1_400_000 }] };
    const { container } = render(<AgentDrawer session={ses} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const stats = container.querySelector('.stats')!.textContent!;
    expect(stats).toContain('1.5M');
    expect(container.querySelector('.hd .sub')!.textContent).not.toMatch(/·\s*[–—]/);
    expect(screen.getByText('fix the login bug')).toBeInTheDocument();
  });
  it('a finished sub-agent that woke up again reads as running (not "Took"), here and in its parent list', () => {
    const woke = { ...agent, status: 'running' as const, startedAt: Date.now() - 3_600_000, endedAt: Date.now() - 1_800_000 };
    const { container } = render(<AgentDrawer session={{ ...session, agents: [woke] }} agent={woke} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.stats')!.textContent).toContain('Elapsed');
    expect(container.querySelector('.stats')!.textContent).not.toContain('Took');
    const main = { ...agent, id: 'main', parentId: null, type: 'main', children: 1 };
    const { container: c2 } = render(<AgentDrawer session={{ ...session, agents: [main, woke] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    // a running row says for how long (the list's heading already says "Running"); the word stays in the tooltip
    const d = c2.querySelector('.spawnrow .sp-d')!;
    expect(d.textContent).toMatch(/^1h/);
    expect(d.getAttribute('title')).toBe('running');
  });
  it('the Terminal button copies the command (in its tooltip), never loud; while the session is open elsewhere the tooltip says so', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', children: 0 };
    render(<AgentDrawer session={{ ...session, status: 'idle', agents: [main] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const b = screen.getByRole('button', { name: 'Terminal' });
    expect(b.className).not.toMatch(/\bpri\b/);
    expect(b.title).toMatch(/claude --resume/);
    expect(b.title).not.toMatch(/another terminal/);
    cleanup();
    render(<AgentDrawer session={{ ...session, status: 'running', agents: [main] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Terminal' }).title).toMatch(/another terminal/);
  });
  it('an unfinished sub-agent of a closed session does not keep ticking', () => {
    const t0 = Date.now();
    const a = { ...agent, status: 'ended' as const, startedAt: t0 - 3_600_000 };
    const { container } = render(<AgentDrawer session={{ ...session, status: 'ended', lastEventAt: t0 - 3_000_000, agents: [a] }} agent={a} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.stats')!.textContent).toContain('10m 0s');
    expect(container.querySelector('.stats')!.textContent).not.toContain('Elapsed');
  });
  it('a sub-agent panel says which session it belongs to', () => {
    const { container } = render(<AgentDrawer session={session} agent={agent} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.hd .sub')!.textContent).toContain('Explore · in agents-view-system');
  });
  it('a sub-agent panel has a back button to its parent', () => {
    const onOpenAgent = vi.fn();
    const main = { ...agent, id: 'main', parentId: null, type: 'main' };
    render(<AgentDrawer session={{ ...session, agents: [main, agent] }} agent={agent} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} onOpenAgent={onOpenAgent} />);
    fireEvent.click(screen.getByRole('button', { name: /Back to agents-view-system/ }));
    expect(onOpenAgent).toHaveBeenCalledWith('main');
  });
  it('a sub-agent task reads as formatted text, opens in full and can be copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const task = 'Review the branch.\n\n- Read-only\n- Run `npx tsc`\n\n' + 'Details. '.repeat(80) + 'THE END';
    const { container } = render(<AgentDrawer session={session} agent={{ ...agent, task }} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const box = container.querySelector('.task')!;
    expect(box.querySelector('li')).not.toBeNull(); // markdown list, not one run-on line
    expect(box.textContent).not.toContain('THE END'); // long: folded first
    fireEvent.click(screen.getByRole('button', { name: 'Show full task' }));
    expect(container.querySelector('.task')!.textContent).toContain('THE END');
    fireEvent.click(screen.getByRole('button', { name: /Copy task/ }));
    expect(writeText).toHaveBeenCalledWith(task);
    expect(await screen.findByText(/Copied/)).toBeInTheDocument();
  });

  it('the main panel shows a full context and the last compaction in one small line', () => {
    const main: LiveAgent = { ...agent, id: 'main', parentId: null, type: 'main' };
    const ses: LiveSession = { ...session, agents: [main], contextPct: 97, contextLevel: 'full', contextLeftPct: 0, compaction: { at: Date.now() - 3 * 3_600_000, trigger: 'auto' } };
    const { container } = render(<AgentDrawer session={ses} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const line = container.querySelector('.ctxline')!;
    expect(line.textContent).toContain('Context full · /compact');
    expect(line.textContent).toContain('97% used');
    expect(line.textContent).toContain('Compacted 3h ago · auto');
    expect(line.querySelector('.ctxtag.full')).toBeTruthy();
  });
  it('right after a compaction the panel says the size shows after the next request; no line when there is nothing to say', () => {
    const main: LiveAgent = { ...agent, id: 'main', parentId: null, type: 'main' };
    const { container, rerender } = render(<AgentDrawer session={{ ...session, agents: [main], compaction: { at: Date.now() - 60_000, trigger: 'manual', pending: true } }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.ctxline')!.textContent).toMatch(/Compacted 1m ago · \/compact.*next request/);
    rerender(<AgentDrawer session={{ ...session, agents: [main], contextPct: 40, contextLeftPct: 55 }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.ctxline')).toBeNull();
  });

  describe('session panel matches the card', () => {
    const main: LiveAgent = { ...agent, id: 'main', parentId: null, type: 'main', task: '', description: '', children: 1 };
    it('a background session waiting for permission is approved with claude attach, not "switch to the terminal"', () => {
      const bg = { ...session, id: 'abcdef12-3456', kind: 'bg' as const, status: 'waiting' as const, pid: 9, agents: [{ ...main, status: 'waiting' as const }] };
      const { container } = render(<AgentDrawer session={bg} agent={bg.agents[0]} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      const box = container.querySelector('.permbox')!;
      expect(box.textContent).toContain('Waiting for your permission');
      expect(box.textContent).toContain('claude attach abcdef12');
      expect(box.textContent).not.toMatch(/switch to the terminal/i);
    });
    it('a background prompt that cannot be answered here says why and how to go on from the dashboard', () => {
      const bg = { ...session, id: 'abcdef12-3456', kind: 'bg' as const, status: 'waiting' as const, pid: 9, agents: [{ ...main, status: 'waiting' as const }] };
      const edit = { ...bg, permissionAsk: { tool: 'Edit', target: '/w/a.ts' } };
      let r = render(<AgentDrawer session={edit} agent={edit.agents[0]} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      let box = r.container.querySelector('.permbox')!;
      expect(box.textContent).toMatch(/only in Claude Code/);
      expect(box.textContent).toMatch(/Stop session.*send your message again/);
      r.unmount();
      const late = { ...bg, permissionAsk: { tool: 'Bash', target: 'git fetch', id: 'a'.repeat(32), until: Date.now() - 1000 } };
      r = render(<AgentDrawer session={late} agent={late.agents[0]} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      box = r.container.querySelector('.permbox')!;
      expect(box.textContent).toMatch(/stopped waiting/);
      expect(box.textContent).toMatch(/Stop session.*send your message again/);
    });
    it('a copy names the session it copies (the id only as a fallback)', async () => {
      const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => String(u).includes('ORIG-1')
        ? new Response(JSON.stringify({ summary: { id: 'ORIG-1', name: 'original work' }, agents: [] }), { status: 200 })
        : new Response('{}', { status: 404 }));
      const { container } = render(<AgentDrawer session={{ ...session, forkOf: 'ORIG-1', agents: [main] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      expect(await screen.findByText('⑂ fork of original work')).toBeInTheDocument();
      expect(container.querySelector('.hd .sub')!.textContent).not.toContain('ORIG-1');
      f.mockRestore();
    });
    it('Sub-agents counts every depth, like the card, and says so', () => {
      const kid = { ...agent, id: 'K1', parentId: 'main', children: 1 }, grand = { ...agent, id: 'K2', parentId: 'K1' };
      const { container } = render(<AgentDrawer session={{ ...session, agents: [main, kid, grand] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      const cell = [...container.querySelectorAll('.stats > div')].find(d => /Sub-agents/.test(d.textContent!))!;
      expect(cell.querySelector('b')!.textContent).toBe('2');
      expect(cell.querySelector('i')!.textContent).toBe('Sub-agents');
      expect(cell.getAttribute('title')).toBe('All levels (1 direct)');
    });
    it('Working with: a plugin skill named like its plugin shows once, like the card', () => {
      const m = { ...main, skills: ['frontend-design:frontend-design', 'superpowers:brainstorming'] };
      render(<AgentDrawer session={{ ...session, agents: [m] }} agent={m} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      expect(screen.getByLabelText('Skill frontend-design').textContent).toBe('✦ frontend-design');
      expect(screen.getByLabelText('Skill superpowers · brainstorming').textContent).toBe('✦ superpowers · brainstorming');
    });
    it('the status pill has its time, and the last prompt says when', () => {
      const t = Date.now();
      const ses: LiveSession = { ...session, status: 'running', statusSince: t - 125_000, lastEventAt: t, lastPrompt: { text: 'fix it', ts: t - 3 * 60_000 }, agents: [{ ...main, status: 'running' }] };
      const { container } = render(<AgentDrawer session={ses} agent={ses.agents[0]} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
      expect(container.querySelector('.hd .spill')!.textContent).toMatch(/ · 2m 5s$/);
      expect(container.querySelector('.task i')!.textContent).toBe('Last prompt · 3m ago');
    });
  });
});

describe('AgentDrawer — sub-agent list heading', () => {
  it('says "Unfinished" when none of the open sub-agents really runs (no response), "Running" when one does', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'idle' as const, children: 1 };
    const quiet = { ...agent, status: 'stale' as const };
    const { container } = render(<AgentDrawer session={{ ...session, status: 'idle', agents: [main, quiet] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.spawned > i')!.textContent).toBe('Unfinished sub-agents (1)');
    const { container: c2 } = render(<AgentDrawer session={{ ...session, agents: [main, agent] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(c2.querySelector('.spawned > i')!.textContent).toBe('Running sub-agents (1)');
    // one runs, one does not answer: the heading does not call both "running"
    const { container: c3 } = render(<AgentDrawer session={{ ...session, agents: [main, agent, { ...quiet, id: 'Q' }] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(c3.querySelector('.spawned > i')!.textContent).toBe('Running sub-agents (1) · 1 no response');
  });
  it("counts and lists sub-agents at every level, like the card's Running: a nested one sits under its parent, indented", () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', children: 2 };
    const p = { ...agent, id: 'P', description: 'Draft the limiter', startedAt: Date.now() - 50_000, children: 1 };
    const c = { ...agent, id: 'C', parentId: 'P', description: 'Check the client', startedAt: Date.now() - 20_000 };
    const o = { ...agent, id: 'O', description: 'Review the migration', startedAt: Date.now() - 10_000 };
    const done = { ...agent, id: 'D', parentId: 'P', description: 'Find 429s', status: 'done' as const, endedAt: Date.now() - 5000 };
    const { container } = render(<AgentDrawer session={{ ...session, agents: [main, p, c, o, done] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.spawned > i')!.textContent).toBe('Running sub-agents (3)');
    const rows = [...container.querySelectorAll('.spawned > .spawnrow')];
    // newest direct one first; a nested one right under its parent
    expect(rows.map(r => r.querySelector('.sp-n')!.textContent)).toEqual(['Review the migration', 'Draft the limiter', 'Check the client']);
    expect(rows.map(r => r.getAttribute('data-depth'))).toEqual(['1', '1', '2']);
    expect(container.querySelector('.donefold summary')!.textContent).toBe('Finished sub-agents (1)');
    // a sub-agent's own panel counts only what is under it
    const { container: c2 } = render(<AgentDrawer session={{ ...session, agents: [main, p, c, o, done] }} agent={p} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(c2.querySelector('.spawned > i')!.textContent).toBe('Running sub-agents (1)');
  });
  it('the session panel has no Timeline chart (removed: it did not help)', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', children: 1 };
    const { container } = render(<AgentDrawer session={{ ...session, agents: [main, agent] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /^.?Timeline/ })).toBeNull();
    expect(container.querySelector('.tl')).toBeNull();
  });
  it('on the Chats page a job question is quoted once, in the chat (not in the header); how to answer is in the box below, not repeated', () => {
    const job = { ...session, kind: 'bg', status: 'waiting' as const, waitingFor: 'Proceed?', job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes, go ahead' }, hasConversation: true, pid: 9, agents: [{ ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const }] };
    const { container } = render(<AgentDrawer layout="page" session={job as never} agent={job.agents[0] as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.dhead .permbox')).toBeNull();
    const box = container.querySelector('.dchat .permbox.inchat')!;
    expect(box.textContent).toContain('Proceed?');
    expect(box.textContent).not.toMatch(/Suggested reply|claude attach/);
  });
  it('the git branch sits in the header of the side panel; on the Chats page it is in the message box below instead', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main' };
    const s = { ...session, branch: 'feat/sso-login', agents: [main] };
    const { container, unmount } = render(<AgentDrawer session={s as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.dhead')!.textContent).toContain('feat/sso-login');
    unmount();
    const page = render(<AgentDrawer layout="page" session={s as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(page.container.querySelector('.dhead')!.textContent).not.toContain('feat/sso-login');
  });
  it('a job question shows the reply Claude Code suggests; a working job shows its tasks still in flight', () => {
    const job = { ...session, kind: 'bg', status: 'waiting' as const, waitingFor: 'Proceed?', job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes, go ahead' }, hasConversation: true, pid: 9, agents: [{ ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const }] };
    const { unmount } = render(<AgentDrawer session={job as never} agent={job.agents[0] as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText(/Suggested reply/)).toBeInTheDocument();
    expect(screen.getByText(/yes, go ahead/)).toBeInTheDocument();
    unmount();
    const w = { ...job, status: 'running' as const, job: { state: 'working', inFlight: { tasks: 2, queued: 1 } }, agents: [{ ...job.agents[0], status: 'running' as const }] };
    render(<AgentDrawer session={w as never} agent={w.agents[0] as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText('2 tasks running · 1 queued')).toBeInTheDocument();
  });
  it('a finished session shows Claude Code\'s recap, and how long its last turn took', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'idle' as const };
    const done = { ...session, status: 'idle' as const, lastPrompt: { text: 'ship it', ts: 1000 }, lastTurn: { ms: 452_574, ts: 2000 }, recap: { text: 'Goal: ship the dashboard. Next: reload the tab.', ts: 3000 }, agents: [main] };
    const { container } = render(<AgentDrawer session={done as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.recap')!.textContent).toContain('Goal: ship the dashboard. Next: reload the tab.');
    expect(container.querySelector('.task i')!.textContent).toContain('took 7m 32s');
  });
  it('the header shows what Claude Code\'s statusline knows: effort, thinking, cache, worktree, PR', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'idle' as const };
    const st = { ...session, status: 'idle' as const, statusline: { ts: 1, effort: 'high', thinking: true, pr: { number: 42, url: 'https://github.com/o/r/pull/42', reviewState: 'approved' } }, agents: [main] };
    const { container } = render(<AgentDrawer session={st as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const chips = [...container.querySelectorAll('.slbit')].map(c => c.textContent);
    expect(chips).toEqual(['high effort', 'thinking', 'PR #42 · approved']);
    expect(container.querySelector('a.slbit')!.getAttribute('href')).toBe('https://github.com/o/r/pull/42');
  });
  it('the main agent\'s "Working with" lists every skill and MCP server of the session, as the card does', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'idle' as const, skills: ['dataviz'] };
    const st = { ...session, status: 'idle' as const, skills: ['dataviz', 'frontend-design:frontend-design'], mcpServers: ['claude-in-chrome'], agents: [main] };
    const { container } = render(<AgentDrawer session={st as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const txt = container.querySelector('.jfiles')!.textContent!;
    expect(txt).toContain('frontend-design');
    expect(txt).toContain('claude-in-chrome');
  });
  it('Esc in a sub-agent goes back to its parent (like the ← link); Esc on the session closes the panel', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main' };
    const sub = { ...agent, id: 'A1', parentId: 'main', description: 'Research' };
    const st = { ...session, agents: [main, sub] };
    const onClose = vi.fn(), onOpenAgent = vi.fn();
    render(<AgentDrawer session={st as never} agent={sub as never} liveEvents={[]} loadEvents={async () => []} onClose={onClose} onOpenAgent={onOpenAgent} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOpenAgent).toHaveBeenCalledWith('main');
    expect(onClose).not.toHaveBeenCalled();
  });
  it('a session the hook never reached (started before it was installed) says why it cannot be answered here, and how to fix it', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const };
    const w = { ...session, id: 'd2b6e734-0000-4000-8000-000000000000', status: 'waiting' as const, hooked: false, agents: [main] };
    const { unmount } = render(<AgentDrawer session={w as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText(/started before the dashboard's hook was installed/)).toBeInTheDocument();
    expect(screen.getByText('claude --resume d2b6e734-0000-4000-8000-000000000000')).toBeInTheDocument();
    unmount();
    render(<AgentDrawer session={{ ...w, hooked: true } as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.queryByText(/started before the dashboard's hook was installed/)).toBeNull();
  });
  it('a question from a background copy of the card: answered there (claude attach <copy>), never "waiting for your permission"', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const };
    const w = { ...session, status: 'waiting' as const, kind: 'interactive', pid: 5, job: { state: 'blocked', needs: 'push the commit?', sessionId: 'd2b6e734-ab5b-4cfb-8ff7-e33d40b80a14' }, agents: [main] };
    render(<AgentDrawer session={w as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText('Waiting for your answer')).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for your permission/)).toBeNull();
    expect(screen.getByText('claude attach d2b6e734')).toBeInTheDocument();
  });
  it('a permission prompt says what it asks; a failed turn says why', () => {
    const main = { ...agent, id: 'main', parentId: null, type: 'main', status: 'waiting' as const };
    const w = { ...session, status: 'waiting' as const, permissionAsk: { tool: 'Bash', target: 'git push' }, agents: [main] };
    const { unmount } = render(<AgentDrawer session={w as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText('Claude needs your permission to use Bash')).toBeInTheDocument();
    expect(screen.getByText('git push')).toBeInTheDocument();
    unmount();
    const q = { ...w, permissionAsk: { tool: 'AskUserQuestion', target: 'Which color?' } };
    const r2 = render(<AgentDrawer session={q as never} agent={main as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText('Claude asks you')).toBeInTheDocument();
    expect(screen.getByText('Which color?')).toBeInTheDocument();
    expect(screen.getByText(/Switch to the terminal to answer/)).toBeInTheDocument();
    r2.unmount();
    const f = { ...session, status: 'idle' as const, failure: { error: 'rate_limit', details: 'You hit your limit', ts: 1 }, agents: [{ ...main, status: 'idle' as const }] };
    render(<AgentDrawer session={f as never} agent={f.agents[0] as never} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(screen.getByText('Rate limit')).toBeInTheDocument();
  });
});

describe('finished sub-agents list', () => {
  it("each row names the sub-agent's model", () => {
    const main = { ...agent, id: 'main', parentId: null, model: 'claude-opus-5-5' } as LiveAgent;
    const kid = { ...agent, id: 'K1', parentId: 'main', model: 'claude-haiku-5-5', effort: 'high' } as LiveAgent;
    const { container } = render(<AgentDrawer session={{ ...session, agents: [main, kid] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    expect(container.querySelector('.spawnrow .mbadge')!.textContent).toBe('Haiku 5.5 · high');
  });
  it('is folded by default under "Finished sub-agents (N)"; running ones stay in view', () => {
    const main = { ...agent, id: 'main', parentId: null } as LiveAgent;
    const done = [1, 2, 3].map(i => ({ ...agent, id: `D${i}`, parentId: 'main', status: 'done', endedAt: Date.now() } as LiveAgent));
    const { container } = render(<AgentDrawer session={{ ...session, agents: [main, agent, ...done] }} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const fold = container.querySelector('details.donefold') as HTMLDetailsElement;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')!.textContent).toBe('Finished sub-agents (3)');
    expect(fold.querySelectorAll('.spawnrow')).toHaveLength(3);
    expect(container.querySelector('.spawned > .spawnrow')).not.toBeNull(); // the running one is outside the fold
  });
});

describe('AgentDrawer resize grip', () => {
  // jsdom has no pointer capture; browsers do
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  for (const k of ['setPointerCapture', 'releasePointerCapture']) if (!proto[k]) proto[k] = () => {};
  // jsdom has no PointerEvent either: without it fireEvent drops clientX
  if (!('PointerEvent' in window)) (window as unknown as Record<string, unknown>).PointerEvent = class extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
  };
  const open = () => render(<AgentDrawer session={session} agent={agent} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
  const grip = () => screen.getByRole('separator', { name: 'Resize panel' });
  const width = (c: HTMLElement) => (c.querySelector('aside.drawer') as HTMLElement).style.width;
  const press = (x: number) => fireEvent.pointerDown(grip(), { pointerId: 1, clientX: x });

  it('opens wide enough to read the chat: about 42% of the window, between 520 and 760 px, never past the limit', () => {
    const at = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); const { container, unmount } = open(); const v = parseInt(width(container), 10); unmount(); return v; };
    const orig = window.innerWidth;
    try {
      expect(at(1440)).toBe(605);
      expect(at(1024)).toBe(520);
      expect(at(2560)).toBe(760);
      expect(at(700)).toBe(460); // the window minus room for the page
    } finally { Object.defineProperty(window, 'innerWidth', { configurable: true, value: orig }); }
  });

  it('double-click on the edge returns to that default', () => {
    const { container } = open();
    const first = width(container);
    press(1000); fireEvent.pointerUp(grip(), { pointerId: 1, clientX: 900 });
    expect(width(container)).not.toBe(first);
    fireEvent.doubleClick(grip());
    expect(width(container)).toBe(first);
  });

  it('a normal drag resizes the panel and ends on release', () => {
    const { container } = open();
    const before = parseInt(width(container), 10);
    press(1000);
    expect(document.body.classList.contains('dragging-x')).toBe(true);
    fireEvent.pointerMove(grip(), { pointerId: 1, clientX: 900 });
    fireEvent.pointerUp(grip(), { pointerId: 1, clientX: 900 });
    expect(parseInt(width(container), 10)).toBe(before + 100);
    expect(document.body.classList.contains('dragging-x')).toBe(false);
  });

  it('a cancelled drag (screenshot shortcut, window switch, OS gesture) ends: no stuck resize cursor, the panel stops following the mouse', () => {
    const { container } = open();
    press(1000);
    fireEvent.pointerMove(grip(), { pointerId: 1, clientX: 950 });
    fireEvent.pointerCancel(grip(), { pointerId: 1 });
    expect(document.body.classList.contains('dragging-x')).toBe(false);
    const w = width(container);
    fireEvent.pointerMove(grip(), { pointerId: 1, clientX: 100 });
    expect(width(container)).toBe(w);
  });

  it('losing the pointer capture ends the drag too', () => {
    open();
    press(1000);
    fireEvent(grip(), new Event('lostpointercapture', { bubbles: true }));
    expect(document.body.classList.contains('dragging-x')).toBe(false);
  });

  it('the window losing focus mid-drag ends it', () => {
    open();
    press(1000);
    fireEvent.blur(window);
    expect(document.body.classList.contains('dragging-x')).toBe(false);
  });

  it('closing the panel mid-drag does not leave the resize cursor on the page', () => {
    const { unmount } = open();
    press(1000);
    unmount();
    expect(document.body.classList.contains('dragging-x')).toBe(false);
  });

  it('Details lists the jobs that run on their own in the session: what, next run, runs, why and the prompt', () => {
    // a fixed local noon: "in 10m" never crosses midnight (then the time would carry a date)
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 3, 12, 0));
    onTestFinished(() => { vi.useRealTimers(); });
    const now = Date.now();
    const main: LiveAgent = { ...agent, id: 'main', parentId: null, type: 'main', status: 'idle' };
    const sched = { ...session, status: 'idle' as const, agents: [main], schedules: [
      { id: 'j1', via: 'cron' as const, human: 'Every 5 minutes', recurring: true, createdAt: now - 3_600_000, fires: 12, lastFireAt: now - 120_000, prompt: 'Check the collectors in monitoring' },
      { id: 'loop', via: 'loop' as const, recurring: true, createdAt: now - 3_600_000, nextAt: now + 600_000 + 5000, fires: 0, reason: 'waiting for the deploy', prompt: '/loop watch RS-1' }] };
    const { container } = render(<AgentDrawer session={sched} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const box = container.querySelector('.dsched')!;
    expect(box.querySelector('i')!.textContent).toBe('Scheduled tasks (2)');
    const jobs = [...box.querySelectorAll('.sj')];
    // the soonest first
    expect(jobs[0].querySelector('.sj-w')!.textContent).toBe('/loop');
    expect(jobs[0].querySelector('.sj-n')!.textContent).toMatch(/^next \d\d:\d\d · in 10m$/);
    expect(jobs[0].querySelector('.sj-r')!.textContent).toBe('not run yet');
    expect(jobs[0].querySelector('.sj-y')!.textContent).toBe('Why: waiting for the deploy');
    expect(jobs[1].querySelector('.sj-w')!.textContent).toBe('Every 5 minutes');
    expect(jobs[1].querySelector('.sj-r')!.textContent).toMatch(/^ran 12× · last 2m ago$/);
    expect(jobs[1].querySelector('.sj-p')!.textContent).toBe('Check the collectors in monitoring');
    expect(jobs[1].getAttribute('title')).toMatch(/Ends when this session closes/);
    expect(jobs[1].querySelector('.sj-more')).toBeNull(); // a short prompt has nothing to unfold
  });

  it('a long scheduled prompt is folded with a way to read it whole (it scrolls when very long)', () => {
    const main: LiveAgent = { ...agent, id: 'main', parentId: null, type: 'main', status: 'idle' };
    const long = '[cron: watch] Do this quietly.\n' + Array.from({ length: 12 }, (_, i) => `${i + 1}. Run step ${i + 1} and report what changed`).join('\n');
    const sched = { ...session, status: 'idle' as const, agents: [main], schedules: [{ id: 'j1', via: 'cron' as const, human: 'Every 10 minutes', recurring: true, createdAt: Date.now() - 1000, fires: 0, prompt: long }] };
    const { container } = render(<AgentDrawer session={sched} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} />);
    const p = container.querySelector('.dsched .sj-p')!;
    expect(p.classList.contains('open')).toBe(false);
    const more = container.querySelector('.dsched .sj-more') as HTMLButtonElement;
    expect(more.textContent).toBe('Show full prompt');
    fireEvent.click(more);
    expect(p.classList.contains('open')).toBe(true);
    expect(p.textContent).toBe(long);
    expect(more.textContent).toBe('Show less');
  });
});

// the panel is split in tabs: the chat is not mixed with the model, stats and files
describe('AgentDrawer tabs: Chat · Details · Activity', () => {
  const main: LiveAgent = { ...agent, id: 'main', parentId: null, type: 'main', task: '', description: '', children: 1 };
  const ses = { ...session, agents: [main, agent], lastPrompt: { text: 'fix the login bug', ts: 1 } };
  const m = { sessionId: 'S', agentId: 'main' };
  const talk: AvEvent[] = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt', target: 'Fix the flaky test' },
    { ...m, id: 'c1', ts: 1500, kind: 'tool_call', tool: 'Bash', target: 'npm test', callId: 't1' },
    { ...m, id: 'n1', ts: 2000, kind: 'narration', snippet: 'Found it.' },
  ];
  const open = (a = main, events: AvEvent[] = talk, extra: object = {}) => render(<AgentDrawer session={ses} agent={a} liveEvents={events} loadEvents={async () => []} onClose={() => {}} {...extra} />);
  const tabs = () => screen.getAllByRole('tab').map(t => t.textContent!.replace(/\d+$/, ''));
  const sel = () => screen.getAllByRole('tab').find(t => t.getAttribute('aria-selected') === 'true')!.textContent!.replace(/\d+$/, '');
  const pane = () => screen.getByRole('tabpanel');

  it('a conversation opens on Chat: only the messages; the header (name, status, model) stays above the tabs', () => {
    const { container } = open();
    expect(tabs()).toEqual(['Chat', 'Details', 'Activity']);
    expect(sel()).toBe('Chat');
    expect(within(pane()).getByText('Fix the flaky test')).toBeInTheDocument();
    expect(within(pane()).queryByText('Tool calls')).toBeNull();
    expect(within(pane()).queryByText('npm test')).toBeNull();
    expect(container.querySelector('.dhead .hd h2')!.textContent).toContain('agents-view-system');
    expect(container.querySelector('.dhead [role="tablist"]')).not.toBeNull();
  });

  it('Details has the stats, the last prompt and the sub-agents; Activity has the journal filters without Chat', () => {
    open();
    fireEvent.click(screen.getByRole('tab', { name: /Details/ }));
    expect(within(pane()).getByText('Tool calls')).toBeInTheDocument();
    expect(within(pane()).getByText('fix the login bug')).toBeInTheDocument();
    expect(within(pane()).getAllByText(/sub-agents/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: /Activity/ }));
    expect(within(pane()).getByText('npm test')).toBeInTheDocument();
    expect(within(pane()).getAllByRole('radio').map(r => r.textContent!.replace(/\s+\d+$/, ''))).toEqual(['All', 'Errors', 'Edits', 'Narration']);
  });

  it('each tab scrolls on its own, under the fixed header', () => {
    const { container } = open();
    expect(pane().querySelector(':scope > .dscroll')).not.toBeNull();
    expect(container.querySelector('.dscroll .hd')).toBeNull();
  });

  it('a sub-agent (no prompts) has no Chat tab and opens on Details, with its task', () => {
    open(agent, []);
    expect(tabs()).toEqual(['Details', 'Activity']);
    expect(sel()).toBe('Details');
    expect(within(pane()).getByText('Mine GitHub feature requests')).toBeInTheDocument();
  });

  it('opening one exact event (search, notification) shows it on Activity', () => {
    Element.prototype.scrollIntoView = vi.fn();
    open(main, talk, { highlightId: 'c1' });
    expect(sel()).toBe('Activity');
  });

  it('the chat opens at the newest message (like a messenger); the other tabs open at their top', () => {
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 900 });
    try {
      const { container } = open();
      expect((container.querySelector('#dpane-chat .dscroll') as HTMLElement).scrollTop).toBe(900);
      expect((container.querySelector('#dpane-details') as HTMLElement).scrollTop).toBe(0);
    } finally { delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight; }
  });

  it('history that loads after opening keeps the chat at the newest message; any new message brings you back down', () => {
    let h = 900;
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => h });
    try {
      const { container, rerender } = open();
      const sc = container.querySelector('#dpane-chat .dscroll') as HTMLElement;
      h = 1500;
      rerender(<AgentDrawer session={ses} agent={main} liveEvents={[...talk, { ...m, id: 'n2', ts: 3000, kind: 'narration', snippet: 'More.' }]} loadEvents={async () => []} onClose={() => {}} />);
      expect(sc.scrollTop).toBe(1500);
      sc.scrollTop = 200; fireEvent.scroll(sc); h = 2000;
      rerender(<AgentDrawer session={ses} agent={main} liveEvents={[...talk, { ...m, id: 'n3', ts: 4000, kind: 'narration', snippet: 'Even more.' }]} loadEvents={async () => []} onClose={() => {}} />);
      expect(sc.scrollTop).toBe(2000);
    } finally { delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight; }
  });

  it('a click in the chat does not let it drift up; a new step or answer brings you down even after you scrolled up', () => {
    let h = 900;
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => h });
    const more = (n: number) => [...talk, ...Array.from({ length: n }, (_, i) => ({ ...m, id: `x${i}`, ts: 3000 + i, kind: 'narration', snippet: `More ${i}.` }) as AvEvent)];
    try {
      const { container, rerender } = open();
      const sc = container.querySelector('#dpane-chat .dscroll') as HTMLElement;
      fireEvent.pointerDown(sc); fireEvent.keyDown(sc, { key: 'a' });
      h = 1500;
      rerender(<AgentDrawer session={ses} agent={main} liveEvents={more(1)} loadEvents={async () => []} onClose={() => {}} />);
      expect(sc.scrollTop).toBe(1500);
      sc.scrollTop = 300; fireEvent.scroll(sc);
      h = 1800;
      rerender(<AgentDrawer session={ses} agent={main} liveEvents={more(2)} loadEvents={async () => []} onClose={() => {}} />);
      expect(sc.scrollTop).toBe(1800);
      sc.scrollTop = 1800; fireEvent.scroll(sc);
      h = 2400;
      rerender(<AgentDrawer session={ses} agent={main} liveEvents={more(3)} loadEvents={async () => []} onClose={() => {}} />);
      expect(sc.scrollTop).toBe(2400);
    } finally { delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight; }
  });

  it('switching to another conversation opens it at its newest message, even after you scrolled up in the last one', () => {
    let h = 900;
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => h });
    try {
      const { container, rerender } = open();
      const sc = container.querySelector('#dpane-chat .dscroll') as HTMLElement;
      sc.scrollTop = 100; fireEvent.scroll(sc);
      h = 1300;
      const other = { ...ses, id: 'S2' };
      const evs2 = talk.map(e => ({ ...e, sessionId: 'S2', id: `b${e.id}` }));
      rerender(<AgentDrawer session={other} agent={main} liveEvents={evs2} loadEvents={async () => []} onClose={() => {}} />);
      expect((container.querySelector('#dpane-chat .dscroll') as HTMLElement).scrollTop).toBe(1300);
    } finally { delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight; }
  });

  it('opening a step or a thought keeps it where you clicked: the chat does not jump to the end as it grows', () => {
    let fire: (() => void) | null = null;
    const RO = globalThis.ResizeObserver;
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class { constructor(cb: () => void) { fire = cb; } observe() {} disconnect() {} };
    let h = 900;
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => h });
    try {
      const { container } = open();
      const sc = container.querySelector('#dpane-chat .dscroll') as HTMLElement;
      const toggle = sc.querySelector('button[aria-expanded]') as HTMLElement;
      sc.scrollTop = 900;
      fireEvent.click(toggle);
      h = 1400;
      act(() => fire!());
      expect(sc.scrollTop).toBe(900);
    } finally { delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight; (globalThis as { ResizeObserver: unknown }).ResizeObserver = RO; }
  });

  it('the chat area shrinking under it (the message box appears) does not count as scrolling up: it stays at the end', () => {
    let fire: (() => void) | null = null;
    const RO = globalThis.ResizeObserver;
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class { constructor(cb: () => void) { fire = cb; } observe() {} disconnect() {} };
    let h = 900, ch = 0;
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => h });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => ch });
    try {
      const { container } = open();
      const sc = container.querySelector('#dpane-chat .dscroll') as HTMLElement;
      expect(sc.scrollTop).toBe(900);
      h = 1300; fireEvent.scroll(sc); // a scroll event while the view moved under it (not up): 400 px now below, nobody scrolled
      act(() => fire!());
      expect(sc.scrollTop).toBe(1300);
    } finally {
      delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      (globalThis as { ResizeObserver: unknown }).ResizeObserver = RO;
    }
  });

  it('arrow keys move between the tabs', () => {
    open();
    fireEvent.keyDown(screen.getByRole('tab', { name: /Chat/ }), { key: 'ArrowRight' });
    expect(sel()).toBe('Details');
    fireEvent.keyDown(screen.getByRole('tab', { name: /Details/ }), { key: 'ArrowLeft' });
    expect(sel()).toBe('Chat');
  });
});
