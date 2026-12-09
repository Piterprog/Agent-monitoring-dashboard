import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import type { LibraryEntry, LibraryReport, LiveSession, Tip } from '@av/shared';

const D = 'https://code.claude.com/docs/en/';
const entries: LibraryEntry[] = [
  { id: 'compact', kind: 'guide', level: 'basics', topic: 'context', title: 'Compact at a breakpoint you choose', body: 'Compacting yourself keeps what matters.', steps: ['Finish a step.', 'Run /compact with a focus.'], action: { kind: 'command', text: '/compact keep the plan' }, habit: 'compact-manual', docUrl: D + 'context-window', verified: 'v' },
  { id: 'plan-mode', kind: 'guide', level: 'daily', topic: 'workflow', title: 'Plan first for fuzzy or risky work', body: 'Nothing changes until you approve.', steps: ['Shift+Tab to plan mode.', 'Approve the plan.'], habit: 'plan-mode', docUrl: D + 'permission-modes', verified: 'v' },
  { id: 'hooks', kind: 'guide', level: 'power', topic: 'workflow', title: 'Hooks: what must happen every time', body: 'A hook always runs.', steps: ['Add a PostToolUse hook.', 'Check with /hooks.'], example: '"matcher": "Edit|Write"', habit: 'hooks', docUrl: D + 'hooks-guide', verified: 'v' },
  { id: 'r-debug', kind: 'recipe', level: 'daily', topic: 'workflow', title: 'Debug to the root cause', body: 'Reproduce, find the cause, fix it with a test.', action: { kind: 'prompt', text: 'Reproduce it first.' }, docUrl: D + 'common-workflows', verified: 'v' },
  { id: 'write-skill', kind: 'skill', level: 'power', topic: 'skills', title: 'Write your own skill', body: 'Write a procedure down once.', steps: ['Pick a procedure.', 'Create SKILL.md.'], example: '---\nname: release-notes\n---', action: { kind: 'prompt', text: 'Turn what we just did into a skill' }, habit: 'own-skill', docUrl: D + 'skills', verified: 'v' },
];
const report: LibraryReport = {
  entries,
  habits: { 'compact-manual': { doing: true, evidence: 'You compacted by hand 3 times in the last 14 days' }, 'plan-mode': { doing: false, evidence: 'Not seen in the last 14 days' }, hooks: { doing: false, evidence: 'No hooks configured' }, 'own-skill': { doing: false, evidence: 'No skills of your own yet' } },
  next: [{ id: 'plan-mode', reason: '5 denied actions lately: agreeing on a plan first saves the back-and-forth' }],
  skills: { own: 0, ownUnused: 0, used: 2 },
  skill: { score: 43, rank: 'practitioner', next: { rank: 'skilled', min: 50, need: 7, habits: ['hooks'] },
    history: [{ day: '2026-11-20', score: 20 }, { day: '2026-11-27', score: 35 }, { day: '2026-12-01', score: 40 }, { day: '2026-12-03', score: 43 }] },
};
const news = { enabled: true, installed: '2.1.334', latest: '2.1.336', behind: 2, checkedAt: 1, error: null,
  releases: [{ version: '2.1.336', notes: ['Added search to the command lists in `/help`', 'Fixed a freeze', 'Added a', 'Added b', 'Fixed c'] }, { version: '2.1.335', notes: ['Added a line that says when automatic compaction gives up'] }] };
let newsNow: unknown = news;
vi.mock('../api', () => ({ api: { chatStatus: vi.fn(() => Promise.resolve({ available: false, reason: 'no-token' })), claudeCodeNews: vi.fn(() => Promise.resolve(newsNow)), tipLibrary: vi.fn(() => Promise.resolve(report)), tipsPicked: vi.fn(() => Promise.resolve([{ rule: 'plugin-match', subject: 'typescript-lsp', at: 1, text: 'Installed typescript-lsp' }])) } }));
import { Tips } from './Tips';

const tip = (o: Partial<Tip>): Tip => ({ key: 'k', rule: 'ctx-high', level: 'tip', topic: 'context', subject: '*', title: 'Compact at this breakpoint', why: 'w', action: { kind: 'command', text: '/compact' }, docUrl: D + 'x', firedAt: 1, ...o });
const sess = { id: 'S', name: 'Fix login', cwd: '/w/app', status: 'idle', startedAt: 0, agents: [] } as unknown as LiveSession;
const h = { act: vi.fn(), mute: vi.fn(), ask: vi.fn(), askDisabled: () => undefined, claim: vi.fn() };
const lib = () => screen.getByRole('region', { name: 'Library' });

beforeEach(() => { history.replaceState(null, '', '#/tips'); newsNow = news; });

describe('Tips screen', () => {
  it('nothing to fix: a calm line, and the Library is still there', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    expect(screen.getByText(/Nothing to fix right now/)).toBeInTheDocument();
    expect(await screen.findByText('Compact at a breakpoint you choose')).toBeInTheDocument();
  });

  it('Got it on a card for several sessions answers the tip in each of them', () => {
    h.act.mockClear();
    render(<Tips tips={[tip({ key: 'a', sessionId: 'S' }), tip({ key: 'a2', sessionId: 'S2' })]} sessions={[sess, { ...sess, id: 'S2', name: 'Cart work' } as LiveSession]} handlers={h} onOpenSession={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(h.act.mock.calls.map(c => c[0]).sort()).toEqual(['a', 'a2']);
    expect(h.act.mock.calls.every(c => c[1] === 'dismiss')).toBe(true);
  });
  it('For you now: one card per tip, with the sessions it fired in (a name opens its session)', () => {
    const onOpen = vi.fn();
    const s2 = { ...sess, id: 'S2', name: 'Cart work' } as LiveSession;
    render(<Tips tips={[tip({ key: 'a', sessionId: 'S' }), tip({ key: 'a2', sessionId: 'S2' }), tip({ key: 'b', title: 'Pick the model per task', rule: 'model-mix' })]} sessions={[sess, s2]} handlers={h} onOpenSession={onOpen} />);
    const now = screen.getByRole('region', { name: 'For you now' });
    expect(within(now).getAllByText('Compact at this breakpoint')).toHaveLength(1);
    fireEvent.click(within(now).getByRole('button', { name: /Cart work/ }));
    expect(onOpen).toHaveBeenCalledWith('S2');
    expect(within(now).getByText('Pick the model per task')).toBeInTheDocument();
  });

  it('For you now shows the first 5 tips, the rest behind "Show N more"', () => {
    const many = Array.from({ length: 8 }, (_, i) => tip({ key: `t${i}`, rule: `r${i}`, title: `Tip ${i}` }));
    render(<Tips tips={many} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const now = screen.getByRole('region', { name: 'For you now' });
    expect(within(now).queryByText('Tip 5')).toBeNull();
    fireEvent.click(within(now).getByRole('button', { name: 'Show 3 more' }));
    expect(within(now).getByText('Tip 7')).toBeInTheDocument();
  });

  it('your habits: progress in use, out of what the dashboard can see', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const p = await screen.findByRole('group', { name: 'Your habits' });
    expect(p.textContent).toMatch(/1 of 4 habits/);
    expect(within(p).getByText('Basics').closest('[data-level]')!.textContent).toMatch(/1\/1/);
  });

  it('your Claude Code level: a scale Beginner → Expert with your score, the change this week, the road to the next rank', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
    try {
      render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
      const m = await screen.findByRole('meter', { name: 'Your Claude Code level' });
      expect(m.getAttribute('aria-valuenow')).toBe('43');
      expect(m.getAttribute('aria-valuetext')).toBe('Practitioner, 43 of 100');
      const card = m.closest('.sk-meter')! as HTMLElement;
      for (const r of ['Beginner', 'Practitioner', 'Skilled', 'Advanced', 'Expert']) expect(within(card).getAllByText(r).length).toBeGreaterThan(0);
      expect(card.textContent).toMatch(/\+8 in 7 days/);
      expect(card.textContent).toMatch(/7 points to Skilled/);
      fireEvent.click(within(card).getByRole('button', { name: /Hooks: what must happen every time/ }));
      const hooks = within(lib()).getByRole('article', { name: 'Hooks: what must happen every time' });
      expect(hooks.getAttribute('aria-current')).toBe('true');
    } finally { vi.useRealTimers(); }
  });

  it('Next for you: the habit that pays off most, with the reason from your data; Show me how opens it', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const next = await screen.findByRole('region', { name: 'Next for you' });
    expect(within(next).getByText('Plan first for fuzzy or risky work')).toBeInTheDocument();
    expect(within(next).getByText(/5 denied actions lately/)).toBeInTheDocument();
    fireEvent.click(within(next).getByRole('button', { name: /Show me how/ }));
    const card = within(lib()).getByRole('article', { name: 'Plan first for fuzzy or risky work' });
    expect(within(card).getByText('Shift+Tab to plan mode.')).toBeVisible();
    expect(card.getAttribute('aria-current')).toBe('true');
  });

  it('guides by level, each with what your data says: You do this / New for you', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const done = await within(lib()).findByRole('article', { name: 'Compact at a breakpoint you choose' });
    expect(within(done).getByText('You do this').getAttribute('title')).toMatch(/compacted by hand 3 times/);
    const fresh = within(lib()).getByRole('article', { name: 'Plan first for fuzzy or risky work' });
    expect(within(fresh).getByText('New for you')).toBeInTheDocument();
    expect(within(lib()).getByRole('heading', { name: /Basics/ })).toBeInTheDocument();
    expect(within(lib()).getByRole('heading', { name: /Power user/ })).toBeInTheDocument();
  });

  it('a guide is one row (status, title, its command); a click opens what it is, the steps, the example and the docs', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const card = await within(lib()).findByRole('article', { name: 'Hooks: what must happen every time' });
    const row = within(card).getByRole('button', { name: /Hooks: what must happen every time/ });
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(within(card).queryByText('Add a PostToolUse hook.')).toBeNull();
    expect(within(card).queryByText('A hook always runs.')).toBeNull();
    const compact = within(lib()).getByRole('article', { name: 'Compact at a breakpoint you choose' });
    expect(within(compact).getByText('/compact')).toBeInTheDocument(); // the command, short, on the row
    fireEvent.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(within(card).getByText('A hook always runs.')).toBeInTheDocument();
    expect(within(card).getByText('Add a PostToolUse hook.')).toBeInTheDocument();
    expect(within(card).getByText('"matcher": "Edit|Write"')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: /Docs/ })).toBeInTheDocument();
    fireEvent.click(row);
    expect(within(card).queryByText('Add a PostToolUse hook.')).toBeNull();
  });

  it('Recipes: ready prompts that go to Claude (pre-filled, never sent) or the clipboard', async () => {
    const ask = vi.fn();
    render(<Tips tips={[]} sessions={[]} handlers={{ ...h, ask }} onOpenSession={() => {}} />);
    await within(lib()).findByText('Compact at a breakpoint you choose');
    fireEvent.click(within(lib()).getByRole('tab', { name: /Recipes/ }));
    const card = within(lib()).getByRole('article', { name: 'Debug to the root cause' });
    fireEvent.click(within(card).getByRole('button', { name: 'Ask Claude' }));
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Debug to the root cause', action: { kind: 'prompt', text: 'Reproduce it first.' } }));
    expect(within(card).getByRole('button', { name: 'Copy prompt' })).toBeInTheDocument();
  });

  it('Write a skill: the guide, the template to copy, your own skill numbers', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    await within(lib()).findByText('Compact at a breakpoint you choose');
    fireEvent.click(within(lib()).getByRole('tab', { name: /Write a skill/ }));
    expect(within(lib()).getByText('Create SKILL.md.')).toBeInTheDocument();
    expect(within(lib()).getByText(/name: release-notes/)).toBeInTheDocument();
    expect(within(lib()).getByRole('button', { name: 'Copy the template' })).toBeInTheDocument();
    expect(within(lib()).getByText(/No skills of your own yet/)).toBeInTheDocument();
  });

  it('the Library tabs work like tabs: one Tab stop, arrows and Home / End move and select', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    await within(lib()).findByText('Compact at a breakpoint you choose');
    const [g, r, k] = within(lib()).getAllByRole('tab');
    expect([g!.tabIndex, r!.tabIndex, k!.tabIndex]).toEqual([0, -1, -1]);
    g!.focus();
    fireEvent.keyDown(g!, { key: 'ArrowRight' });
    expect(r!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(r);
    expect([g!.tabIndex, r!.tabIndex]).toEqual([-1, 0]);
    fireEvent.keyDown(r!, { key: 'End' });
    expect(document.activeElement).toBe(k);
    fireEvent.keyDown(k!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(g);
    fireEvent.keyDown(g!, { key: 'ArrowLeft' });
    expect(k!.getAttribute('aria-selected')).toBe('true');
  });

  it('search and "Only new for me" narrow the guides', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    await within(lib()).findByText('Compact at a breakpoint you choose');
    expect(within(lib()).getByRole('searchbox', { name: /Search the Library/ })).toHaveAttribute('data-search'); // / focuses it
    fireEvent.change(within(lib()).getByRole('searchbox', { name: /Search the Library/ }), { target: { value: 'hook' } });
    expect(within(lib()).getAllByRole('article').map(a => a.getAttribute('aria-label'))).toEqual(['Hooks: what must happen every time']);
    fireEvent.change(within(lib()).getByRole('searchbox', { name: /Search the Library/ }), { target: { value: '' } });
    fireEvent.click(within(lib()).getByRole('checkbox', { name: /Only new for me/ }));
    expect(within(lib()).getAllByRole('article').map(a => a.getAttribute('aria-label'))).toEqual(['Plan first for fuzzy or risky work', 'Hooks: what must happen every time']);
  });

  it('#/tips/<entry> opens that entry (a tip’s "Learn how")', async () => {
    history.replaceState(null, '', '#/tips/r-debug');
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const card = await within(lib()).findByRole('article', { name: 'Debug to the root cause' });
    expect(card.getAttribute('aria-current')).toBe('true');
    await act(async () => { history.replaceState(null, '', '#/tips/hooks'); window.dispatchEvent(new HashChangeEvent('hashchange')); });
    const hooks = within(lib()).getByRole('article', { name: 'Hooks: what must happen every time' });
    expect(hooks.getAttribute('aria-current')).toBe('true');
    expect(within(hooks).getByText('Add a PostToolUse hook.')).toBeInTheDocument();
  });

  it('What is new in Claude Code: your version, how far behind, the update command, each newer release with its notes', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const r = await screen.findByRole('region', { name: /What.s new in Claude Code/ });
    expect(r.textContent).toMatch(/You run 2\.1\.334/);
    expect(r.textContent).toMatch(/2 releases behind/);
    expect(r.textContent).not.toMatch(/2\+/);
    expect(within(r).getByText('claude update')).toBeInTheDocument();
    expect(within(r).getByRole('heading', { name: /2\.1\.336/ })).toBeInTheDocument();
    expect(within(r).getByRole('heading', { name: /2\.1\.335/ })).toBeInTheDocument();
    expect(within(r).getByText(/Added search to the command lists/)).toBeInTheDocument();
    expect(within(r).queryByText('Fixed c')).toBeNull();
    fireEvent.click(within(r).getByRole('button', { name: /all 5 changes/ }));
    expect(within(r).getByText('Fixed c')).toBeInTheDocument();
    expect(within(r).getByRole('link', { name: /Full changelog/ }).getAttribute('href')).toBe('https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md');
  });

  it('what needs you now comes before the news', async () => {
    render(<Tips tips={[tip({ key: 'a', sessionId: 'S' })]} sessions={[sess]} handlers={h} onOpenSession={() => {}} />);
    const news = await screen.findByRole('region', { name: /What.s new in Claude Code/ });
    const now = screen.getByRole('region', { name: 'For you now' });
    expect(now.compareDocumentPosition(news) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a lower bound reads "N+ releases behind"', async () => {
    newsNow = { ...news, more: true };
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const r = await screen.findByRole('region', { name: /What.s new in Claude Code/ });
    expect(r.textContent).toMatch(/2\+ releases behind/);
  });

  it('up to date: what is new in yours; the check off: nothing shown', async () => {
    newsNow = { ...news, installed: '2.1.336', behind: 0, releases: [news.releases[0]] };
    const { unmount } = render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    const r = await screen.findByRole('region', { name: /What.s new in Claude Code/ });
    expect(r.textContent).toMatch(/up to date/);
    expect(within(r).queryByText('claude update')).toBeNull();
    unmount();
    newsNow = { ...news, enabled: false, releases: [], latest: null };
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    await screen.findByText('Compact at a breakpoint you choose');
    expect(screen.queryByRole('region', { name: /What.s new in Claude Code/ })).toBeNull();
  });

  it('habits picked up are noted once, quietly', async () => {
    render(<Tips tips={[]} sessions={[]} handlers={h} onOpenSession={() => {}} />);
    expect(await screen.findByText('Installed typescript-lsp')).toBeInTheDocument();
  });
});
