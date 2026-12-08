import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHooks, writeHooks, shQuote, shWord } from '../../helper/claudeconfig.mjs';

describe('Claude Code → Hooks (helper)', () => {
  let home: string, cd: string, file: string, prev: string;
  let deps: { claudeDir: string; folderError: (c: string) => string | null; backupDir: string; prevLineFile: string };
  const json = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const write = (o: object) => fs.writeFileSync(file, JSON.stringify(o, null, 2));
  const change = (c: object) => writeHooks({ scope: 'user', hash: readHooks({ scope: 'user' }, deps).hash, change: c }, deps);
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'av-hk-')); cd = path.join(home, '.claude'); fs.mkdirSync(cd);
    file = path.join(cd, 'settings.json'); prev = path.join(home, 'av', 'previous-statusline.json'); fs.mkdirSync(path.dirname(prev));
    deps = { claudeDir: cd, folderError: () => null, backupDir: path.join(home, 'av', 'backups'), prevLineFile: prev };
  });

  it('lists every hook as Claude Code holds it: event → matcher groups → handlers; other handler kinds by type only', () => {
    write({ model: 'opus', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'lint.sh', timeout: 30 }, { type: 'http', url: 'https://x', headers: { Authorization: 'Bearer abc' } }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done', async: true }] }] } });
    const r = readHooks({ scope: 'user' }, deps);
    expect(r.hooks).toEqual({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'lint.sh', timeout: 30 }, { type: 'http' }] }], Stop: [{ hooks: [{ type: 'command', command: 'say done', async: true }] }] });
    expect(JSON.stringify(r)).not.toContain('Bearer');
    expect(r.statusLine).toBeNull();
  });
  it('add joins a group with the same matcher (as /hooks does), else makes one; the rest of the file stays', () => {
    write({ model: 'opus', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a' }] }] } });
    expect(change({ op: 'add', event: 'PreToolUse', matcher: 'Bash', command: 'b', timeout: 20 }).code).toBe(200);
    expect(change({ op: 'add', event: 'PreToolUse', matcher: 'Edit|Write', command: 'fmt' }).code).toBe(200);
    expect(change({ op: 'add', event: 'SessionStart', command: 'echo hi' }).code).toBe(200);
    expect(json()).toEqual({ model: 'opus', hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a' }, { type: 'command', command: 'b', timeout: 20 }] }, { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'fmt' }] }],
      SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } });
    expect(fs.readdirSync(deps.backupDir)).toHaveLength(3);
  });
  it('edit keeps the handler\'s other fields (if, args, shell); a new matcher moves it; remove drops empty groups and events', () => {
    write({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a', if: 'Bash(rm *)', timeout: 5 }, { type: 'command', command: 'b' }] }] } });
    expect(change({ op: 'edit', event: 'PreToolUse', group: 0, hook: 0, matcher: 'Bash', command: 'a2' }).code).toBe(200);
    expect(json().hooks.PreToolUse[0].hooks[0]).toEqual({ type: 'command', command: 'a2', if: 'Bash(rm *)' });
    expect(change({ op: 'edit', event: 'PreToolUse', group: 0, hook: 1, matcher: 'Read', command: 'b', timeout: 9 }).code).toBe(200);
    expect(json().hooks.PreToolUse).toEqual([{ matcher: 'Bash', hooks: [{ type: 'command', command: 'a2', if: 'Bash(rm *)' }] }, { matcher: 'Read', hooks: [{ type: 'command', command: 'b', timeout: 9 }] }]);
    expect(change({ op: 'remove', event: 'PreToolUse', group: 1, hook: 0 }).code).toBe(200);
    expect(change({ op: 'remove', event: 'PreToolUse', group: 0, hook: 0 }).code).toBe(200);
    expect(json()).toEqual({});
  });
  it('Agent Monitor\'s own hook is shown but never changed here; nobody can add one that looks like it', () => {
    write({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'sh /h/.agents-view/bin/agents-view-hook.sh' }] }] } });
    expect(readHooks({ scope: 'user' }, deps).hooks.PreToolUse[0].hooks[0].ours).toBe(true);
    expect(change({ op: 'remove', event: 'PreToolUse', group: 0, hook: 0 }).code).toBe(400);
    expect(change({ op: 'edit', event: 'PreToolUse', group: 0, hook: 0, command: 'x' }).code).toBe(400);
    expect(change({ op: 'add', event: 'PreToolUse', matcher: '*', command: 'echo agents-view-hook' }).code).toBe(400);
    // a new hook with the same matcher does not go into Agent Monitor's group
    expect(change({ op: 'add', event: 'PreToolUse', matcher: '*', command: 'mine' }).code).toBe(200);
    expect(json().hooks.PreToolUse).toHaveLength(2);
  });
  it('refuses odd input, a changed file and a file that is not plain JSON', () => {
    write({});
    for (const c of [{ op: 'add', event: 'pre tool', command: 'x' }, { op: 'add', event: 'Stop', command: '' }, { op: 'add', event: 'Stop', command: 'a\u0000b' }, { op: 'add', event: 'Stop', command: 'x', timeout: 0 }, { op: 'drop' }, { op: 'edit', event: 'Stop', group: 3, hook: 0, command: 'x' }])
      expect(change(c).code).not.toBe(200);
    expect(writeHooks({ scope: 'user', hash: 'stale', change: { op: 'add', event: 'Stop', command: 'x' } }, deps).code).toBe(409);
    fs.writeFileSync(file, '{ // comment\n}');
    expect(writeHooks({ scope: 'user', hash: readHooks({ scope: 'user' }, deps).hash, change: { op: 'add', event: 'Stop', command: 'x' } }, deps).code).toBe(409);
  });
  it('a multi-line command is fine (Claude Code runs it in a shell)', () => {
    write({});
    expect(change({ op: 'add', event: 'Stop', command: 'cd x\nmake' }).code).toBe(200);
  });

  it('statusline: your own command is set, changed and removed; padding kept', () => {
    write({ statusLine: { type: 'command', command: 'old.sh', padding: 1 } });
    expect(readHooks({ scope: 'user' }, deps).statusLine).toEqual({ command: 'old.sh', padding: 1 });
    expect(change({ op: 'statusline', command: '~/.claude/line.sh', padding: 2 }).code).toBe(200);
    expect(json().statusLine).toEqual({ type: 'command', command: '~/.claude/line.sh', padding: 2 });
    expect(change({ op: 'statusline', command: null }).code).toBe(200);
    expect(json()).toEqual({});
  });
  it('statusline wrapped by Agent Monitor (it feeds the limits): yours is edited inside it, and its installer will restore yours', () => {
    const tail = "sh '/h/my dir/.agents-view/bin/agents-view-statusline.sh'";
    write({ statusLine: { type: 'command', command: `AV_WRAPPED_STATUSLINE=${shQuote("echo 'hi'")} ${tail}` } });
    expect(readHooks({ scope: 'user' }, deps).statusLine).toEqual({ ours: true, command: "echo 'hi'" });
    expect(change({ op: 'statusline', command: 'node ~/line.js --x "a b"' }).code).toBe(200);
    expect(json().statusLine.command).toBe(`AV_WRAPPED_STATUSLINE='node ~/line.js --x "a b"' ${tail}`);
    expect(JSON.parse(fs.readFileSync(prev, 'utf8'))).toEqual({ type: 'command', command: 'node ~/line.js --x "a b"' });
    expect(readHooks({ scope: 'user' }, deps).statusLine).toEqual({ ours: true, command: 'node ~/line.js --x "a b"' });
    expect(change({ op: 'statusline', command: null }).code).toBe(200);
    expect(json().statusLine.command).toBe(tail);
    expect(fs.existsSync(prev)).toBe(false);
  });
  it('shell words read back exactly what shQuote wrote', () => {
    for (const s of ['plain.sh', "it's", 'a "b" $c', '~/x y', "''"]) expect(shWord(`${shQuote(s)} rest`)).toEqual({ word: s, rest: 'rest' });
  });
});
