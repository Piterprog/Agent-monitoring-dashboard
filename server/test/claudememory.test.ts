import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { memoryFiles, readMemory, writeMemory } from '../../helper/claudeconfig.mjs';

const enc = (c: string) => c.replace(/[^a-zA-Z0-9]/g, '-');

describe('Claude Code memory from the dashboard (CLAUDE.md, rules, auto memory)', () => {
  let home: string, cd: string, proj: string, real: string, deps: { claudeDir: string; folderError: (c: string) => string | null; encodeCwd: (c: string) => string };
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-mem-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj');
    fs.mkdirSync(path.join(cd, 'rules'), { recursive: true }); fs.mkdirSync(path.join(proj, '.claude', 'rules'), { recursive: true });
    real = fs.realpathSync(proj);
    deps = { claudeDir: cd, encodeCwd: enc, folderError: c => { try { const r = path.relative(fs.realpathSync(home), fs.realpathSync(c)); return r && !r.startsWith('..') && !r.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'session folder no longer exists'; } } };
    fs.writeFileSync(path.join(cd, 'CLAUDE.md'), '# Me\n');
    fs.writeFileSync(path.join(cd, 'rules', 'style.md'), 'Use tabs\n');
    fs.writeFileSync(path.join(proj, 'CLAUDE.md'), '# Proj\n');
    fs.writeFileSync(path.join(proj, '.claude', 'rules', 'api.md'), '---\npaths: src/api/**\n---\n');
    fs.mkdirSync(path.join(cd, 'projects', enc(real), 'memory'), { recursive: true });
    fs.writeFileSync(path.join(cd, 'projects', enc(real), 'memory', 'MEMORY.md'), '- [A](a.md)\n');
  });

  it('lists every memory file of the user and of one project, with the ones that do not exist yet', () => {
    const r = memoryFiles({ cwd: proj }, deps);
    expect(r.code).toBe(200);
    const by = Object.fromEntries(r.files.map((f: { path: string; kind: string; exists: boolean }) => [f.path, [f.kind, f.exists]]));
    expect(by[path.join(cd, 'CLAUDE.md')]).toEqual(['user', true]);
    expect(by[path.join(cd, 'rules', 'style.md')]).toEqual(['user-rule', true]);
    expect(by[path.join(real, 'CLAUDE.md')]).toEqual(['project', true]);
    expect(by[path.join(real, 'CLAUDE.local.md')]).toEqual(['local', false]);
    expect(by[path.join(real, '.claude', 'rules', 'api.md')]).toEqual(['project-rule', true]);
    expect(by[path.join(cd, 'projects', enc(real), 'memory', 'MEMORY.md')]).toEqual(['auto', true]);
    expect(r.ruleDirs).toEqual({ user: path.join(cd, 'rules'), project: path.join(real, '.claude', 'rules') });
    // user only
    expect(memoryFiles({}, deps).files.every((f: { kind: string }) => f.kind.startsWith('user'))).toBe(true);
    expect(memoryFiles({ cwd: path.join(home, '.ssh') }, deps).code).toBe(400);
  });
  it('your own CLAUDE.md is listed (to create) when it does not exist yet; a project\'s .claude/CLAUDE.md only when it is there', () => {
    fs.rmSync(path.join(cd, 'CLAUDE.md'));
    const r = memoryFiles({ cwd: proj }, deps);
    const by = Object.fromEntries(r.files.map((f: { path: string; kind: string; exists: boolean }) => [f.path, [f.kind, f.exists]]));
    expect(by[path.join(cd, 'CLAUDE.md')]).toEqual(['user', false]);
    expect(by[path.join(real, '.claude', 'CLAUDE.md')]).toBeUndefined();
  });
  it('reads and writes a file with a hash; a stale hash is refused; a backup is kept; new files are created', () => {
    const f = path.join(real, 'CLAUDE.md');
    const r = readMemory({ path: f, cwd: proj }, deps);
    expect(r).toMatchObject({ code: 200, text: '# Proj\n', exists: true });
    const w = writeMemory({ path: f, cwd: proj, hash: r.hash, text: '# Proj\nRun npm test\n' }, deps);
    expect(w.code).toBe(200);
    expect(fs.readFileSync(f, 'utf8')).toBe('# Proj\nRun npm test\n');
    expect(fs.readFileSync(`${f}.agents-view.bak`, 'utf8')).toBe('# Proj\n');
    expect(writeMemory({ path: f, cwd: proj, hash: r.hash, text: 'x' }, deps)).toMatchObject({ code: 409 });
    const local = path.join(real, 'CLAUDE.local.md');
    expect(readMemory({ path: local, cwd: proj }, deps)).toMatchObject({ code: 200, exists: false, text: '', hash: 'none' });
    expect(writeMemory({ path: local, cwd: proj, hash: 'none', text: 'mine\n' }, deps).code).toBe(200);
    const rule = path.join(real, '.claude', 'rules', 'testing.md');
    expect(writeMemory({ path: rule, cwd: proj, hash: 'none', text: 'Always test\n' }, deps).code).toBe(200);
    expect(fs.readFileSync(rule, 'utf8')).toBe('Always test\n');
  });
  it('with a backups folder (the helper has one) the old text goes there, never into the project; the last 5 per file', () => {
    const bdir = path.join(home, 'backups');
    const f = path.join(real, 'CLAUDE.md');
    let h = readMemory({ path: f, cwd: proj }, deps).hash;
    for (let i = 0; i < 7; i++) h = writeMemory({ path: f, cwd: proj, hash: h, text: `v${i}\n` }, { ...deps, backupDir: bdir }).hash;
    expect(fs.existsSync(`${f}.agents-view.bak`)).toBe(false);
    const baks = fs.readdirSync(bdir);
    expect(baks).toHaveLength(5);
    expect(baks.map(n => fs.readFileSync(path.join(bdir, n), 'utf8')).sort()).toEqual(['v1\n', 'v2\n', 'v3\n', 'v4\n', 'v5\n']);
  });
  it('only memory files: nothing else, no climbing out, no odd names, no huge text', () => {
    for (const p of [path.join(cd, 'settings.json'), path.join(real, 'package.json'), path.join(cd, 'rules', '..', 'x.md'), path.join(cd, 'rules', 'a', 'b', 'c', 'd', 'x.md'), path.join(cd, 'rules', '.hid', 'x.md'), path.join(cd, 'rules', '.hidden.md'), path.join(real, 'docs', 'CLAUDE.md'), 'relative.md', path.join(cd, 'projects', 'other', 'memory', 'MEMORY.md')]) {
      expect(readMemory({ path: p, cwd: proj }, deps).code, p).toBe(400);
      expect(writeMemory({ path: p, cwd: proj, hash: 'none', text: 'x' }, deps).code, p).toBe(400);
    }
    // a project file needs its folder
    expect(readMemory({ path: path.join(real, 'CLAUDE.md') }, deps).code).toBe(400);
    expect(writeMemory({ path: path.join(cd, 'CLAUDE.md'), hash: 'x', text: 'a'.repeat(600_000) }, deps).code).toBe(400);
    expect(writeMemory({ path: path.join(cd, 'CLAUDE.md'), hash: 'x', text: 5 }, deps).code).toBe(400);
    // a link that leads elsewhere is not followed
    fs.symlinkSync(path.join(home, 'secret.txt'), path.join(cd, 'rules', 'evil.md'));
    fs.writeFileSync(path.join(home, 'secret.txt'), 'nope');
    expect(readMemory({ path: path.join(cd, 'rules', 'evil.md') }, deps).code).toBe(400);
  });
});

describe('a file that cannot be read', () => {
  it('saving it answers an error instead of throwing (the chat helper must not crash)', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-mem-ro-')); const cd = path.join(home, '.claude');
    fs.mkdirSync(cd, { recursive: true });
    const f = path.join(cd, 'CLAUDE.md'); fs.writeFileSync(f, '# Me\n'); fs.chmodSync(f, 0o000);
    const deps = { claudeDir: cd, encodeCwd: enc, folderError: () => null };
    try {
      if (process.getuid?.() === 0) return; // root reads anything
      let r: { code: number } | undefined;
      expect(() => { r = writeMemory({ path: f, text: 'x', hash: 'none' }, deps); }).not.toThrow();
      expect(r!.code).toBeGreaterThanOrEqual(400);
    } finally { fs.chmodSync(f, 0o644); }
  });
});
