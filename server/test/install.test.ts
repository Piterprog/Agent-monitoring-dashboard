import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const HELPER = path.resolve(__dirname, '../../helper');
let home: string, claude: string, settings: string;
const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync('sh', [path.join(HELPER, 'install.sh'), ...args], { env: { PATH: process.env.PATH!, HOME: home, CLAUDE_CONFIG_DIR: claude, ...env }, encoding: 'utf8', input: '' });
const read = () => JSON.parse(fs.readFileSync(settings, 'utf8'));
const ours = (d: any) => JSON.stringify(d.hooks ?? {}).match(/agents-view-hook/g)?.length ?? 0;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-inst-'));
  claude = path.join(home, '.claude'); fs.mkdirSync(claude);
  settings = path.join(claude, 'settings.json');
});

describe('helper installer (statusline limits + live permission mode hook)', () => {
  it('fresh install: statusline + hooks, helpers copied, one confirmation', () => {
    const r = run(['--yes']);
    expect(r.status).toBe(0);
    const d = read();
    expect(d.statusLine.command).toContain('agents-view-statusline.sh');
    expect(ours(d)).toBe(8); // mode: PreToolUse, UserPromptSubmit, SessionStart · live signals: PermissionRequest, StopFailure, PreCompact, PostCompact, SessionEnd
    expect(fs.existsSync(path.join(home, '.agents-view', 'bin', 'agents-view-hook.sh'))).toBe(true);
  });

  it('keeps everything that was there: other hooks, statusline options; makes a backup', () => {
    const before = { model: 'opus', statusLine: { type: 'command', command: 'my-line.sh', padding: 2 }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'guard.sh' }] }], Stop: [{ hooks: [{ type: 'command', command: 'ding.sh' }] }] } };
    fs.writeFileSync(settings, JSON.stringify(before, null, 2));
    expect(run(['--yes']).status).toBe(0);
    const d = read();
    expect(d.model).toBe('opus');
    expect(d.statusLine.padding).toBe(2);
    expect(d.statusLine.command).toContain('my-line.sh'); // the old statusline still runs
    expect(JSON.stringify(d.hooks)).toContain('guard.sh');
    expect(JSON.stringify(d.hooks)).toContain('ding.sh');
    expect(fs.readdirSync(claude).some(f => f.startsWith('settings.json.agents-view-backup'))).toBe(true);
    // idempotent
    expect(run(['--yes']).status).toBe(0);
    expect(ours(read())).toBe(8);
    // uninstall gives back exactly what was there
    expect(run(['--uninstall', '--yes']).status).toBe(0);
    expect(read()).toEqual(before);
  });

  it('a settings.json that is a symlink (dotfiles) stays a symlink with its mode; the real file is updated', () => {
    const dot = path.join(home, 'dotfiles'); fs.mkdirSync(dot);
    const real = path.join(dot, 'claude-settings.json');
    fs.writeFileSync(real, JSON.stringify({ model: 'opus' }), { mode: 0o644 });
    fs.symlinkSync(real, settings);
    expect(run(['--yes']).status).toBe(0);
    expect(fs.lstatSync(settings).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(real, 'utf8')).hooks).toBeDefined();
    expect(fs.statSync(real).mode & 0o777).toBe(0o644);
  });

  it('without a terminal and without --yes nothing is written', () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(fs.existsSync(settings)).toBe(false);
    expect(r.stdout).toMatch(/--yes/);
    // not being able to ask is not a "no": start.sh may still offer it later
    expect(fs.existsSync(path.join(home, '.agents-view', '.helpers-declined'))).toBe(false);
  });
});

describe('permission-mode hook', () => {
  const hook = () => path.join(HELPER, 'agents-view-hook.sh');
  it('records the mode of the session silently and never blocks', () => {
    const r = spawnSync('sh', [hook()], { env: { PATH: process.env.PATH!, HOME: home }, input: JSON.stringify({ session_id: '3b303fe4-9066-4cd8-854c-b4d9e7819160', permission_mode: 'acceptEdits', hook_event_name: 'PreToolUse', tool_name: 'Bash' }), encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    const f = path.join(home, '.agents-view', 'modes', '3b303fe4-9066-4cd8-854c-b4d9e7819160.json');
    expect(JSON.parse(fs.readFileSync(f, 'utf8'))).toMatchObject({ mode: 'acceptEdits' });
  });
  it('garbage or a strange session id writes nothing and still exits 0', () => {
    for (const input of ['{not json', JSON.stringify({ session_id: '../../etc/x', permission_mode: 'auto' })]) {
      const r = spawnSync('sh', [hook()], { env: { PATH: process.env.PATH!, HOME: home }, input, encoding: 'utf8' });
      expect(r.status).toBe(0);
    }
    expect(fs.existsSync(path.join(home, '.agents-view', 'modes')) ? fs.readdirSync(path.join(home, '.agents-view', 'modes')) : []).toEqual([]);
  });
});
void execFileSync;
