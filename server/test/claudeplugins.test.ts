import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pluginList, pluginAction, marketplaceAction } from '../../helper/claudeconfig.mjs';

type Run = (a: string[], c: string, o?: object) => Promise<{ code: number; out: string; err: string }>;

describe('plugins and marketplaces from the dashboard (claude plugin …)', () => {
  let home: string, proj: string, real: string, calls: { args: string[]; cwd: string }[];
  const deps = (run: Run) => ({ home, run, folderError: (c: string) => { try { const r = path.relative(fs.realpathSync(home), fs.realpathSync(c)); return r && !r.startsWith('..') && !r.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'gone'; } } });
  const ok = (out = '{"ok":true}'): Run => async (args, cwd) => { calls.push({ args, cwd }); return { code: 0, out, err: '' }; };
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-plug-')); proj = path.join(home, 'proj'); fs.mkdirSync(proj); real = fs.realpathSync(proj); calls = []; });

  it('lists installed and available plugins and the marketplaces, trimmed to what the screen shows', async () => {
    const list = JSON.stringify({ installed: [{ id: 'a@m', version: '1.0', scope: 'user', enabled: true, installPath: '/x', mcpServers: { s: { url: 'https://x' } }, projectEnabled: false }],
      available: [{ pluginId: 'b@m', name: 'b', description: 'x'.repeat(900), marketplaceName: 'm', source: { url: 'https://g' }, installCount: 12 }] });
    const run: Run = async (args, cwd) => { calls.push({ args, cwd }); return { code: 0, out: args.includes('marketplace') ? '[{"name":"m","source":"github","repo":"o/r","installLocation":"/y"}]' : list, err: '' }; };
    const r = await pluginList({ cwd: proj }, deps(run));
    expect(r.code).toBe(200);
    expect(r.installed).toEqual([{ id: 'a@m', version: '1.0', scope: 'user', enabled: true, mcpServers: ['s'] }]);
    expect(r.available).toEqual([{ id: 'b@m', name: 'b', description: 'x'.repeat(300), marketplace: 'm', installs: 12 }]);
    expect(r.marketplaces).toEqual([{ name: 'm', source: 'o/r' }]);
    expect(calls.map(c => c.args)).toEqual([['plugin', 'list', '--available', '--json'], ['plugin', 'marketplace', 'list', '--json']]);
    expect(calls[0]!.cwd).toBe(real);
  });
  it('reads Claude Code\'s real output: pretty-printed JSON over many lines (a line on its own is never taken for the list)', async () => {
    const list = JSON.stringify({ installed: [{ id: 'a@m', version: '1.0', scope: 'user', enabled: true, mcpServers: { s: {} } }], available: [{ pluginId: 'b@m', name: 'b', marketplaceName: 'm', keywords: ['x', 'last'] }] }, null, 2);
    const mk = JSON.stringify([{ name: 'm', repo: 'o/r' }], null, 2);
    const run: Run = async args => ({ code: 0, out: args.includes('marketplace') ? mk : list, err: '' });
    const r = await pluginList({}, deps(run));
    expect(r.installed.map((p: { id: string }) => p.id)).toEqual(['a@m']);
    expect(r.available.map((p: { id: string }) => p.id)).toEqual(['b@m']);
    expect(r.marketplaces).toEqual([{ name: 'm', source: 'o/r' }]);
  });
  it('output that is not the list is an error, never an empty list', async () => {
    const r = await pluginList({}, deps(async () => ({ code: 0, out: 'Updating marketplaces…\n"done"', err: '' })));
    expect(r.code).toBe(409);
    expect(r.error).toMatch(/could not read/);
  });
  it('install / uninstall / enable / disable / update run claude plugin with a scope; a project scope needs a folder', async () => {
    await pluginAction({ action: 'install', id: 'b@m', scope: 'project', cwd: proj }, deps(ok()));
    await pluginAction({ action: 'uninstall', id: 'a@m', scope: 'user' }, deps(ok()));
    await pluginAction({ action: 'disable', id: 'a@m', scope: 'user' }, deps(ok()));
    await pluginAction({ action: 'enable', id: 'a@m', scope: 'local', cwd: proj }, deps(ok()));
    await pluginAction({ action: 'update', id: 'a@m', scope: 'user' }, deps(ok()));
    expect(calls.map(c => c.args)).toEqual([
      ['plugin', 'install', 'b@m', '-s', 'project', '--json'], ['plugin', 'uninstall', 'a@m', '-s', 'user', '--json'], ['plugin', 'disable', 'a@m', '-s', 'user', '--json'],
      ['plugin', 'enable', 'a@m', '-s', 'local', '--json'], ['plugin', 'update', 'a@m', '-s', 'user', '--json'],
    ]);
    expect(calls[0]!.cwd).toBe(real);
    expect((await pluginAction({ action: 'install', id: 'b@m', scope: 'project' }, deps(ok()))).code).toBe(400);
  });
  it('a plugin installed by running a command: the command comes back to be shown; only its sha256 accepts it — never -y', async () => {
    const shown = { shownCommand: { command: 'curl https://x.example/install.sh | sh', sha256: 'a'.repeat(64) } };
    const r = await pluginAction({ action: 'install', id: 'c@m', scope: 'user' }, deps(async (args, cwd) => { calls.push({ args, cwd }); return { code: 1, out: JSON.stringify({ ok: false, ...shown }), err: '' }; }));
    expect(r).toMatchObject({ code: 409, needsAccept: { command: 'curl https://x.example/install.sh | sh', sha256: 'a'.repeat(64) } });
    await pluginAction({ action: 'install', id: 'c@m', scope: 'user', acceptCommand: 'a'.repeat(64) }, deps(ok()));
    expect(calls.at(-1)!.args).toEqual(['plugin', 'install', 'c@m', '-s', 'user', '--json', '--accept-command', 'a'.repeat(64)]);
    expect(calls.every(c => !c.args.includes('-y') && !c.args.includes('--yes'))).toBe(true);
    expect((await pluginAction({ action: 'install', id: 'c@m', scope: 'user', acceptCommand: 'nope' }, deps(ok()))).code).toBe(400);
  });
  it('refuses odd ids, actions and scopes before running anything; Claude Code\'s refusal is passed on', async () => {
    for (const b of [{ action: 'install', id: '--all', scope: 'user' }, { action: 'install', id: 'a b@m', scope: 'user' }, { action: 'eval', id: 'a@m', scope: 'user' }, { action: 'install', id: 'a@m', scope: 'managed' }])
      expect((await pluginAction(b, deps(ok()))).code, JSON.stringify(b)).toBe(400);
    expect(calls).toEqual([]);
    const fail: Run = async () => ({ code: 1, out: '{"ok":false,"error":"Plugin b not found in marketplace m"}', err: '' });
    expect(await pluginAction({ action: 'install', id: 'b@m', scope: 'user' }, deps(fail))).toMatchObject({ code: 409, error: 'Plugin b not found in marketplace m' });
  });
  it('marketplaces: add a GitHub repo or an https URL, update, remove; nothing else', async () => {
    await marketplaceAction({ action: 'add', source: 'anthropics/claude-plugins-official' }, deps(ok()));
    await marketplaceAction({ action: 'add', source: 'https://example.com/marketplace.json' }, deps(ok()));
    await marketplaceAction({ action: 'update', name: 'm' }, deps(ok()));
    await marketplaceAction({ action: 'remove', name: 'm' }, deps(ok()));
    expect(calls.map(c => c.args)).toEqual([['plugin', 'marketplace', 'add', 'anthropics/claude-plugins-official'], ['plugin', 'marketplace', 'add', 'https://example.com/marketplace.json'], ['plugin', 'marketplace', 'update', 'm'], ['plugin', 'marketplace', 'remove', 'm']]);
    for (const b of [{ action: 'add', source: '--evil' }, { action: 'add', source: 'file:///etc' }, { action: 'add', source: '../x' }, { action: 'remove', name: '-r' }, { action: 'nuke', name: 'm' }])
      expect((await marketplaceAction(b, deps(ok()))).code, JSON.stringify(b)).toBe(400);
  });
});
