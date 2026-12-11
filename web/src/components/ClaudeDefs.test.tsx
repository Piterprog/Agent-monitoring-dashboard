import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ClaudeDefs, type DefsApi, type DefItem, type DefDoc } from './ClaudeDefs';

const U = '/home/me/.claude', P = '/home/me/app/.claude';
const items: DefItem[] = [
  { type: 'agent', scope: 'user', name: 'reviewer', path: `${U}/agents/reviewer.md`, description: 'Reviews diffs' },
  { type: 'command', scope: 'project', name: 'fix-issue', path: `${P}/commands/fix-issue.md`, description: 'Fix an issue' },
];
const dirs = { agent: { user: `${U}/agents`, project: `${P}/agents` }, skill: { user: `${U}/skills`, project: `${P}/skills` }, command: { user: `${U}/commands`, project: `${P}/commands` }, style: { user: `${U}/output-styles`, project: `${P}/output-styles` } };
const files: Record<string, string> = {
  [`${U}/agents/reviewer.md`]: '---\nname: reviewer\ndescription: Reviews diffs\ntools: Read\n---\nYou review.\n',
  [`${P}/commands/fix-issue.md`]: '---\ndescription: Fix an issue\n---\nFix $ARGUMENTS\n',
};
const read = (p: string): DefDoc => ({ path: p, type: p.includes('/commands/') ? 'command' : p.includes('/skills/') ? 'skill' : 'agent', scope: p.startsWith(U) ? 'user' : 'project', exists: p in files, text: files[p] ?? '', hash: p in files ? 'h1' : 'none' });
const mk = (o: Partial<DefsApi> = {}): DefsApi => {
  const saved: DefItem[] = [];
  const texts = new Map<string, string>();
  return {
    defsList: vi.fn().mockImplementation(async () => ({ items: [...items, ...saved], dirs })),
    defRead: vi.fn().mockImplementation(async (p: string) => (texts.has(p) ? { ...read(p), exists: true, text: texts.get(p)!, hash: 'h2' } : read(p))),
    defWrite: vi.fn().mockImplementation(async (b: { path: string; text: string }) => {
      const d = read(b.path);
      texts.set(b.path, b.text);
      if (!(b.path in files) && !saved.some(i => i.path === b.path)) saved.push({ type: d.type, scope: d.scope, name: b.path.split('/').at(-1)!.replace(/\.md$/, ''), path: b.path, description: '' });
      return { ...d, exists: true, text: b.text, hash: 'h2' };
    }),
    defDelete: vi.fn().mockResolvedValue(undefined), ...o,
  };
};

describe('Claude Code → Agents & skills', () => {
  beforeEach(() => sessionStorage.clear());
  it('lists agents by where they live; the form edits the front matter and the body; Save writes the whole file', async () => {
    const api = mk();
    render(<ClaudeDefs api={api} cwd="/home/me/app" />);
    expect(await screen.findByRole('tab', { name: /Agents\s*1/ })).toHaveAttribute('aria-selected', 'true');
    const tools = await screen.findByDisplayValue('Read');
    fireEvent.change(tools, { target: { value: 'Read, Grep' } });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'haiku' } });
    fireEvent.change(screen.getByLabelText('Body'), { target: { value: 'You review carefully.\n' } });
    expect(screen.getByText(/Unsaved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Saved — Claude uses it on its own/);
    expect(api.defWrite).toHaveBeenCalledWith({ path: `${U}/agents/reviewer.md`, cwd: '/home/me/app', hash: 'h1', text: '---\nname: reviewer\ndescription: Reviews diffs\ntools: Read, Grep\nmodel: haiku\n---\nYou review carefully.\n' });
  });
  it('a new name can be dropped: Esc or × closes the field and the cursor goes back to "+ New …"', async () => {
    const api = mk();
    render(<ClaudeDefs api={api} />);
    const addBtn = await screen.findByRole('button', { name: '+ New agent' });
    fireEvent.click(addBtn);
    fireEvent.keyDown(screen.getByLabelText('New agent name'), { key: 'Escape' });
    expect(screen.queryByLabelText('New agent name')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ New agent' }));
    fireEvent.click(screen.getByRole('button', { name: '+ New agent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel new agent' }));
    expect(screen.queryByLabelText('New agent name')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ New agent' }));
  });
  it('+ New command in this project starts from a template and Create writes it there', async () => {
    const api = mk();
    render(<ClaudeDefs api={api} cwd="/home/me/app" />);
    fireEvent.click(await screen.findByRole('tab', { name: /Commands/ }));
    const proj = await screen.findByText('Project · shared');
    expect(within(proj.parentElement!).getByText('/fix-issue')).toBeInTheDocument();
    fireEvent.click(within(proj.parentElement!).getByRole('button', { name: '+ New command' }));
    fireEvent.change(screen.getByLabelText('New command name'), { target: { value: 'bad name' } });
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New command name'), { target: { value: 'release' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
    await screen.findByText(/Saved — Type \/release/);
    expect(api.defWrite).toHaveBeenCalledWith(expect.objectContaining({ path: `${P}/commands/release.md`, hash: 'none', text: expect.stringContaining('$ARGUMENTS') }));
    // the new one stays open after Create (it is not in the old list yet)
    expect(screen.getByRole('button', { name: /\/release/, current: true })).toBeInTheDocument();
  });
  it('a new skill goes in its own folder as SKILL.md', async () => {
    const api = mk();
    render(<ClaudeDefs api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: /Skills/ }));
    expect(screen.getByText('Pick a project above.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ New skill' }));
    fireEvent.change(screen.getByLabelText('New skill name'), { target: { value: 'deploy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create' }));
    await screen.findByText(/Saved/);
    fireEvent.change(screen.getByLabelText('Who starts it'), { target: { value: 'true' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(api.defWrite).toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining('disable-model-invocation: true') })));
    expect(api.defWrite).toHaveBeenCalledWith(expect.objectContaining({ path: `${U}/skills/deploy/SKILL.md`, text: expect.stringContaining('name: deploy') }));
  });
  it('after a save the file stays open while it is read again (no flash, the next edit can be saved)', async () => {
    const api = mk();
    let slow: ((v: unknown) => void) | undefined;
    const first = api.defRead as ReturnType<typeof vi.fn>;
    const real = first.getMockImplementation() as (p: string) => Promise<unknown>;
    render(<ClaudeDefs api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: /Skills/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ New skill' }));
    fireEvent.change(screen.getByLabelText('New skill name'), { target: { value: 'deploy' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByRole('button', { name: 'Create' });
    first.mockImplementation((p: string) => new Promise(r => { slow = () => r(real(p)); }));
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await screen.findByText(/Saved/);
    expect(screen.getByLabelText('Who starts it')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Who starts it'), { target: { value: 'true' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    slow?.(undefined);
  });
  it('a re-read that fails does not leave the old file open; another project folder never shows the last one\'s file', async () => {
    const api = mk();
    const first = api.defRead as ReturnType<typeof vi.fn>;
    const { rerender } = render(<ClaudeDefs api={api} cwd="/home/me/app" />);
    await screen.findByLabelText('Body');
    let hold: (() => void) | undefined;
    first.mockImplementation(() => new Promise((_, rej) => { hold = () => rej(new Error('helper down')); }));
    rerender(<ClaudeDefs api={api} cwd="/home/me/other" />);
    expect(screen.queryByLabelText('Body')).toBeNull(); // not the old folder's file while the new one loads
    hold?.();
    expect(await screen.findByText(/helper down/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Body')).toBeNull();
  });
  it('delete asks first; a front matter the form cannot keep is edited as text', async () => {
    const api = mk({ defRead: vi.fn().mockResolvedValue({ ...read(`${U}/agents/reviewer.md`), text: '---\nname: reviewer\ndescription: |\n  long\n---\nX\n' }) });
    render(<ClaudeDefs api={api} cwd="/home/me/app" />);
    expect(await screen.findByText(/has a block or a list/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Text' }));
    expect(screen.getByLabelText('Text of reviewer')).toHaveValue('---\nname: reviewer\ndescription: |\n  long\n---\nX\n');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(api.defDelete).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByText(/Delete reviewer\?/)).getByRole('button', { name: 'Delete' }));
    await screen.findByText(/Deleted reviewer/);
    expect(api.defDelete).toHaveBeenCalledWith({ path: `${U}/agents/reviewer.md`, cwd: '/home/me/app', hash: 'h1' });
  });
});

describe('Claude Code → Agents & skills keeps your unsaved text', () => {
  it('an edit is still there after the section was closed and opened again', async () => {
    sessionStorage.clear();
    const api = mk();
    const { unmount } = render(<ClaudeDefs api={api} cwd="/home/me/app" />);
    fireEvent.change(await screen.findByLabelText('Body'), { target: { value: 'Draft text\n' } });
    unmount();
    render(<ClaudeDefs api={api} cwd="/home/me/app" />);
    expect(await screen.findByDisplayValue('Draft text')).toBeInTheDocument();
    expect(screen.getByText(/Unsaved/)).toBeInTheDocument();
  });
});
