import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import type { AvEvent, LiveAgent, LiveSession } from '@av/shared';
import { SidePanel, linksOf, plansOf, tasksOf } from './SidePanel';
import { api } from '../api';

let n = 0;
const ev = (p: Partial<AvEvent>): AvEvent => ({ id: `e${++n}`, ts: 1000 + n, sessionId: 'S1', agentId: 'main', kind: 'tool_call', ...p } as AvEvent);
/** newest first, as the drawer keeps them */
const newestFirst = (list: AvEvent[]) => [...list].sort((a, b) => b.ts - a.ts);

describe('tasksOf', () => {
  it('the latest TodoWrite list wins', () => {
    const t = tasksOf(newestFirst([
      ev({ tool: 'TodoWrite', target: '0/1 done', snippet: '[ ] Old' }),
      ev({ tool: 'TodoWrite', target: '1/3 done', snippet: '[x] Write tests\n[>] Build panel\n[ ] Ship' }),
    ]));
    expect(t.items).toEqual([
      { text: 'Write tests', status: 'completed' },
      { text: 'Build panel', status: 'in_progress' },
      { text: 'Ship', status: 'pending' },
    ]);
  });
  it('TaskCreate tasks are numbered in order and TaskUpdate sets their status', () => {
    const t = tasksOf(newestFirst([
      ev({ tool: 'TaskCreate', target: 'Research' }),
      ev({ tool: 'TaskCreate', target: 'Implement' }),
      ev({ tool: 'TaskUpdate', target: '1', snippet: 'in_progress' }),
      ev({ tool: 'TaskUpdate', target: '1', snippet: 'completed' }),
      ev({ tool: 'TaskUpdate', target: '2', snippet: 'in_progress' }),
    ]));
    expect(t.items).toEqual([
      { text: 'Research', status: 'completed' },
      { text: 'Implement', status: 'in_progress' },
    ]);
  });
  it('numbering skips a failed TaskCreate and runs per session (a chat branch has its own 1, 2 …)', () => {
    const t = tasksOf(newestFirst([
      ev({ tool: 'TaskCreate', target: 'A', callId: 'c1' }),
      ev({ tool: 'TaskCreate', target: 'Broken', callId: 'c2' }),
      ev({ kind: 'tool_result', callId: 'c2', ok: false }),
      ev({ tool: 'TaskCreate', target: 'B', callId: 'c3' }),
      ev({ tool: 'TaskCreate', target: 'Branch task', callId: 'c4', sessionId: 'BR' }),
      ev({ tool: 'TaskUpdate', target: '2', snippet: 'completed' }),
      ev({ tool: 'TaskUpdate', target: '1', snippet: 'in_progress', sessionId: 'BR' }),
    ]));
    expect(t.items).toEqual([
      { text: 'A', status: 'pending' },
      { text: 'B', status: 'completed' },
      { text: 'Branch task', status: 'in_progress' },
    ]);
  });
  it('an emptied to-do list replaces the old one', () => {
    const t = tasksOf(newestFirst([ev({ tool: 'TodoWrite', target: '0/1 done', snippet: '[>] Old' }), ev({ tool: 'TodoWrite', target: '0/0 done', snippet: '' })]));
    expect(t.items).toEqual([]);
  });
  it('a deleted task leaves the list; nothing → empty', () => {
    expect(tasksOf(newestFirst([ev({ tool: 'TaskCreate', target: 'A' }), ev({ tool: 'TaskUpdate', target: '1', snippet: 'deleted' })])).items).toEqual([]);
    expect(tasksOf([]).items).toEqual([]);
  });
});

describe('plansOf', () => {
  it('plans newest first, only those with text', () => {
    const p = plansOf(newestFirst([ev({ tool: 'ExitPlanMode', snippet: '# One' }), ev({ tool: 'ExitPlanMode' }), ev({ tool: 'ExitPlanMode', snippet: '# Two' })]));
    expect(p.map(x => x.text)).toEqual(['# Two', '# One']);
  });
});

describe('linksOf', () => {
  it('finds links in answers, prompts and fetched pages; pull requests first, each once, trailing punctuation dropped', () => {
    const l = linksOf(newestFirst([
      ev({ kind: 'narration', snippet: 'See https://example.com/docs/page. Also (https://example.com/a).' }),
      ev({ kind: 'prompt', target: 'look at https://example.com/docs/page' }),
      ev({ kind: 'tool_call', tool: 'WebFetch', target: 'https://news.example.org/x' }),
      ev({ kind: 'command_output', snippet: 'Opened https://github.com/acme/app/pull/42 for review' }),
    ]));
    expect(l.map(x => x.url)).toEqual(['https://github.com/acme/app/pull/42', 'https://news.example.org/x', 'https://example.com/docs/page', 'https://example.com/a']);
    expect(l[0]).toMatchObject({ pr: true, label: '#42 · acme/app' });
  });
  it('pull requests a command made or printed count too, with what was last done to them (a merge names only the number)', () => {
    const l = linksOf(newestFirst([
      ev({ kind: 'tool_result', prs: [{ url: 'https://github.com/acme/app/pull/89', number: 89, action: 'created' }] }),
      ev({ kind: 'tool_result', prs: [{ url: 'https://github.com/acme/app/pull/90', number: 90, action: 'created' }] }),
      ev({ kind: 'tool_result', prs: [{ url: 'https://gitlab.example.com/g/p/-/merge_requests/3' }] }),
      ev({ kind: 'tool_result', prs: [{ number: 89, action: 'merged' }] }),
    ]));
    expect(l.map(x => [x.label, x.state])).toEqual([
      ['!3 · g/p', undefined], ['#90 · acme/app', 'created'], ['#89 · acme/app', 'merged'],
    ]);
  });
  it('one pull request once, whatever page of it was linked; a number-only action marks only an unambiguous PR', () => {
    const l = linksOf(newestFirst([
      ev({ kind: 'narration', snippet: 'Opened https://github.com/o/r/pull/12 — diff at https://github.com/o/r/pull/12/files and https://github.com/o/r/pull/12#issuecomment-9' }),
      ev({ kind: 'tool_result', prs: [{ url: 'https://github.com/o/r/pull/12', number: 12, action: 'created' }] }),
      ev({ kind: 'narration', snippet: 'Also https://github.com/o/api/pull/51 and https://gitlab.com/g/p/-/merge_requests/51' }),
      ev({ kind: 'tool_result', prs: [{ number: 51, action: 'closed' }] }),
    ]));
    expect(l.filter(x => x.pr).map(x => [x.url, x.state])).toEqual([
      ['https://github.com/o/api/pull/51', undefined], ['https://gitlab.com/g/p/-/merge_requests/51', undefined], ['https://github.com/o/r/pull/12', 'created'],
    ]);
  });
  it('GitLab merge requests in nested groups count as pull requests; links that differ only by query keep it in the label', () => {
    const l = linksOf([ev({ kind: 'narration', snippet: 'MR https://gitlab.com/acme/ops/tools/app/-/merge_requests/48 and http://localhost:8080/?q=a and http://localhost:8080/?q=b' })]);
    expect(l[0]).toMatchObject({ pr: true, label: '!48 · tools/app' });
    expect(l.slice(1).map(x => x.label)).toEqual(['localhost:8080/?q=a', 'localhost:8080/?q=b']);
  });
  it('a link whose secret was redacted (a webhook with sig=[REDACTED]) is left out: it cannot be opened', () => {
    const l = linksOf([ev({ kind: 'prompt', target: 'hook https://x.environment.api.powerplatform.com:443/powerautomate/invoke?api-version=1&sig=[REDACTED] and https://example.com/ok' })]);
    expect(l.map(x => x.url)).toEqual(['https://example.com/ok']);
  });
  it('balanced parentheses stay in a link, a closing one after it does not; a markdown link keeps its URL', () => {
    const l = linksOf([ev({ kind: 'narration', snippet: 'See https://en.wikipedia.org/wiki/Foo_(bar) and [docs](https://example.com/a_b_) or (https://example.com/x).' })]);
    expect(l.map(x => x.url)).toEqual(['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://example.com/a_b_', 'https://example.com/x']);
  });
  it('pull requests read number first; a page route (#/…) stays in the label', () => {
    const l = linksOf([ev({ kind: 'narration', snippet: 'https://github.com/acme/app/pull/74 http://localhost:7433/#/chats http://localhost:7433/#/graph' })]);
    expect(l.map(x => x.label)).toEqual(['#74 · acme/app', 'localhost:7433/#/chats', 'localhost:7433/#/graph']);
  });
  it('only http(s) links', () => {
    expect(linksOf([ev({ kind: 'narration', snippet: 'javascript:alert(1) file:///etc/passwd ftp://x.org' })])).toEqual([]);
  });
});

const session = { id: 'S1', name: 'Demo', cwd: '/w/demo', status: 'idle', agents: [], kind: 'interactive' } as unknown as LiveSession;
const agent = { id: 'main' } as unknown as LiveAgent;

describe('SidePanel', () => {
  beforeEach(() => { localStorage.clear(); vi.spyOn(api, 'get').mockResolvedValue([] as never); });
  it('a plan older than the loaded journal still shows: it asks the server for the whole conversation', async () => {
    const get = vi.fn().mockResolvedValue([ev({ id: 'old', ts: 1, tool: 'ExitPlanMode', snippet: '# Old plan' })]);
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} get={get as never} />);
    expect(get).toHaveBeenCalledWith('/api/sessions/S1/side');
    expect(await screen.findByText(/Old plan ·/)).toBeTruthy(); // the plan's title in its row
    fireEvent.click(screen.getByRole('button', { name: /Plan/ }));
    expect(screen.getByText('Old plan')).toBeTruthy();
  });
  it('Remote Control: a row that opens its dialog for this session and says when it is connected', async () => {
    const seen: string[] = [];
    const h = (e: Event) => seen.push((e as CustomEvent<{ id: string }>).detail.id);
    window.addEventListener('av:remote-control', h);
    try {
      const { rerender } = render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} get={vi.fn().mockResolvedValue([]) as never} />);
      expect(screen.getByText('Continue it on your phone or at claude.ai/code')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Remote Control/ }));
      expect(seen).toEqual(['S1']);
      rerender(<SidePanel session={{ ...session, remoteUrl: 'https://claude.ai/code/session_01ABCDEFGHIJ' } as LiveSession} agent={agent} events={[]} details={null} changes={null} get={vi.fn().mockResolvedValue([]) as never} />);
      expect(screen.getByText('Connected · open it on your phone')).toBeTruthy();
    } finally { window.removeEventListener('av:remote-control', h); }
  });
  it('a conversation continued under a new id also brings the old id’s plans and links', async () => {
    const get = vi.fn(async (u: string) => (u.includes('/OLD/') ? [ev({ id: 'op', ts: 1, sessionId: 'OLD', tool: 'ExitPlanMode', snippet: '# From before' })] : []));
    render(<SidePanel session={{ ...session, continuesFrom: 'OLD' } as LiveSession} agent={agent} events={[]} details={null} changes={null} get={get as never} />);
    expect(get).toHaveBeenCalledWith('/api/sessions/OLD/side');
    expect(await screen.findByText(/From before ·/)).toBeTruthy();
  });
  it('opens on its menu; a row opens its view, Back returns, the choice is remembered', () => {
    const events = newestFirst([ev({ tool: 'TodoWrite', target: '1/2 done', snippet: '[x] A\n[ ] B' }), ev({ tool: 'ExitPlanMode', snippet: '# The plan' })]);
    const { unmount } = render(<SidePanel session={session} agent={agent} events={events} details={<p>DETAILS</p>} changes={<p>CHANGES</p>} />);
    const menu = screen.getByRole('navigation', { name: 'Sections' });
    expect(menu.textContent).toContain('1/2 done');
    fireEvent.click(screen.getByRole('button', { name: /Tasks/ }));
    expect(screen.getByRole('list', { name: 'Tasks' }).textContent).toContain('B');
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    fireEvent.click(screen.getByRole('button', { name: /Plan/ }));
    expect(screen.getByText('The plan')).toBeTruthy();
    unmount();
    render(<SidePanel session={session} agent={agent} events={events} details={<p>DETAILS</p>} changes={<p>CHANGES</p>} />);
    expect(screen.getByText('The plan')).toBeTruthy();
  });
  it('each row previews what is inside; sections with nothing yet are small chips under "Nothing yet"', () => {
    const events = newestFirst([ev({ tool: 'Edit', target: '/w/a/main.tf' }), ev({ tool: 'Write', target: '/w/b/vars.tf' }), ev({ kind: 'narration', snippet: 'https://github.com/acme/app/pull/7' })]);
    render(<SidePanel session={session} agent={agent} events={events} details={null} changes={null} />);
    const menu = screen.getByRole('navigation', { name: 'Sections' });
    expect(menu.textContent).toContain('vars.tf · main.tf');
    expect(menu.textContent).toContain('#7 · acme/app');
    const chips = [...menu.querySelectorAll('.sp-echip')].map(b => b.textContent);
    expect(chips).toEqual(['Tasks', 'Plan', 'Links']); // the only link is a pull request: it is under Pull requests
  });
  it('pull requests have their own section; Links keeps the other links', () => {
    const events = newestFirst([ev({ kind: 'narration', snippet: 'Opened https://github.com/acme/app/pull/7 · see https://docs.example.com/guide and https://gitlab.com/acme/ops/app/-/merge_requests/9' })]);
    render(<SidePanel session={session} agent={agent} events={events} details={null} changes={null} />);
    const prRow = screen.getByRole('button', { name: 'Pull requests, 2' });
    expect(prRow.textContent).toContain('#7 · acme/app +1'); // the first one, and how many more
    const linkRow = screen.getByRole('button', { name: 'Links, 1' });
    expect(linkRow.textContent).toContain('docs.example.com/guide');
    // Pull requests come right before Links
    const rows = [...screen.getByRole('navigation', { name: 'Sections' }).querySelectorAll('.sp-row')].map(r => r.getAttribute('aria-label'));
    expect(rows.indexOf('Pull requests, 2') + 1).toBe(rows.indexOf('Links, 1'));
    fireEvent.click(prRow);
    expect(screen.getByRole('heading', { name: 'Pull requests' })).toBeTruthy();
    const prLinks = [...document.querySelectorAll('.sp-body a')].map(a => a.getAttribute('href'));
    expect(prLinks.sort()).toEqual(['https://github.com/acme/app/pull/7', 'https://gitlab.com/acme/ops/app/-/merge_requests/9']);
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    fireEvent.click(screen.getByRole('button', { name: 'Links, 1' }));
    expect([...document.querySelectorAll('.sp-body a')].map(a => a.getAttribute('href'))).toEqual(['https://docs.example.com/guide']);
  });
  it('a pull request a command made shows without Claude naming it, with its state ("opened here", "merged")', () => {
    const events = newestFirst([
      ev({ kind: 'tool_result', prs: [{ url: 'https://github.com/acme/app/pull/89', number: 89, action: 'created' }] }),
      ev({ kind: 'tool_result', prs: [{ url: 'https://github.com/acme/app/pull/90', number: 90, action: 'created' }] }),
      ev({ kind: 'tool_result', prs: [{ number: 89, action: 'merged' }] }),
    ]);
    render(<SidePanel session={session} agent={agent} events={events} details={null} changes={null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pull requests, 2' }));
    const rows = [...document.querySelectorAll('.sp-body a')].map(a => a.textContent);
    expect(rows).toEqual(['#90 · acme/appopened here', '#89 · acme/appmerged']); // newest first
  });
  it('no pull requests yet: a "Pull requests" chip under Nothing yet', async () => {
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} />);
    fireEvent.click(screen.getByRole('button', { name: /^Pull requests/ }));
    expect(await screen.findByText('No pull requests yet')).toBeTruthy();
  });
  it('Details and Changes show what the drawer passes; empty views say so', async () => {
    render(<SidePanel session={session} agent={agent} events={[]} details={<p>DETAILS</p>} changes={<p>CHANGES</p>} />);
    fireEvent.click(screen.getByRole('button', { name: /Changes/ }));
    fireEvent.click(screen.getByRole('tab', { name: /By Claude/ })); // nothing edited: it opens on git
    expect(await screen.findByText('No edits yet')).toBeTruthy(); // "Loading…" until the conversation's data is in
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    fireEvent.click(screen.getByRole('button', { name: /Links/ }));
    expect(screen.getByText('No links yet')).toBeTruthy();
    // the section's own class never shares a name with a list inside it (sp-links once took the list's padding:0)
    const body = document.querySelector('.sp-body')!;
    expect(body.classList.contains('spv-links')).toBe(true);
    expect(body.classList.contains('sp-links')).toBe(false);
  });
  it('Terminal gives the command to open it, with a copy button', () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} />);
    fireEvent.click(screen.getByRole('button', { name: /Terminal/ }));
    expect(screen.getByText(/claude --resume S1/)).toBeTruthy();
  });
  it('Esc steps back from a section to the menu, then closes the panel', () => {
    const onClose = vi.fn();
    render(<SidePanel session={session} agent={agent} events={[]} details={<p>DETAILS</p>} changes={null} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /^Details/ }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('focus follows: an opened section focuses its heading; back returns focus to the card it came from', () => {
    render(<SidePanel session={session} agent={agent} events={[]} details={<p>DETAILS</p>} changes={null} />);
    fireEvent.click(screen.getByRole('button', { name: /^Details/ }));
    expect(screen.getByRole('heading', { name: 'Details' })).toHaveFocus();
    expect(screen.getByRole('complementary')).toHaveAccessibleName('Side panel'); // the landmark keeps its name
    fireEvent.click(screen.getByRole('button', { name: 'All sections' }));
    expect(screen.getByRole('button', { name: /^Details/ })).toHaveFocus();
  });
  it('cards are named by their section (and count); the preview is their description', () => {
    const events = newestFirst([ev({ tool: 'Edit', target: '/w/a.ts' }), ev({ tool: 'Edit', target: '/w/b.ts' })]);
    render(<SidePanel session={session} agent={agent} events={events} details={null} changes={null} />);
    const row = screen.getByRole('button', { name: 'Changes, 2' });
    expect(row).toHaveAccessibleDescription('b.ts · a.ts');
    expect(row.querySelector('.sp-count')!.textContent).toBe('2');
    expect(screen.getByRole('button', { name: 'Tasks' })).toHaveAccessibleDescription(/to-do list/);
  });
  it('Changes: what git shows as uncommitted (anyone’s) next to what Claude edited; the row says how many', async () => {
    const git = { root: '/w', branch: 'main', truncated: false, diff: '', files: [{ path: 'x.ts', status: 'M', staged: false, added: 2, removed: 0 }, { path: 'y.ts', status: '?', staged: false }] };
    const gitFn = vi.fn(async () => git);
    const get = vi.fn(async (u: string) => (u.includes('/files') ? { files: [{ path: '/w/a.ts', lastTs: 1 }], total: 1 } : []));
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={<p>BY CLAUDE</p>} get={get as never} git={gitFn as never} />);
    const row = await screen.findByRole('button', { name: 'Changes, 1' });
    await waitFor(() => expect(row).toHaveAccessibleDescription(/^2 uncommitted · a\.ts/));
    fireEvent.click(row);
    const tabs = screen.getByRole('tablist', { name: 'Changes' });
    expect(within(tabs).getByRole('tab', { name: /Uncommitted/ })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('2 uncommitted files')).toBeTruthy();
    fireEvent.click(within(tabs).getByRole('tab', { name: /By Claude/ }));
    expect(screen.getByText('BY CLAUDE')).toBeTruthy();
    fireEvent.keyDown(within(tabs).getByRole('tab', { name: /By Claude/ }), { key: 'ArrowLeft' }); // arrows move between the two
    expect(within(tabs).getByRole('tab', { name: /Uncommitted/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(/Uncommitted/);
  });
  it('Changes with nothing uncommitted opens on what Claude edited; a sub-agent has no git view', async () => {
    const gitFn = vi.fn(async () => ({ root: '/w', branch: 'main', truncated: false, diff: '', files: [] }));
    const get = vi.fn(async (u: string) => (u.includes('/files') ? { files: [{ path: '/w/a.ts', lastTs: 1 }], total: 1 } : []));
    const { unmount } = render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={<p>BY CLAUDE</p>} get={get as never} git={gitFn as never} />);
    await waitFor(() => expect(gitFn).toHaveBeenCalledWith('S1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Changes, 1' }));
    expect(screen.getByText('BY CLAUDE')).toBeTruthy();
    unmount(); get.mockClear(); gitFn.mockClear();
    render(<SidePanel session={session} agent={{ ...agent, id: 'sub1' } as never} events={[]} details={null} changes={<p>BY CLAUDE</p>} get={get as never} git={gitFn as never} />);
    expect(await screen.findByText('BY CLAUDE')).toBeTruthy(); // the remembered section: Changes
    expect(screen.queryByRole('tablist', { name: 'Changes' })).toBeNull();
    expect(gitFn).not.toHaveBeenCalled();
  });
  it('resizable: drag its left edge (wider to the left), the width is remembered; double-click resets; arrow keys too', () => {
    localStorage.removeItem('av.chats.sideW');
    Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true });
    const { unmount } = render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} resizable />);
    const aside = screen.getByRole('complementary');
    const grip = screen.getByRole('separator', { name: 'Resize the side panel' });
    expect(aside.style.getPropertyValue('--spw')).toBe('');
    Object.defineProperty(aside, 'offsetWidth', { value: 400, configurable: true });
    fireEvent.pointerDown(grip, { button: 0, clientX: 1000 });
    fireEvent.pointerMove(grip, { clientX: 900 });
    fireEvent.pointerUp(grip, { clientX: 800 });
    expect(aside.style.getPropertyValue('--spw')).toBe('600px');
    expect(localStorage.getItem('av.chats.sideW')).toBe('600');
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(aside.style.getPropertyValue('--spw')).toBe('624px');
    fireEvent.pointerDown(grip, { button: 0, clientX: 1000 });
    fireEvent.pointerUp(grip, { clientX: -2000 }); // never wider than 70% of the window
    expect(aside.style.getPropertyValue('--spw')).toBe('1120px');
    unmount();
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} resizable />);
    expect(screen.getByRole('complementary').style.getPropertyValue('--spw')).toBe('1120px');
    fireEvent.doubleClick(screen.getByRole('separator', { name: 'Resize the side panel' }));
    expect(screen.getByRole('complementary').style.getPropertyValue('--spw')).toBe('');
    expect(localStorage.getItem('av.chats.sideW')).toBeNull();
  });
  it('the chat beside it keeps at least 420 px', () => {
    localStorage.setItem('av.chats.sideW', '900');
    Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true });
    render(<div style={{ width: 1000 }} ref={el => { if (el) Object.defineProperty(el, 'offsetWidth', { value: 1000, configurable: true }); }}><SidePanel session={session} agent={agent} events={[]} details={null} changes={null} resizable /></div>);
    const grip = screen.getByRole('separator', { name: 'Resize the side panel' });
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(screen.getByRole('complementary').style.getPropertyValue('--spw')).toBe('580px');
    localStorage.removeItem('av.chats.sideW');
  });
  it('it slides open once: the opening animation does not replay after a drag (or any later re-render)', () => {
    const { rerender } = render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} resizable opening />);
    const aside = screen.getByRole('complementary');
    expect(aside).toHaveClass('opening');
    act(() => { aside.dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'sp-grow' })); });
    expect(aside).not.toHaveClass('opening');
    rerender(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} resizable opening />);
    expect(aside).not.toHaveClass('opening');
  });
  it('a smaller window shrinks a remembered width at once; the edge says its range', () => {
    localStorage.setItem('av.chats.sideW', '1000');
    Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true });
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} resizable />);
    expect(screen.getByRole('complementary').style.getPropertyValue('--spw')).toBe('1000px');
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(screen.getByRole('complementary').style.getPropertyValue('--spw')).toBe('700px');
    const grip = screen.getByRole('separator', { name: 'Resize the side panel' });
    expect(grip).toHaveAttribute('aria-valuemin', '320');
    expect(grip).toHaveAttribute('aria-valuenow', '700');
    localStorage.removeItem('av.chats.sideW');
  });
  it('not resizable while it slides over the chat (narrow window)', () => {
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} />);
    expect(screen.queryByRole('separator', { name: 'Resize the side panel' })).toBeNull();
  });
  it('the close button calls onClose', () => {
    const onClose = vi.fn();
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close the side panel' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('SidePanel: Workflow', () => {
  beforeEach(() => { localStorage.clear(); });
  it('a conversation with a Workflow run gets a Workflow row (name, phase, agents) that opens its phases', async () => {
    const get = vi.fn().mockResolvedValue({ events: [] });
    const run = { id: 'wf_1', name: 'audit', status: 'running', startedAt: 1, agents: 3, agentsDone: 1, tokens: 10, toolCalls: 1,
      phases: [{ title: 'Find', total: 1, done: 1, running: 0 }, { title: 'Verify', total: 2, done: 0, running: 2 }] };
    render(<SidePanel session={{ ...session, workflows: [run] } as unknown as LiveSession} agent={agent} events={[]} details={null} changes={null} get={get as never} />);
    expect(screen.getByRole('button', { name: /Workflow/ }).textContent).toContain('audit · phase 2/2 · 1/3 agents');
    fireEvent.click(screen.getByRole('button', { name: /Workflow/ }));
    expect(await screen.findByRole('region', { name: 'Workflow audit' })).toBeTruthy();
  });
  it('no run → no Workflow row (not even as an empty chip)', () => {
    render(<SidePanel session={session} agent={agent} events={[]} details={null} changes={null} get={vi.fn().mockResolvedValue({ events: [] }) as never} />);
    expect(screen.queryByText('Workflow')).toBeNull();
  });
});
