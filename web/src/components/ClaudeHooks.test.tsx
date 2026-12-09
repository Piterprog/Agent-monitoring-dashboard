import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { ClaudeHooks, type HooksApi, type HooksFile } from './ClaudeHooks';

const file = (o: Partial<HooksFile> = {}): HooksFile => ({ file: '/h/.claude/settings.json', exists: true, plain: true, hash: 'h1', hooks: {}, statusLine: null, disableAllHooks: false, ...o });
const mk = (f: HooksFile) => {
  const api: HooksApi = {
    readHooks: vi.fn(async () => f),
    writeHooks: vi.fn(async () => file({ hash: 'h2' })),
    writeSettings: vi.fn(async () => ({ hash: 'h2' })),
  };
  return api;
};
const view = (api: HooksApi) => render(<ClaudeHooks api={api} target={{ scope: 'user' }} where="~/.claude/settings.json" />);

describe('Claude Code → Hooks', () => {
  it('a form closed by Cancel or Esc (nothing changed) gives the cursor back to the button that opened it', async () => {
    view(mk(file()));
    const add = await screen.findByRole('button', { name: '+ Add hook' });
    add.focus(); fireEvent.click(add);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add hook' })));
    screen.getByRole('button', { name: '+ Add hook' }).focus(); fireEvent.click(screen.getByRole('button', { name: '+ Add hook' }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Review…' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '+ Add hook' }));
  });
  it('says plainly that hooks run commands, and lists each hook with its event, matcher and command', async () => {
    view(mk(file({ hooks: { PostToolUse: [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'npx prettier --write .', timeout: 30 }] }], Stop: [{ hooks: [{ type: 'http' }] }] } })));
    expect(await screen.findByText(/Hooks run commands on this computer/)).toBeInTheDocument();
    expect(screen.getByText('npx prettier --write .')).toBeInTheDocument();
    expect(screen.getByText('Edit|Write')).toBeInTheDocument();
    expect(screen.getByText('30s')).toBeInTheDocument();
    expect(screen.getByText(/This http hook is changed with \/hooks/)).toBeInTheDocument();
  });
  it('a new hook is shown in full and written only after you confirm it', async () => {
    const api = mk(file());
    view(api);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add hook' }));
    fireEvent.change(screen.getByLabelText('Event'), { target: { value: 'PreToolUse' } });
    fireEvent.change(screen.getByLabelText('Matcher'), { target: { value: 'Bash' } });
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: './check.sh' } });
    fireEvent.change(screen.getByLabelText('Time limit (seconds)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review…' }));
    expect(api.writeHooks).not.toHaveBeenCalled();
    const box = screen.getByRole('group', { name: 'Confirm hook' });
    expect(within(box).getByText('./check.sh')).toBeInTheDocument();
    expect(within(box).getByText('Bash')).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: 'Add hook' }));
    await vi.waitFor(() => expect(api.writeHooks).toHaveBeenCalledWith({ scope: 'user', hash: 'h1', change: { op: 'add', event: 'PreToolUse', matcher: 'Bash', command: './check.sh', timeout: 20 } }));
  });
  it('an event without a matcher asks for none; a bad time limit cannot be reviewed', async () => {
    view(mk(file()));
    fireEvent.click(await screen.findByRole('button', { name: '+ Add hook' }));
    fireEvent.change(screen.getByLabelText('Event'), { target: { value: 'Stop' } });
    expect(screen.queryByLabelText('Matcher')).toBeNull();
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'say done' } });
    fireEvent.change(screen.getByLabelText('Time limit (seconds)'), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Review…' })).toBeDisabled();
  });
  it('Agent Monitor\'s own hook is shown but cannot be edited or removed; a masked one can be removed, not edited', async () => {
    view(mk(file({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'sh /x/agents-view-hook.sh', ours: true }] }], Stop: [{ hooks: [{ type: 'command', command: 'curl -H [REDACTED] x', masked: true }] }] } })));
    expect(await screen.findByText('Agent Monitor')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Remove…' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByText('secret hidden')).toBeInTheDocument();
  });
  it('remove asks first', async () => {
    const api = mk(file({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }));
    view(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove…' }));
    expect(api.writeHooks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await vi.waitFor(() => expect(api.writeHooks).toHaveBeenCalledWith(expect.objectContaining({ change: { op: 'remove', event: 'Stop', group: 0, hook: 0 } })));
  });
  it('edit keeps the hook where it is (group and index) and prefills it', async () => {
    const api = mk(file({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'fmt', timeout: 5 }] }] } }));
    view(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Command')).toHaveValue('fmt');
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'fmt --all' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save hook' }));
    await vi.waitFor(() => expect(api.writeHooks).toHaveBeenCalledWith(expect.objectContaining({ change: { op: 'edit', event: 'PostToolUse', group: 0, hook: 0, matcher: 'Edit', command: 'fmt --all', timeout: 5 } })));
  });
  it('editing a hook of an event this screen does not describe keeps its matcher (and it can be changed)', async () => {
    const api = mk(file({ hooks: { FileChanged: [{ matcher: '*.ts', hooks: [{ type: 'command', command: 'tsc' }] }], Stop: [{ matcher: 'x', hooks: [{ type: 'command', command: 'say done' }] }] } }));
    view(api);
    const edits = await screen.findAllByRole('button', { name: 'Edit' });
    fireEvent.click(edits.find(b => b.closest('.chooks-h')?.textContent?.includes('tsc'))!);
    expect(screen.getByLabelText('Command')).toHaveValue('tsc');
    expect(screen.getByLabelText('Matcher')).toHaveValue('*.ts');
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'tsc -b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save hook' }));
    await vi.waitFor(() => expect(api.writeHooks).toHaveBeenCalledWith(expect.objectContaining({ change: { op: 'edit', event: 'FileChanged', group: 0, hook: 0, matcher: '*.ts', command: 'tsc -b' } })));
  });
  it('turning all hooks off writes disableAllHooks; the statusline wrapped by Agent Monitor says so', async () => {
    const api = mk(file({ statusLine: { ours: true, command: 'my-line.sh' } }));
    view(api);
    expect(await screen.findByText(/Agent Monitor’s statusline reads your plan limits/)).toBeInTheDocument();
    expect(screen.getByText('my-line.sh')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Turn all hooks off/));
    await vi.waitFor(() => expect(api.writeSettings).toHaveBeenCalledWith({ scope: 'user', hash: 'h1', set: { disableAllHooks: true } }));
  });
  it('a statusline is saved only after you confirm it', async () => {
    const api = mk(file());
    view(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Set your own' }));
    fireEvent.change(screen.getByLabelText('Statusline command'), { target: { value: '~/.claude/line.sh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review…' }));
    expect(api.writeHooks).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save statusline' }));
    await vi.waitFor(() => expect(api.writeHooks).toHaveBeenCalledWith(expect.objectContaining({ change: { op: 'statusline', command: '~/.claude/line.sh' } })));
  });
});
