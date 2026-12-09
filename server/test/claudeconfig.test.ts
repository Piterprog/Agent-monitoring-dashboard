import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSettings, writeSettings, settingsFile } from '../../helper/claudeconfig.mjs';

/** the folder check of the bridge: inside home, not hidden */
const folderOk = (home: string) => (cwd: string) => {
  try { const rel = path.relative(fs.realpathSync(home), fs.realpathSync(cwd)); return rel && !rel.startsWith('..') && !rel.split(path.sep).some(x => x.startsWith('.')) ? null : 'not a project folder'; } catch { return 'session folder no longer exists'; }
};

describe('Claude Code settings from the dashboard (settings.json: user, project, local)', () => {
  let home: string, cd: string, proj: string, deps: { claudeDir: string; folderError: (c: string) => string | null };
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-cfg-')); cd = path.join(home, '.claude'); proj = path.join(home, 'proj');
    fs.mkdirSync(cd); fs.mkdirSync(proj);
    deps = { claudeDir: cd, folderError: folderOk(home) };
  });
  const user = () => path.join(cd, 'settings.json');

  it('reads only the keys it can edit — never env, apiKeyHelper or anything else (their names only)', () => {
    fs.writeFileSync(user(), JSON.stringify({ model: 'opus', env: { TOKEN: 'secret' }, apiKeyHelper: '/bin/key', permissions: { allow: ['Bash(git diff *)'], deny: ['Read(./.env)'], defaultMode: 'acceptEdits' }, cleanupPeriodDays: 30 }));
    const r = readSettings({ scope: 'user' }, deps);
    expect(r.code).toBe(200);
    expect(r.exists).toBe(true);
    expect(r.values).toEqual({ model: 'opus', cleanupPeriodDays: 30, permissions: { allow: ['Bash(git diff *)'], deny: ['Read(./.env)'], defaultMode: 'acceptEdits' } });
    expect(r.otherKeys).toEqual(['apiKeyHelper', 'env']);
    expect(JSON.stringify(r)).not.toContain('secret');
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it('a missing file reads as empty; a file that is not plain JSON says so', () => {
    expect(readSettings({ scope: 'user' }, deps)).toMatchObject({ code: 200, exists: false, values: {}, hash: 'none' });
    fs.writeFileSync(user(), '{ // comment\n}');
    expect(readSettings({ scope: 'user' }, deps)).toMatchObject({ code: 200, plain: false });
  });
  it('project and local scopes live in the folder\'s .claude; only a folder of yours', () => {
    expect(settingsFile({ scope: 'project', cwd: proj }, deps)).toEqual({ file: path.join(fs.realpathSync(proj), '.claude', 'settings.json') });
    expect(settingsFile({ scope: 'local', cwd: proj }, deps)).toEqual({ file: path.join(fs.realpathSync(proj), '.claude', 'settings.local.json') });
    expect(settingsFile({ scope: 'project', cwd: path.join(home, '.ssh') }, deps)).toHaveProperty('error');
    expect(settingsFile({ scope: 'project', cwd: 'rel' }, deps)).toHaveProperty('error');
    expect(settingsFile({ scope: 'managed' }, deps)).toHaveProperty('error');
  });
  it('writes the changed keys only, keeps everything else and a backup', () => {
    const before = JSON.stringify({ env: { A: '1' }, model: 'sonnet', permissions: { allow: ['Read'] } }, null, 2);
    fs.writeFileSync(user(), before);
    const { hash } = readSettings({ scope: 'user' }, deps);
    const r = writeSettings({ scope: 'user', hash, set: { model: 'opus', effortLevel: 'high', 'permissions.allow': ['Read', 'Bash(npm test *)'], 'permissions.defaultMode': 'plan' } }, deps);
    expect(r.code).toBe(200);
    const now = JSON.parse(fs.readFileSync(user(), 'utf8'));
    expect(now).toEqual({ env: { A: '1' }, model: 'opus', effortLevel: 'high', permissions: { allow: ['Read', 'Bash(npm test *)'], defaultMode: 'plan' } });
    expect(fs.readFileSync(`${user()}.agents-view.bak`, 'utf8')).toBe(before);
    expect(r.values.model).toBe('opus');
    // null removes a key
    writeSettings({ scope: 'user', hash: r.hash, set: { model: null, 'permissions.defaultMode': null } }, deps);
    expect(JSON.parse(fs.readFileSync(user(), 'utf8'))).toEqual({ env: { A: '1' }, effortLevel: 'high', permissions: { allow: ['Read', 'Bash(npm test *)'] } });
  });
  it('refuses a file changed since it was read (nothing written), and a file that is not plain JSON', () => {
    fs.writeFileSync(user(), '{"model":"a"}');
    const { hash } = readSettings({ scope: 'user' }, deps);
    fs.writeFileSync(user(), '{"model":"b"}');
    expect(writeSettings({ scope: 'user', hash, set: { model: 'c' } }, deps)).toMatchObject({ code: 409, error: expect.stringMatching(/changed/) });
    expect(fs.readFileSync(user(), 'utf8')).toBe('{"model":"b"}');
    fs.writeFileSync(user(), '{ // x\n}');
    const h2 = readSettings({ scope: 'user' }, deps).hash;
    expect(writeSettings({ scope: 'user', hash: h2, set: { model: 'c' } }, deps).code).toBe(409);
  });
  it('creates a project .claude/settings.json that did not exist', () => {
    const r = writeSettings({ scope: 'project', cwd: proj, hash: 'none', set: { 'permissions.deny': ['Read(./secrets/**)'] } }, deps);
    expect(r.code).toBe(200);
    expect(JSON.parse(fs.readFileSync(path.join(proj, '.claude', 'settings.json'), 'utf8'))).toEqual({ permissions: { deny: ['Read(./secrets/**)'] } });
  });
  it('validates every key: never bypassPermissions, no unknown keys, no env, sane rules and values', () => {
    const w = (set: object) => writeSettings({ scope: 'user', hash: 'none', set }, deps);
    for (const bad of [
      { 'permissions.defaultMode': 'bypassPermissions' }, { 'permissions.defaultMode': 'dontAsk' }, { env: { A: 1 } }, { apiKeyHelper: 'x' }, { hooks: {} },
      { model: 'a b' }, { effortLevel: 'huge' }, { cleanupPeriodDays: 0 }, { cleanupPeriodDays: 1.5 }, { outputStyle: 'a\nb' },
      { 'permissions.allow': 'Read' }, { 'permissions.allow': ['Bash(ls)\n'] }, { 'permissions.allow': ['not a rule'] }, { 'permissions.allow': [''] },
      { 'permissions.additionalDirectories': ['bad\u0000dir'] }, { alwaysThinkingEnabled: 'yes' }, {},
    ]) expect(w(bad).code, JSON.stringify(bad)).toBe(400);
    expect(fs.existsSync(user())).toBe(false);
    expect(w({ remoteControlAtStartup: 'yes' }).code).toBe(400);
    expect(writeSettings({ scope: 'project', cwd: proj, hash: 'none', set: { remoteControlAtStartup: true } }, deps)).toMatchObject({ code: 400, error: expect.stringMatching(/only in your own settings/) });
    expect(w({ remoteControlAtStartup: true }).code).toBe(200);
    fs.rmSync(user());
    expect(w({ 'permissions.allow': ['mcp__github__get_issue', 'WebFetch(domain:docs.claude.com)', 'Skill(review *)', 'Read(~/notes/**)'], 'permissions.additionalDirectories': ['~/shared', '/opt/data'], alwaysThinkingEnabled: true, outputStyle: 'Explanatory', cleanupPeriodDays: 60 }).code).toBe(200);
  });
});
