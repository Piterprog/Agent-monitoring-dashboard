import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ClaudeMemory, lineDelta, type MemoryApi, type MemFile } from './ClaudeMemory';

const U = '/home/me/.claude', P = '/home/me/app';
const files: MemFile[] = [
  { path: `${U}/CLAUDE.md`, kind: 'user', name: 'CLAUDE.md', exists: true, size: 5 },
  { path: `${U}/rules/style.md`, kind: 'user-rule', name: 'style.md', exists: true, size: 9 },
  { path: `${P}/CLAUDE.md`, kind: 'project', name: 'CLAUDE.md', exists: true, size: 7 },
  { path: `${P}/CLAUDE.local.md`, kind: 'local', name: 'CLAUDE.local.md', exists: false, size: 0 },
  { path: `${U}/projects/-home-me-app/memory/MEMORY.md`, kind: 'auto', name: 'MEMORY.md', exists: true, size: 9 },
];
const TEXT: Record<string, string> = { [`${U}/CLAUDE.md`]: '# Me\n', [`${P}/CLAUDE.md`]: '# App\nnpm test\n' };
const mk = (o: Partial<MemoryApi> = {}): MemoryApi => ({
  memoryList: vi.fn().mockResolvedValue({ files, ruleDirs: { user: `${U}/rules`, project: `${P}/.claude/rules` } }),
  memoryRead: vi.fn(async p => (TEXT[p] !== undefined ? { path: p, kind: 'project' as const, exists: true, text: TEXT[p]!, hash: `h:${p}` } : { path: p, kind: 'local' as const, exists: false, text: '', hash: 'none' })),
  memoryWrite: vi.fn(async b => ({ path: b.path, kind: 'project' as const, exists: true, text: b.text, hash: 'h2' })),
  ...o,
});

describe('Claude Code → Memory', () => {
  it('lists your files, the project\'s and auto memory; opens the project CLAUDE.md first; saves what you typed', async () => {
    const api = mk();
    render(<ClaudeMemory api={api} cwd={P} />);
    const box = await screen.findByLabelText('Text of CLAUDE.md');
    expect(box).toHaveValue('# App\nnpm test\n');
    const nav = screen.getByRole('navigation', { name: 'Memory files' });
    expect(within(nav).getByText('rules/style.md')).toBeInTheDocument();
    expect(within(nav).getByText('MEMORY.md')).toBeInTheDocument();
    expect(within(nav).getByText('create')).toBeInTheDocument(); // CLAUDE.local.md is not there yet
    fireEvent.change(box, { target: { value: '# App\nnpm test\nUse pnpm\n' } });
    expect(screen.getByText(/Unsaved/).textContent).toMatch(/\+1 −0 lines/);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/Saved/);
    expect(api.memoryWrite).toHaveBeenCalledWith({ path: `${P}/CLAUDE.md`, cwd: P, hash: `h:${P}/CLAUDE.md`, text: '# App\nnpm test\nUse pnpm\n' });
  });
  it('a draft stays when you open another file and come back; Ctrl S saves; Discard drops it', async () => {
    const api = mk();
    render(<ClaudeMemory api={api} cwd={P} />);
    fireEvent.change(await screen.findByLabelText('Text of CLAUDE.md'), { target: { value: 'changed' } });
    fireEvent.click(screen.getByTitle(`${U}/CLAUDE.md`));
    await vi.waitFor(() => expect(screen.getByLabelText('Text of CLAUDE.md')).toHaveValue('# Me\n'));
    fireEvent.click(screen.getByTitle(`${P}/CLAUDE.md`));
    await vi.waitFor(() => expect(screen.getByLabelText('Text of CLAUDE.md')).toHaveValue('changed'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText('Text of CLAUDE.md')).toHaveValue('# App\nnpm test\n');
    fireEvent.change(screen.getByLabelText('Text of CLAUDE.md'), { target: { value: 'v2' } });
    fireEvent.keyDown(screen.getByLabelText('Text of CLAUDE.md'), { key: 's', ctrlKey: true });
    await vi.waitFor(() => expect(api.memoryWrite).toHaveBeenCalledWith(expect.objectContaining({ text: 'v2' })));
  });
  it('a new rule file: named, created on Save in the project\'s rules folder', async () => {
    const api = mk();
    render(<ClaudeMemory api={api} cwd={P} />);
    await screen.findByLabelText('Text of CLAUDE.md');
    fireEvent.click(screen.getAllByRole('button', { name: '+ New rule' })[1]!);
    fireEvent.change(screen.getByLabelText('New rule name'), { target: { value: 'testing' } });
    fireEvent.keyDown(screen.getByLabelText('New rule name'), { key: 'Enter' });
    const box = await screen.findByLabelText('Text of testing.md');
    fireEvent.change(box, { target: { value: 'Always run the tests\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await vi.waitFor(() => expect(api.memoryWrite).toHaveBeenCalledWith({ path: `${P}/.claude/rules/testing.md`, cwd: P, hash: 'none', text: 'Always run the tests\n' }));
  });
  it('a new rule can be dropped: Cancel, Esc, or leaving it empty', async () => {
    const api = mk();
    render(<ClaudeMemory api={api} cwd={P} />);
    await screen.findByLabelText('Text of CLAUDE.md');
    const open = () => fireEvent.click(screen.getAllByRole('button', { name: '+ New rule' })[1]!);
    open();
    fireEvent.change(screen.getByLabelText('New rule name'), { target: { value: 'half' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel new rule' }));
    expect(screen.queryByLabelText('New rule name')).toBeNull();
    expect(screen.getAllByRole('button', { name: '+ New rule' })[1]).toHaveFocus();
    open();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    fireEvent.keyDown(screen.getByLabelText('New rule name'), { key: 'Escape' });
    document.removeEventListener('keydown', outer);
    expect(screen.queryByLabelText('New rule name')).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    open();
    fireEvent.blur(screen.getByLabelText('New rule name'));
    expect(screen.queryByLabelText('New rule name')).toBeNull();
    open();
    fireEvent.change(screen.getByLabelText('New rule name'), { target: { value: 'kept' } });
    fireEvent.blur(screen.getByLabelText('New rule name'));
    expect(screen.getByLabelText('New rule name')).toHaveValue('kept');
    expect(api.memoryWrite).not.toHaveBeenCalled();
  });
  it('without a project only your own files; a stale file offers Reload', async () => {
    const api = mk({
      memoryList: vi.fn().mockResolvedValue({ files: files.slice(0, 2), ruleDirs: { user: `${U}/rules` } }),
      memoryWrite: vi.fn().mockRejectedValue(new Error('the file changed since you opened it — reload and try again')),
    });
    render(<ClaudeMemory api={api} />);
    expect(await screen.findAllByText('Pick a project above.')).toHaveLength(2);
    expect(screen.getByTitle(`${U}/CLAUDE.md`).textContent).toBe('CLAUDE.md');
    fireEvent.change(await screen.findByLabelText('Text of CLAUDE.md'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await vi.waitFor(() => expect(api.memoryList).toHaveBeenCalledTimes(2));
  });
  it('lineDelta counts added and removed lines', () => {
    expect(lineDelta('a\nb\nc', 'a\nc\nd\ne')).toEqual({ add: 2, rem: 1 });
    expect(lineDelta('', 'x')).toEqual({ add: 1, rem: 0 });
  });
});
