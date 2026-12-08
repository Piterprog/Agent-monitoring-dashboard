import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mcpServers, mcpAdd, mcpRemove } from '../../helper/claudeconfig.mjs';

describe('MCP servers from the dashboard (claude mcp add / remove; never env or header values)', () => {
  let home: string, cd: string, proj: string, real: string, cj: string;
  let calls: { args: string[]; cwd: string }[];
  const run = async (args: string[], cwd: string) => { calls.push({ args, cwd }); return { code: 0, out: 'Added', err: '' }; };
  const deps = () => ({ claudeDir: cd, claudeJson: cj, run, folderError: (c: string) => { try { const r = path.relative(fs.realpathSync(home), fs.realpathSync(c)); return r && !r.startsWith('..') && !r.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'session folder no longer exists'; } } });
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-mcp-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj'); cj = path.join(home, '.claude.json');
    fs.mkdirSync(cd); fs.mkdirSync(proj); real = fs.realpathSync(proj); calls = [];
    fs.writeFileSync(cj, JSON.stringify({
      oauthAccount: { emailAddress: 'me@example.com' },
      mcpServers: { jenkins: { type: 'http', url: 'https://ci.example/mcp', headers: { Authorization: 'Bearer SECRET1' } } },
      projects: { [real]: { mcpServers: { drawio: { type: 'stdio', command: 'npx', args: ['-y', 'drawio-mcp'], env: { API_KEY: 'SECRET2' } } }, disabledMcpjsonServers: ['shared'], enabledMcpjsonServers: [] } },
    }));
    fs.writeFileSync(path.join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { command: 'node', args: ['srv.js'], env: { T: 'SECRET3' } }, team: { type: 'sse', url: 'https://team.example/sse' } } }));
  });

  it('lists user, local and project servers with key names only; project servers say if you turned them off', () => {
    const r = mcpServers({ cwd: proj }, deps());
    expect(r.code).toBe(200);
    expect(JSON.stringify(r)).not.toMatch(/SECRET|me@example/);
    expect(r.servers).toEqual([
      { name: 'jenkins', scope: 'user', type: 'http', url: 'https://ci.example/mcp', envKeys: [], headerKeys: ['Authorization'] },
      { name: 'drawio', scope: 'local', type: 'stdio', command: 'npx', args: ['-y', 'drawio-mcp'], envKeys: ['API_KEY'], headerKeys: [] },
      { name: 'shared', scope: 'project', type: 'stdio', command: 'node', args: ['srv.js'], envKeys: ['T'], headerKeys: [], approval: 'off' },
      { name: 'team', scope: 'project', type: 'sse', url: 'https://team.example/sse', envKeys: [], headerKeys: [], approval: 'ask' },
    ]);
    expect(mcpServers({}, deps()).servers.map((s: { name: string }) => s.name)).toEqual(['jenkins']);
  });
  it('add: claude mcp add with scope, transport, env and headers in the right places, in the project folder', async () => {
    expect((await mcpAdd({ cwd: proj, scope: 'local', name: 'gh', transport: 'stdio', command: 'npx', args: ['-y', '@x/gh'], env: [{ key: 'GH_TOKEN', value: 't0k' }] }, deps())).code).toBe(200);
    expect(calls[0]).toEqual({ cwd: real, args: ['mcp', 'add', '-s', 'local', '-t', 'stdio', 'gh', '-e', 'GH_TOKEN=t0k', '--', 'npx', '-y', '@x/gh'] });
    expect((await mcpAdd({ scope: 'user', name: 'sentry', transport: 'http', url: 'https://mcp.sentry.dev/mcp', headers: [{ name: 'X-Api-Key', value: 'abc' }] }, deps())).code).toBe(200);
    expect(calls[1]!.args).toEqual(['mcp', 'add', '-s', 'user', '-t', 'http', 'sentry', 'https://mcp.sentry.dev/mcp', '-H', 'X-Api-Key: abc']);
  });
  it('add refuses odd input before running anything; Claude Code\'s own refusal is passed on', async () => {
    const ok = { scope: 'user', name: 'a', transport: 'http', url: 'https://x.example/mcp' };
    for (const bad of [{ name: '-rf' }, { name: 'a b' }, { scope: 'managed' }, { transport: 'ws' }, { url: 'file:///etc/passwd' }, { scope: 'local' }, { headers: [{ name: 'X\nY', value: 'v' }] },
      { transport: 'stdio', url: undefined, command: '' }, { transport: 'stdio', url: undefined, command: 'node', args: ['a\0b'] }, { transport: 'stdio', url: undefined, command: 'node', env: [{ key: '1BAD', value: 'x' }] }])
      expect((await mcpAdd({ ...ok, ...bad }, deps())).code, JSON.stringify(bad)).toBe(400);
    expect(calls).toEqual([]);
    const fail = async () => ({ code: 1, out: '', err: 'MCP server a already exists in user config' });
    expect(await mcpAdd(ok, { ...deps(), run: fail })).toMatchObject({ code: 409, error: expect.stringMatching(/already exists/) });
  });
  it('remove: claude mcp remove -s <scope> <name>', async () => {
    expect((await mcpRemove({ cwd: proj, scope: 'project', name: 'team' }, deps())).code).toBe(200);
    expect(calls[0]).toEqual({ cwd: real, args: ['mcp', 'remove', '-s', 'project', 'team'] });
    expect((await mcpRemove({ scope: 'user', name: '--all' }, deps())).code).toBe(400);
  });
});
