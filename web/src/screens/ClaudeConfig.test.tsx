import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { ClaudeConfig, forgetConfigDrafts, type CCFile, type ConfigApi } from './ClaudeConfig';

const file = (o: Partial<CCFile> = {}): CCFile => ({ file: '/home/me/.claude/settings.json', exists: true, plain: true, hash: 'h1', values: { model: 'sonnet', permissions: { allow: ['Read'], defaultMode: 'acceptEdits' } }, otherKeys: ['env', 'hooks'], ...o });
const mk = (o: Partial<ConfigApi> = {}): ConfigApi => ({
  readSettings: vi.fn().mockResolvedValue(file()),
  writeSettings: vi.fn(async b => file({ hash: 'h2', values: { ...file().values, model: (b.set.model as string) ?? 'sonnet' } })),
  folders: vi.fn().mockResolvedValue([{ cwd: '/home/me/app', name: 'app' }, { cwd: '/home/me/api', name: 'api' }]),
  memoryList: vi.fn().mockResolvedValue({ files: [], ruleDirs: { user: '/home/me/.claude/rules' } }),
  memoryRead: vi.fn(), memoryWrite: vi.fn(), mcpList: vi.fn().mockResolvedValue([]), mcpAdd: vi.fn(), mcpRemove: vi.fn(), pluginList: vi.fn().mockResolvedValue({ installed: [], available: [], marketplaces: [] }), pluginAction: vi.fn(), marketplaceAction: vi.fn(), defsList: vi.fn().mockResolvedValue({ items: [], dirs: {} }), defRead: vi.fn(), defWrite: vi.fn(), defDelete: vi.fn(),
  readHooks: vi.fn().mockResolvedValue({ file: '/home/me/app/.claude/settings.local.json', exists: false, plain: true, hash: 'none', hooks: {}, statusLine: null, disableAllHooks: false }), writeHooks: vi.fn(),
  ...o,
});

beforeEach(() => { sessionStorage.clear(); forgetConfigDrafts(); });

describe('Claude Code → the chat helper', () => {
  it('without the chat helper: one notice with what to do, and no section asks for anything', async () => {
    const api = mk();
    const { rerender } = render(<ClaudeConfig api={api} helper={{ ok: false, notice: <div>Chat helper is not running. Start it</div> }} />);
    expect(screen.getByText(/Chat helper is not running/)).toBeInTheDocument();
    expect(screen.getByText(/written on this computer by the chat helper/)).toBeInTheDocument();
    expect(api.readSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Plugins' }));
    expect(api.pluginList).not.toHaveBeenCalled();
    // it comes back: the open section reads at once
    rerender(<ClaudeConfig api={api} helper={{ ok: true }} />);
    await vi.waitFor(() => expect(api.pluginList).toHaveBeenCalled());
    expect(screen.queryByText(/Chat helper is not running/)).toBeNull();
  });
});

describe('Claude Code → Settings', () => {
  it('the project picker fits: home as ~, the name only when the folder is called otherwise', async () => {
    const api = mk({ folders: vi.fn().mockResolvedValue([{ cwd: '/home/me/app', name: 'app' }, { cwd: '/Users/me/code/x', name: 'Renamed' }]) });
    render(<ClaudeConfig api={api} helper={{ ok: true }} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Memory' }));
    const pick = await screen.findByLabelText('Project folder');
    expect([...pick.querySelectorAll('option')].map(o => o.textContent)).toEqual(['~/app', 'Renamed — ~/code/x']);
    expect(pick).toHaveAttribute('title', '/home/me/app');
  });
  it('shows the user settings, lists the other keys by name only, and applies only what changed', async () => {
    const api = mk();
    render(<ClaudeConfig api={api} />);
    expect(await screen.findByDisplayValue('sonnet')).toBeInTheDocument();
    expect(screen.getByText(/also in this file, left as they are/).parentElement!.textContent).toMatch(/env, hooks/);
    expect(screen.queryByRole('region', { name: 'Changes to apply' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'opus' } });
    fireEvent.change(screen.getByLabelText('New allow rule'), { target: { value: 'Bash(npm test *)' } });
    fireEvent.click(within(screen.getByLabelText('New allow rule').parentElement!).getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Read' }));
    const bar = screen.getByRole('region', { name: 'Changes to apply' });
    expect(bar.textContent).toMatch(/2 changes/);
    expect(bar.textContent).toMatch(/to your user settings \(~\/\.claude\/settings\.json\)/); // which file Apply writes
    expect([...(screen.getByLabelText('Default mode') as HTMLSelectElement).options].map(o => o.text).filter(t => /default/i.test(t))).toHaveLength(1);
    expect(bar.textContent).toMatch(/Model: sonnet → opus/);
    expect(bar.textContent).toMatch(/Allow rules: \+ Bash\(npm test \*\) · − Read/);
    fireEvent.click(within(bar).getByRole('button', { name: 'Apply' }));
    await screen.findByText(/Saved/);
    expect(api.writeSettings).toHaveBeenCalledWith({ scope: 'user', hash: 'h1', set: { model: 'opus', 'permissions.allow': ['Bash(npm test *)'] } });
  });
  it('clearing a value removes the key; Discard puts the file back', async () => {
    const api = mk();
    render(<ClaudeConfig api={api} />);
    await screen.findByDisplayValue('sonnet');
    fireEvent.change(screen.getByLabelText('Default mode'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Read' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await screen.findByText(/Saved/);
    expect(api.writeSettings).toHaveBeenCalledWith(expect.objectContaining({ set: { 'permissions.defaultMode': null, 'permissions.allow': null } }));
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'haiku' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText('Model')).toHaveValue('sonnet');
  });
  it('a rule that is not a rule cannot be added; a broad allow rule is flagged', async () => {
    render(<ClaudeConfig api={mk()} />);
    await screen.findByDisplayValue('sonnet');
    const input = screen.getByLabelText('New allow rule');
    fireEvent.change(input, { target: { value: 'run anything' } });
    expect(within(input.parentElement!).getByRole('button', { name: 'Add' })).toBeDisabled();
    expect(screen.getByText(/A rule is a tool name/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Bash' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText(/lets Claude use that tool anywhere without asking/)).toBeInTheDocument();
  });
  it('a file changed elsewhere: the reason and a Reload; a mode set outside the dashboard is shown, never offered', async () => {
    const api = mk({
      readSettings: vi.fn().mockResolvedValue(file({ values: { permissions: { defaultMode: 'bypassPermissions' } } })),
      writeSettings: vi.fn().mockRejectedValue(new Error('the file changed since you opened it — reload and try again')),
    });
    render(<ClaudeConfig api={api} />);
    await screen.findByText(/starts sessions in bypassPermissions/);
    const opt = screen.getByRole('option', { name: /bypassPermissions \(set outside the dashboard\)/ }) as HTMLOptionElement;
    expect(opt.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'opus' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await vi.waitFor(() => expect(api.readSettings).toHaveBeenCalledTimes(2));
  });
  it('project and local scopes pick a project folder; a file that is not plain JSON is read-only', async () => {
    const api = mk({ readSettings: vi.fn(async s => (s.scope === 'user' ? file() : file({ file: '/home/me/app/.claude/settings.local.json', plain: false, values: {} }))) });
    render(<ClaudeConfig api={api} />);
    await screen.findByDisplayValue('sonnet');
    fireEvent.click(screen.getByRole('radio', { name: 'Local' }));
    await screen.findByText(/not plain JSON/);
    expect(api.readSettings).toHaveBeenLastCalledWith({ scope: 'local', cwd: '/home/me/app' });
    expect(screen.getByLabelText('Model')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Project folder'), { target: { value: '/home/me/api' } });
    await vi.waitFor(() => expect(api.readSettings).toHaveBeenLastCalledWith({ scope: 'local', cwd: '/home/me/api' }));
  });
});

describe('Claude Code → Settings, as Claude Code reads them', () => {
  it('effort stops at Extra high (max is for one session only); Auto is offered only in User; your own output styles are offered', async () => {
    const api = mk({ defsList: vi.fn().mockResolvedValue({ items: [{ type: 'style', scope: 'user', name: 'Terse', path: '/x', description: '' }], dirs: {} }) });
    const { container } = render(<ClaudeConfig api={api} />);
    await screen.findByDisplayValue('sonnet');
    expect([...(screen.getByLabelText('Effort') as HTMLSelectElement).options].map(o => o.text)).toEqual(['Claude Code’s default', 'Low', 'Medium', 'High', 'Extra high']);
    await vi.waitFor(() => expect([...container.querySelectorAll('#ccfg-styles option')].map(o => (o as HTMLOptionElement).value)).toEqual(['Default', 'Explanatory', 'Learning', 'Terse']));
    expect((screen.getByRole('option', { name: 'Auto' }) as HTMLOptionElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: 'Local' }));
    await screen.findByDisplayValue('sonnet');
    expect((screen.getByRole('option', { name: 'Auto — only in User settings' }) as HTMLOptionElement).disabled).toBe(true);
  });
});

describe('Claude Code → Remote Control for every session', () => {
  it('User only: a switch for remoteControlAtStartup with what it means; not offered in a project', async () => {
    const api = mk();
    render(<ClaudeConfig api={api} />);
    await screen.findByDisplayValue('sonnet');
    fireEvent.change(screen.getByLabelText('Remote Control'), { target: { value: 'on' } });
    expect(screen.getByText(/claude\.ai\/code/)).toBeInTheDocument();
    const bar = screen.getByRole('region', { name: 'Changes to apply' });
    expect(bar.textContent).toMatch(/Remote Control/);
    fireEvent.click(within(bar).getByRole('button', { name: 'Apply' }));
    await screen.findByText(/Saved/);
    expect(api.writeSettings).toHaveBeenCalledWith({ scope: 'user', hash: 'h1', set: { remoteControlAtStartup: true } });
    fireEvent.click(screen.getByRole('radio', { name: 'Local' }));
    await screen.findByDisplayValue('sonnet');
    expect(screen.queryByLabelText('Remote Control')).toBeNull();
  });
});

describe('Claude Code → unsaved work is kept while you look elsewhere', () => {
  it('a Settings change survives going to another section and back; the project you picked is remembered', async () => {
    const api = mk();
    const { unmount } = render(<ClaudeConfig api={api} />);
    await screen.findByDisplayValue('sonnet');
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'opus' } });
    fireEvent.click(screen.getByRole('tab', { name: 'MCP servers' }));
    fireEvent.change(await screen.findByLabelText('Project folder'), { target: { value: '/home/me/api' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(await screen.findByDisplayValue('opus')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Changes to apply' }).textContent).toMatch(/Model: sonnet → opus/);
    unmount();
    render(<ClaudeConfig api={api} />);
    fireEvent.click(screen.getByRole('tab', { name: 'MCP servers' }));
    expect(await screen.findByDisplayValue(/^~\/api$/)).toBeInTheDocument();
  });
});

describe('Claude Code → opened by a link to one section', () => {
  it('#/claude-code/hooks opens Hooks with the same User / Project / Local choice as Settings', async () => {
    window.location.hash = '#/claude-code/hooks';
    const api = mk();
    render(<ClaudeConfig api={api} />);
    expect(screen.getByRole('tab', { name: 'Hooks' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(/Hooks run commands on this computer/)).toBeInTheDocument();
    expect(api.readHooks).toHaveBeenCalledWith({ scope: 'user' });
    fireEvent.click(screen.getByRole('radio', { name: 'Local' }));
    await vi.waitFor(() => expect(api.readHooks).toHaveBeenLastCalledWith({ scope: 'local', cwd: '/home/me/app' }));
    window.location.hash = '';
  });
  it('#/claude-code/defs/skill opens Agents & skills on Skills', async () => {
    window.location.hash = '#/claude-code/defs/skill';
    render(<ClaudeConfig api={mk()} />);
    expect(screen.getByRole('tab', { name: 'Agents & skills' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('tab', { name: /^Skills/ })).toHaveAttribute('aria-selected', 'true');
    window.location.hash = '';
  });
  it('a link followed while the screen is open (Ctrl K → Output styles) switches it there too', async () => {
    window.location.hash = '#/claude-code';
    render(<ClaudeConfig api={mk()} />);
    act(() => { window.location.hash = '#/claude-code/defs/style'; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    expect(screen.getByRole('tab', { name: 'Agents & skills' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('tab', { name: /^Output styles/ })).toHaveAttribute('aria-selected', 'true');
    window.location.hash = '';
  });
});
