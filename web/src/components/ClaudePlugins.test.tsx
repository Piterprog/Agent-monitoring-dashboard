import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ClaudePlugins, type PluginsApi, type PluginData } from './ClaudePlugins';

const data: PluginData = {
  installed: [{ id: 'superpowers@official', version: '5.1.0', scope: 'user', enabled: true, mcpServers: [] },
    { id: 'drawio@official', version: '1.0', scope: 'local', enabled: false, mcpServers: ['drawio'] }],
  available: [{ id: 'superpowers@official', name: 'superpowers', description: 'skills', marketplace: 'official' },
    { id: 'context7@official', name: 'context7', description: 'Up-to-date library docs', marketplace: 'official', installs: 900 },
    { id: 'linter@acme', name: 'linter', description: 'Lints code', marketplace: 'acme', installs: 5 }],
  marketplaces: [{ name: 'official', source: 'anthropics/claude-plugins-official' }, { name: 'acme', source: 'acme/plugins' }],
};
const mk = (o: Partial<PluginsApi> = {}): PluginsApi => ({ pluginList: vi.fn().mockResolvedValue(data), pluginAction: vi.fn().mockResolvedValue({ ok: true }), marketplaceAction: vi.fn().mockResolvedValue(undefined), ...o });

describe('Claude Code → Plugins', () => {
  it('lists installed plugins with their state, and only plugins not installed yet to find, most installed first', async () => {
    render(<ClaudePlugins api={mk()} cwd="/home/me/app" />);
    const inst = await screen.findByRole('region', { name: 'Installed plugins' });
    expect(within(inst).getByText('1 on · 2 installed')).toBeInTheDocument();
    expect(within(inst).getByRole('checkbox', { name: 'drawio on' })).not.toBeChecked();
    expect(within(inst).getByText('drawio', { selector: '.chip' })).toBeInTheDocument();
    const find = screen.getByRole('region', { name: 'Find plugins' });
    expect(within(find).queryByText('superpowers')).toBeNull();
    expect(within(find).getAllByRole('button', { name: /^Install / }).map(b => b.getAttribute('aria-label'))).toEqual(['Install context7', 'Install linter']);
    fireEvent.change(within(find).getByLabelText('Search plugins'), { target: { value: 'library' } });
    expect(within(find).getAllByRole('button', { name: /^Install / })).toHaveLength(1);
    fireEvent.change(within(find).getByLabelText('Search plugins'), { target: { value: '' } });
    fireEvent.change(within(find).getByLabelText('Marketplace'), { target: { value: 'acme' } });
    expect(within(find).getByRole('button', { name: 'Install linter' })).toBeInTheDocument();
    expect(within(find).queryByRole('button', { name: 'Install context7' })).toBeNull();
  });
  it('turn off, update and uninstall (after asking) run for that plugin\'s scope and folder', async () => {
    const api = mk();
    render(<ClaudePlugins api={api} cwd="/home/me/app" />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'superpowers on' }));
    await screen.findByText(/superpowers: turned off/);
    expect(api.pluginAction).toHaveBeenLastCalledWith({ action: 'disable', id: 'superpowers@official', scope: 'user' });
    fireEvent.click(await screen.findByRole('button', { name: 'Uninstall drawio' }));
    expect(api.pluginAction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Uninstall' }));
    await screen.findByText(/drawio: uninstalled/);
    expect(api.pluginAction).toHaveBeenLastCalledWith({ action: 'uninstall', id: 'drawio@official', scope: 'local', cwd: '/home/me/app' });
  });
  it('a plugin that installs by running a command shows it first and runs only with its sha256', async () => {
    const pluginAction = vi.fn().mockResolvedValueOnce({ needsAccept: { command: 'npm i -g ctx7', sha256: 'f'.repeat(64) } }).mockResolvedValue({ ok: true });
    const api = mk({ pluginAction });
    render(<ClaudePlugins api={api} cwd="/home/me/app" />);
    fireEvent.change(await screen.findByLabelText('Install for'), { target: { value: 'project' } });
    fireEvent.click(screen.getByRole('button', { name: 'Install context7' }));
    const dlg = await screen.findByRole('alertdialog', { name: 'Read the install command' });
    expect(within(dlg).getByText('npm i -g ctx7')).toBeInTheDocument();
    expect(pluginAction).toHaveBeenLastCalledWith({ action: 'install', id: 'context7@official', scope: 'project', cwd: '/home/me/app' });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Run it and install' }));
    await screen.findByText(/context7: installed/);
    expect(pluginAction).toHaveBeenLastCalledWith({ action: 'install', id: 'context7@official', scope: 'project', cwd: '/home/me/app', acceptCommand: 'f'.repeat(64) });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
  it('marketplaces: add takes owner/repo or an https URL only; remove asks first; errors are shown', async () => {
    const api = mk({ marketplaceAction: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Marketplace not found')) });
    render(<ClaudePlugins api={api} />);
    const m = await screen.findByRole('region', { name: 'Marketplaces' });
    const add = within(m).getByRole('button', { name: 'Add marketplace' });
    fireEvent.change(within(m).getByLabelText('New marketplace'), { target: { value: 'file:///etc' } });
    expect(add).toBeDisabled();
    fireEvent.change(within(m).getByLabelText('New marketplace'), { target: { value: 'me/my-plugins' } });
    fireEvent.click(add);
    await screen.findByText(/me\/my-plugins: added/);
    expect(api.marketplaceAction).toHaveBeenLastCalledWith({ action: 'add', source: 'me/my-plugins' });
    fireEvent.click(within(m).getByRole('button', { name: 'Remove marketplace acme' }));
    fireEvent.click(within(m).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Marketplace not found');
    expect(api.marketplaceAction).toHaveBeenLastCalledWith({ action: 'remove', name: 'acme' });
  });
});
