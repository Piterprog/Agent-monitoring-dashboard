import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defsList, defRead, defWrite, defDelete } from '../../helper/claudeconfig.mjs';

describe('agents, skills, commands and output styles from the dashboard', () => {
  let home: string, cd: string, proj: string, real: string, bak: string;
  let deps: { claudeDir: string; backupDir: string; folderError: (c: string) => string | null };
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-defs-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj'); bak = path.join(home, 'bak');
    fs.mkdirSync(path.join(cd, 'agents'), { recursive: true }); fs.mkdirSync(path.join(cd, 'skills', 'deploy'), { recursive: true });
    fs.mkdirSync(path.join(proj, '.claude', 'commands'), { recursive: true });
    real = fs.realpathSync(proj);
    deps = { claudeDir: cd, backupDir: bak, folderError: c => { try { const r = path.relative(fs.realpathSync(home), fs.realpathSync(c)); return r && !r.startsWith('..') && !r.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'gone'; } } };
    fs.writeFileSync(path.join(cd, 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews diffs for bugs\ntools: Read, Grep\n---\nYou review code.\n');
    fs.writeFileSync(path.join(cd, 'skills', 'deploy', 'SKILL.md'), '---\nname: deploy\ndescription: "Ship it: build, tag, push"\n---\nSteps\n');
    fs.writeFileSync(path.join(proj, '.claude', 'commands', 'fix-issue.md'), '---\ndescription: Fix a GitHub issue\nargument-hint: [number]\n---\nFix issue $ARGUMENTS\n');
    fs.writeFileSync(path.join(proj, '.claude', 'commands', 'notes.txt'), 'x');
  });

  it('lists each kind for you and for one project, with the description from its front matter', () => {
    const r = defsList({ cwd: proj }, deps);
    expect(r.code).toBe(200);
    expect(r.items).toEqual([
      { type: 'agent', scope: 'user', name: 'reviewer', path: path.join(cd, 'agents', 'reviewer.md'), description: 'Reviews diffs for bugs' },
      { type: 'skill', scope: 'user', name: 'deploy', path: path.join(cd, 'skills', 'deploy', 'SKILL.md'), description: 'Ship it: build, tag, push' },
      { type: 'command', scope: 'project', name: 'fix-issue', path: path.join(real, '.claude', 'commands', 'fix-issue.md'), description: 'Fix a GitHub issue' },
    ]);
    expect(r.dirs.agent).toEqual({ user: path.join(cd, 'agents'), project: path.join(real, '.claude', 'agents') });
    expect(r.dirs.skill.user).toBe(path.join(cd, 'skills'));
    expect(r.dirs.style.user).toBe(path.join(cd, 'output-styles'));
    expect(defsList({}, deps).items).toHaveLength(2);
    expect(defsList({ cwd: home }, deps).code).toBe(400);
  });

  it('creates, edits and deletes only files of those places, with a hash check and a backup', () => {
    const p = path.join(real, '.claude', 'agents', 'tester.md');
    expect(defRead({ path: p, cwd: proj }, deps)).toMatchObject({ code: 200, exists: false, text: '', hash: 'none', type: 'agent', scope: 'project' });
    const w = defWrite({ path: p, cwd: proj, hash: 'none', text: '---\nname: tester\ndescription: Writes tests\n---\nBody\n' }, deps);
    expect(w).toMatchObject({ code: 200, exists: true });
    expect(fs.readFileSync(p, 'utf8')).toContain('Writes tests');
    expect(defWrite({ path: p, cwd: proj, hash: 'none', text: 'x' }, deps).code).toBe(409);
    const w2 = defWrite({ path: p, cwd: proj, hash: w.hash, text: 'new' }, deps);
    expect(w2.code).toBe(200);
    expect(fs.readdirSync(bak)).toHaveLength(1);
    const s = path.join(cd, 'skills', 'lint', 'SKILL.md');
    expect(defWrite({ path: s, hash: 'none', text: '---\nname: lint\n---\n' }, deps).code).toBe(200);
    expect(defDelete({ path: p, cwd: proj, hash: 'nope' }, deps).code).toBe(409);
    expect(defDelete({ path: p, cwd: proj, hash: w2.hash }, deps).code).toBe(200);
    expect(fs.existsSync(p)).toBe(false);
    expect(fs.readdirSync(bak)).toHaveLength(2);
    expect(defDelete({ path: s, hash: defRead({ path: s }, deps).hash }, deps).code).toBe(200);
    expect(fs.existsSync(path.join(cd, 'skills', 'lint'))).toBe(false);
  });

  it('refuses anything else: other folders, odd names, links, a skill file that is not SKILL.md', () => {
    fs.symlinkSync('/etc/hosts', path.join(cd, 'agents', 'evil.md'));
    fs.mkdirSync(path.join(home, 'elsewhere')); fs.symlinkSync(path.join(home, 'elsewhere'), path.join(cd, 'skills', 'linked'));
    for (const p of [path.join(cd, 'settings.json'), path.join(cd, 'agents', 'evil.md'), path.join(cd, 'agents', '../CLAUDE.md'), path.join(cd, 'agents', '.hidden.md'),
      path.join(cd, 'agents', 'a b.md'), path.join(cd, 'skills', 'deploy', 'other.md'), path.join(cd, 'skills', 'linked', 'SKILL.md'), path.join(cd, 'skills', 'Bad_Name', 'SKILL.md'),
      path.join(real, '.claude', 'agents', 'x.md')])
      expect(defWrite({ path: p, hash: 'none', text: 'x' }, deps).code, p).toBe(400);
    expect(defsList({}, deps).items.map((i: { name: string }) => i.name)).toEqual(['reviewer', 'deploy']);
    expect(fs.readFileSync('/etc/hosts', 'utf8')).not.toBe('x');
  });
});
