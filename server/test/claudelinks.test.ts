import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSettings, writeSettings, readMemory, writeMemory, memoryFiles, defWrite, defsList, mcpServers } from '../../helper/claudeconfig.mjs';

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

describe('as Claude Code itself reads them (docs, 2026-12)', () => {
  let home: string, cd: string, repo: string, sub: string;
  let deps: { claudeDir: string; folderError: (c: string) => string | null; encodeCwd: (c: string) => string };
  const enc = (c: string) => c.replace(/[^a-zA-Z0-9]/g, '-');
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-doc-')); cd = path.join(home, '.claude'); repo = path.join(home, 'repo'); sub = path.join(repo, 'packages', 'web');
    fs.mkdirSync(cd); fs.mkdirSync(sub, { recursive: true }); fs.mkdirSync(path.join(repo, '.git'));
    deps = { claudeDir: cd, encodeCwd: enc, folderError: c => { try { const r = path.relative(fs.realpathSync(home), fs.realpathSync(c)); return r && !r.startsWith('..') && !r.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'gone'; } } };
  });
  it('effortLevel in settings is low … xhigh (max is only for --effort / /effort); auto mode only in your own settings', () => {
    expect(writeSettings({ scope: 'user', hash: 'none', set: { effortLevel: 'max' } }, deps).code).toBe(400);
    expect(writeSettings({ scope: 'user', hash: 'none', set: { effortLevel: 'xhigh', 'permissions.defaultMode': 'auto' } }, deps).code).toBe(200);
    expect(writeSettings({ scope: 'local', cwd: repo, hash: 'none', set: { 'permissions.defaultMode': 'auto' } }, deps)).toMatchObject({ code: 400, error: expect.stringMatching(/only in your own settings/) });
  });
  it('extra folders may be relative (../docs), as Claude Code writes them', () => {
    expect(writeSettings({ scope: 'user', hash: 'none', set: { 'permissions.additionalDirectories': ['../docs', '~/shared', '/opt/data'] } }, deps).code).toBe(200);
  });
  it('a folder inside a git repo: project and local settings and auto memory are the repo\'s (its top folder)', () => {
    const realRepo = fs.realpathSync(repo);
    expect(readSettings({ scope: 'local', cwd: sub }, deps).file).toBe(path.join(realRepo, '.claude', 'settings.local.json'));
    expect(readSettings({ scope: 'project', cwd: sub }, deps).file).toBe(path.join(realRepo, '.claude', 'settings.json'));
    const auto = path.join(cd, 'projects', enc(realRepo), 'memory');
    fs.mkdirSync(auto, { recursive: true }); fs.writeFileSync(path.join(auto, 'MEMORY.md'), '- x\n');
    expect(memoryFiles({ cwd: sub }, deps).files.filter((f: { kind: string }) => f.kind === 'auto').map((f: { path: string }) => f.path)).toEqual([path.join(auto, 'MEMORY.md')]);
  });
  it('a git worktree shares the main repo\'s auto memory', () => {
    const wt = path.join(home, 'wt');
    fs.mkdirSync(path.join(repo, '.git', 'worktrees', 'wt'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
    fs.mkdirSync(wt); fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'wt')}\n`);
    const auto = path.join(cd, 'projects', enc(fs.realpathSync(repo)), 'memory');
    fs.mkdirSync(auto, { recursive: true }); fs.writeFileSync(path.join(auto, 'MEMORY.md'), '- x\n');
    expect(memoryFiles({ cwd: wt }, deps).files.some((f: { path: string }) => f.path === path.join(auto, 'MEMORY.md'))).toBe(true);
  });
  it('rules are found in subfolders of .claude/rules too, and can be edited there', () => {
    const realRepo = fs.realpathSync(repo);
    fs.mkdirSync(path.join(repo, '.claude', 'rules', 'frontend'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude', 'rules', 'frontend', 'react.md'), 'Use hooks\n');
    const f = memoryFiles({ cwd: repo }, deps).files.find((x: { path: string }) => x.path.endsWith('react.md'));
    expect(f).toMatchObject({ kind: 'project-rule', name: 'frontend/react.md' });
    expect(writeMemory({ path: path.join(realRepo, '.claude', 'rules', 'frontend', 'react.md'), cwd: repo, hash: readMemory({ path: path.join(realRepo, '.claude', 'rules', 'frontend', 'react.md'), cwd: repo }, deps).hash, text: 'Use hooks, always\n' }, deps).code).toBe(200);
  });
});
