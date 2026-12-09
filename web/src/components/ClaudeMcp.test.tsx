import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { ClaudeMcp, type McpApi, type McpServer } from './ClaudeMcp';

const servers: McpServer[] = [
  { name: 'jenkins', scope: 'user', type: 'http', url: 'https://ci.example/mcp', envKeys: [], headerKeys: ['Authorization'] },
  { name: 'drawio', scope: 'local', type: 'stdio', command: 'npx', args: ['-y', 'drawio-mcp'], envKeys: ['API_KEY'], headerKeys: [] },
  { name: 'shared', scope: 'project', type: 'stdio', command: 'node', args: ['srv.js'], envKeys: [], headerKeys: [], approval: 'off' },
];
const mk = (o: Partial<McpApi> = {}): McpApi => ({ mcpList: vi.fn().mockResolvedValue(servers), mcpAdd: vi.fn().mockResolvedValue(undefined), mcpRemove: vi.fn().mockResolvedValue(undefined), ...o });

describe('Claude Code → MCP servers', () => {
  it('groups the servers by where they live, with env and header names only', async () => {
    render(<ClaudeMcp api={mk()} cwd="/home/me/app" />);
    const user = await screen.findByRole('region', { name: 'User · every project' });
    expect(within(user).getByText('jenkins')).toBeInTheDocument();
    expect(within(user).getByText('Authorization:')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Local · only you' })).getByText('npx -y drawio-mcp')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Project · shared' })).getByText('turned off')).toBeInTheDocument();
  });
  it('remove asks once, then runs for that scope and folder', async () => {
    const api = mk();
    render(<ClaudeMcp api={api} cwd="/home/me/app" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove drawio' }));
    expect(api.mcpRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByText(/Removed drawio/);
    expect(api.mcpRemove).toHaveBeenCalledWith({ scope: 'local', name: 'drawio', cwd: '/home/me/app' });
    // the list is read again in an effect after the note shows: wait for it (a slow CI runner checked too early)
    await waitFor(() => expect(api.mcpList).toHaveBeenCalledTimes(2));
  });
  it('add: a local command with an env variable; a remote one with a header; Claude Code\'s refusal is shown', async () => {
    const api = mk();
    render(<ClaudeMcp api={api} cwd="/home/me/app" />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Add server' }));
    const form = screen.getByRole('form', { name: 'Add an MCP server' });
    const add = within(form).getByRole('button', { name: 'Add server' });
    expect(add).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'github' } });
    fireEvent.change(within(form).getByLabelText('Command'), { target: { value: 'npx' } });
    fireEvent.change(within(form).getByLabelText(/Arguments/), { target: { value: '-y\n@x/github\n' } });
    fireEvent.click(within(form).getByRole('button', { name: '+ Variable' }));
    fireEvent.change(within(form).getByLabelText('Variable name'), { target: { value: 'GITHUB_TOKEN' } });
    fireEvent.change(within(form).getByLabelText('Variable value'), { target: { value: 'ghp_x' } });
    expect(within(form).getByLabelText('Variable value')).toHaveAttribute('type', 'password');
    fireEvent.click(add);
    await screen.findByText(/Added github/);
    expect(api.mcpAdd).toHaveBeenCalledWith({ scope: 'local', cwd: '/home/me/app', name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@x/github'], env: [{ key: 'GITHUB_TOKEN', value: 'ghp_x' }] });

    const fail = mk({ mcpAdd: vi.fn().mockRejectedValue(new Error('MCP server sentry already exists in user config')) });
    render(<ClaudeMcp api={fail} />);
    fireEvent.click((await screen.findAllByRole('button', { name: '+ Add server' })).at(-1)!);
    const f2 = screen.getAllByRole('form', { name: 'Add an MCP server' }).at(-1)!;
    fireEvent.change(within(f2).getByLabelText('Name'), { target: { value: 'sentry' } });
    fireEvent.change(within(f2).getByLabelText('Type'), { target: { value: 'http' } });
    fireEvent.change(within(f2).getByLabelText('URL'), { target: { value: 'https://mcp.sentry.dev/mcp' } });
    fireEvent.click(within(f2).getByRole('button', { name: 'Add server' }));
    expect(await within(f2).findByText(/already exists/)).toBeInTheDocument();
    expect(fail.mcpAdd).toHaveBeenCalledWith({ scope: 'user', name: 'sentry', transport: 'http', url: 'https://mcp.sentry.dev/mcp', headers: [] });
  });
});
