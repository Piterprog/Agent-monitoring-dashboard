import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSettings, writeSettings, readMemory, writeMemory, defWrite, defsList, mcpServers } from '../../helper/claudeconfig.mjs';

/** a write never lands outside Claude Code's own places: a linked folder on the way (a repo can ship `.claude -> anywhere`)
 *  is refused; a linked settings.json of yours (dotfiles) is followed, a project's is not; a device is never read */
describe('links and odd files in Claude Code\'s places', () => {
  let home: string, cd: string, proj: string, out: string;
  let deps: { claudeDir: string; folderError: (c: string) => string | null; encodeCwd: (c: string) => string; claudeJson: string; run: () => Promise<never> };
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-lnk-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj'); out = path.join(home, 'outside');
    fs.mkdirSync(cd); fs.mkdirSync(proj); fs.mkdirSync(out);
    deps = { claudeDir: cd, encodeCwd: c => c.replace(/[^a-zA-Z0-9]/g, '-'), claudeJson: path.join(home, '.claude.json'), run: async () => { throw new Error('no'); },
      folderError: c => { try { const r = path.relative(fs.realpathSync(home), fs.realpathSync(c)); return r && !r.startsWith('..') && !r.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'gone'; } } };
  });

  it('a project whose .claude is a link: nothing is read from or written through it', () => {
    fs.symlinkSync(out, path.join(proj, '.claude'));
    fs.mkdirSync(path.join(out, 'rules'));
    const real = fs.realpathSync(proj);
    expect(writeSettings({ scope: 'local', cwd: proj, hash: 'none', set: { model: 'opus' } }, deps).code).toBe(400);
    expect(readSettings({ scope: 'project', cwd: proj }, deps).code).toBe(400);
    expect(writeMemory({ path: path.join(real, '.claude', 'rules', 'x.md'), cwd: proj, hash: 'none', text: 'x' }, deps).code).toBe(400);
    expect(defWrite({ path: path.join(real, '.claude', 'agents', 'x.md'), cwd: proj, hash: 'none', text: 'x' }, deps).code).toBe(400);
    expect(fs.readdirSync(out)).toEqual(['rules']);
    expect(fs.readdirSync(path.join(out, 'rules'))).toEqual([]);
  });
  it('a linked folder inside ~/.claude (agents, rules) is refused too', () => {
    fs.symlinkSync(out, path.join(cd, 'agents'));
    fs.symlinkSync(out, path.join(cd, 'rules'));
    expect(defWrite({ path: path.join(cd, 'agents', 'x.md'), hash: 'none', text: 'x' }, deps).code).toBe(400);
    expect(writeMemory({ path: path.join(cd, 'rules', 'x.md'), hash: 'none', text: 'x' }, deps).code).toBe(400);
    expect(readMemory({ path: path.join(cd, 'rules', 'x.md') }, deps).code).toBe(400);
    expect(defsList({}, deps).items).toEqual([]);
    expect(fs.readdirSync(out)).toEqual([]);
  });
  it('your own settings.json kept as a link (dotfiles) is written where it points, the link stays; a project one is refused', () => {
    const target = path.join(out, 'settings.json');
    fs.writeFileSync(target, '{"model":"sonnet"}');
    fs.symlinkSync(target, path.join(cd, 'settings.json'));
    const r = readSettings({ scope: 'user' }, deps);
    expect(r.values).toEqual({ model: 'sonnet' });
    expect(writeSettings({ scope: 'user', hash: r.hash, set: { model: 'opus' } }, deps).code).toBe(200);
    expect(fs.lstatSync(path.join(cd, 'settings.json')).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({ model: 'opus' });
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.symlinkSync(target, path.join(proj, '.claude', 'settings.json'));
    expect(readSettings({ scope: 'project', cwd: proj }, deps).code).toBe(409);
  });
  it('a device or a huge file is never read (a repo could ship .mcp.json -> /dev/zero)', async () => {
    fs.symlinkSync('/dev/zero', path.join(proj, '.mcp.json'));
    fs.mkdirSync(path.join(proj, '.claude'));
    fs.symlinkSync('/dev/zero', path.join(proj, '.claude', 'settings.json'));
    const r = await mcpServers({ cwd: proj }, deps);
    expect(r.code).toBe(200);
    expect(readSettings({ scope: 'project', cwd: proj }, deps).code).toBe(409);
    fs.writeFileSync(path.join(cd, 'settings.json'), `{"x":"${'a'.repeat(3_000_000)}"}`);
    expect(readSettings({ scope: 'user' }, deps).code).toBe(409);
  });
});
