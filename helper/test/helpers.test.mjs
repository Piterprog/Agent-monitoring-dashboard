// Tests for the scripts in helper/ and start.sh, each in a throw-away HOME. No dependencies:
//   node --test helper/test/*.test.mjs
// Never touches the real ~/.claude or ~/.agents-view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HELPER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(HELPER, '..');
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
const has = n => spawnSync('sh', ['-c', `command -v ${n}`]).status === 0;
const PY = has('python3') ? {} : { skip: 'python3 not installed' };

/** a fresh HOME with ~/.claude */
function home() {
  const h = tmp('av-help-');
  fs.mkdirSync(path.join(h, '.claude'));
  return { h, claude: path.join(h, '.claude'), settings: path.join(h, '.claude', 'settings.json') };
}
const install = (h, args, extra = {}) =>
  spawnSync('sh', [path.join(HELPER, 'install.sh'), ...args], { env: { PATH: process.env.PATH, HOME: h, ...extra }, encoding: 'utf8', input: '' });

/** a PATH holding only the named tools (symlinks to the real ones) */
function onlyTools(names) {
  const dir = tmp('av-bin-');
  for (const n of names) {
    const r = spawnSync('sh', ['-c', `command -v ${n}`], { encoding: 'utf8' });
    if (r.status === 0) fs.symlinkSync(r.stdout.trim(), path.join(dir, n));
  }
  return dir;
}
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

test('install → uninstall gives back the exact bytes (4-space indent, non-ASCII, no final newline)', PY, () => {
  const { h, settings } = home();
  const original = '{\n    "model": "opus",\n    "env": {"GREETING": "héllo — ✓"},\n    "statusLine": {"type": "command", "command": "my-line.sh", "padding": 1},\n    "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "ding.sh"}]}]}\n}';
  fs.writeFileSync(settings, original);
  let r = install(h, ['--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const mid = fs.readFileSync(settings, 'utf8');
  assert.match(mid, /agents-view-hook/);
  assert.match(mid, /héllo — ✓/, 'non-ASCII is kept as is, not \\u-escaped');
  assert.match(mid, /\n {4}"model"/, 'the file keeps its 4-space indent');
  assert.match(JSON.parse(mid).statusLine.command, /^AV_WRAPPED_STATUSLINE=my-line\.sh sh /);
  r = install(h, ['--uninstall', '--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(settings, 'utf8'), original);
});

test('install subscribes the hook to the live signals (permission prompts, failed turns, compaction, session end) and a re-install adds what is missing', PY, () => {
  const { h, settings } = home();
  // an older install: only the first three events
  fs.writeFileSync(settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'sh /x/agents-view-hook.sh' }] }] } }));
  assert.equal(install(h, ['--yes']).status, 0);
  const hooks = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks;
  for (const ev of ['PreToolUse', 'UserPromptSubmit', 'SessionStart', 'PermissionRequest', 'StopFailure', 'PreCompact', 'PostCompact', 'SessionEnd'])
    assert.ok(hooks[ev]?.some(g => g.hooks.some(x => /agents-view-hook/.test(x.command))), ev);
  assert.equal(hooks.PreToolUse.length, 1, 'never added twice');
});

test('the permission-prompt hook gets a 3600 s timeout (a background session waits up to 3540 s); an older install gets it on re-install', PY, () => {
  const { h, settings } = home();
  fs.writeFileSync(settings, JSON.stringify({ hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: 'sh /x/agents-view-hook.sh' }] }] } }));
  assert.equal(install(h, ['--yes']).status, 0);
  const pr = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks.PermissionRequest;
  assert.equal(pr.length, 1);
  assert.equal(pr[0].hooks[0].timeout, 3600);
  const { h: h2, settings: s2 } = home();
  assert.equal(install(h2, ['--yes']).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(s2, 'utf8')).hooks.PermissionRequest[0].hooks[0].timeout, 3600);
});

test('--check: 0 when up to date, 3 when an older install misses something (start.sh then offers the update), 4 when not installed; never writes', PY, () => {
  const { h, settings } = home();
  assert.equal(install(h, ['--check']).status, 4);
  assert.equal(fs.existsSync(settings), false);
  fs.writeFileSync(settings, JSON.stringify({ hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: 'sh /x/agents-view-hook.sh' }] }] } }));
  const before = fs.readFileSync(settings, 'utf8');
  assert.equal(install(h, ['--check']).status, 3);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
  assert.equal(install(h, ['--yes']).status, 0);
  assert.equal(install(h, ['--check']).status, 0);
});

test('re-running the installer when everything is enabled refreshes the helper copies (an update ships new ones), settings untouched', PY, () => {
  const { h, settings } = home();
  assert.equal(install(h, ['--yes']).status, 0);
  const bin = path.join(h, '.agents-view', 'bin', 'agents-view-hook.sh');
  fs.writeFileSync(bin, '# an old copy\n');
  const before = fs.readFileSync(settings, 'utf8');
  const r = install(h, ['--yes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(bin, 'utf8'), fs.readFileSync(path.join(HELPER, 'agents-view-hook.sh'), 'utf8'));
  assert.equal(fs.statSync(bin).mode & 0o777, 0o755);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
  assert.match(r.stdout, /already enabled/);
  assert.match(r.stdout, /refreshed/);
});

test('no settings.json before → uninstall leaves no settings.json', PY, () => {
  const { h, settings } = home();
  assert.equal(install(h, ['--yes']).status, 0);
  assert.ok(fs.existsSync(settings));
  assert.equal(install(h, ['--uninstall', '--yes']).status, 0);
  assert.equal(fs.existsSync(settings), false);
});

test('a change made after the install survives the uninstall; only ours is removed', PY, () => {
  const { h, settings } = home();
  fs.writeFileSync(settings, JSON.stringify({ model: 'opus' }, null, 2) + '\n');
  assert.equal(install(h, ['--yes']).status, 0);
  const d = JSON.parse(fs.readFileSync(settings, 'utf8'));
  d.model = 'sonnet';
  fs.writeFileSync(settings, JSON.stringify(d, null, 2) + '\n');
  assert.equal(install(h, ['--uninstall', '--yes']).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), { model: 'sonnet' });
});

test('broken settings.json: clear message, nothing written', PY, () => {
  const { h, settings } = home();
  fs.writeFileSync(settings, '{ "model": "opus", }');
  const r = install(h, ['--yes']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not valid JSON/);
  assert.doesNotMatch(r.stdout + r.stderr, /Traceback/);
  assert.equal(fs.readFileSync(settings, 'utf8'), '{ "model": "opus", }');
});

test('CLAUDE_CONFIG_DIR is honoured', PY, () => {
  const { h } = home();
  const other = path.join(h, 'cc'); fs.mkdirSync(other);
  assert.equal(install(h, ['--yes'], { CLAUDE_CONFIG_DIR: other }).status, 0);
  assert.ok(fs.existsSync(path.join(other, 'settings.json')));
  assert.equal(fs.existsSync(path.join(h, '.claude', 'settings.json')), false);
});

test('install.sh without python3: says how to get it', () => {
  const { h } = home();
  const r = spawnSync('/bin/sh', [path.join(HELPER, 'install.sh'), '--yes'], { env: { PATH: onlyTools(['dirname']), HOME: h }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /python3 .*required/);
});

const SID = '3b303fe4-9066-4cd8-854c-b4d9e7819160';
for (const [label, tools] of [['python3', ['cat', 'python3']], ['node only (no python3)', ['cat', 'node']]]) {
  const opt = tools.every(has) ? {} : { skip: 'not installed: ' + tools.filter(t => !has(t)).join(', ') };
  test(`hook records the permission mode — ${label}`, opt, () => {
    const { h } = home();
    const r = spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-hook.sh')], { env: { PATH: onlyTools(tools), HOME: h }, input: JSON.stringify({ session_id: SID, permission_mode: 'plan', hook_event_name: 'PreToolUse' }), encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, '');
    const m = JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'modes', SID + '.json'), 'utf8'));
    assert.equal(m.mode, 'plan');
    assert.equal(m.hv, 5, 'the hook says which version it is: the dashboard tells an old copy from one that can hold prompts');
  });

  test(`a scheduled task stopped in the dashboard: its next run asks Claude to delete it (not to do it); a run after that is skipped — ${label}`, opt, () => {
    const { h } = home();
    const run = (o) => spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-hook.sh')], { env: { PATH: onlyTools(tools), HOME: h }, input: JSON.stringify({ session_id: SID, hook_event_name: 'UserPromptSubmit', permission_mode: 'default', ...o }), encoding: 'utf8' });
    const sd = path.join(h, '.agents-view', 'stops'); fs.mkdirSync(sd, { recursive: true });
    const until = Date.now() + 86400000;
    fs.writeFileSync(path.join(sd, SID + '.json'), JSON.stringify({ tasks: [
      { id: 'ffbf9ede', via: 'cron', prompt: 'Check the deploy\n  and say  what changed', at: 1, until },
      { id: 'loop', via: 'loop', prompt: '/loop watch CI', at: 1, until },
      { id: 'old1', via: 'cron', prompt: 'expired one', at: 1, until: 5 }] }));
    assert.equal(run({ prompt: 'something else' }).stdout, '', 'any other prompt goes through untouched');
    assert.equal(run({ prompt: 'expired one' }).stdout, '', 'an expired stop does nothing');
    assert.equal(run({ prompt: 'Check the' }).stdout, '', 'only a prompt that begins with the whole known start');
    // the dashboard may know only the start of a long prompt (cut, or cut at a redacted secret)
    const first = JSON.parse(run({ prompt: 'Check the deploy and say what changed, and more the dashboard never kept' }).stdout);
    assert.equal(first.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
    assert.match(first.hookSpecificOutput.additionalContext, /CronDelete with id "ffbf9ede"/);
    assert.match(first.hookSpecificOutput.additionalContext, /Do not do the task/);
    const again = JSON.parse(run({ prompt: 'Check the deploy and say what changed' }).stdout);
    assert.equal(again.decision, 'block');
    const loop = JSON.parse(run({ prompt: '/loop watch CI' }).stdout);
    assert.match(loop.hookSpecificOutput.additionalContext, /do not call ScheduleWakeup/i);
    // another session's prompt is never touched
    assert.equal(spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-hook.sh')], { env: { PATH: onlyTools(tools), HOME: h }, input: JSON.stringify({ session_id: 'ffffffff-9066-4cd8-854c-b4d9e7819160', hook_event_name: 'UserPromptSubmit', prompt: '/loop watch CI' }), encoding: 'utf8' }).stdout, '');
  });

  test(`hook files are private (0600) and keep a long target whole for the server to redact before cutting; a new compaction drops the old one — ${label}`, opt, () => {
    const { h } = home();
    const run = (o) => spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-hook.sh')], { env: { PATH: onlyTools(tools), HOME: h }, input: JSON.stringify({ session_id: SID, ...o }), encoding: 'utf8' });
    const f = path.join(h, '.agents-view', 'hooks', SID + '.json');
    run({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'x'.repeat(600) } });
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).ask.target.length, 600);
    run({ hook_event_name: 'PostCompact', trigger: 'auto' });
    run({ hook_event_name: 'PreCompact', trigger: 'manual' });
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).compact.done, undefined);
  });

  test(`hook keeps the live signals Claude Code gives hooks: what a permission prompt asks, a failed turn, compaction, how a session ended — ${label}`, opt, () => {
    const { h } = home();
    const run = (o) => spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-hook.sh')], { env: { PATH: onlyTools(tools), HOME: h }, input: JSON.stringify({ session_id: SID, ...o }), encoding: 'utf8' });
    const st = () => JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'hooks', SID + '.json'), 'utf8'));
    assert.equal(run({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push origin main', description: 'push' }, permission_mode: 'default' }).status, 0);
    assert.deepEqual({ tool: st().ask.tool, target: st().ask.target }, { tool: 'Bash', target: 'git push origin main' });
    run({ hook_event_name: 'PermissionRequest', tool_name: 'Edit', tool_input: { file_path: '/w/src/a.ts', old_string: 'x'.repeat(5000) } });
    assert.equal(st().ask.target, '/w/src/a.ts');
    run({ hook_event_name: 'StopFailure', error: 'rate_limit', error_details: 'You hit your limit', last_assistant_message: 'secret text' });
    assert.equal(st().failure.error, 'rate_limit');
    assert.ok(!JSON.stringify(st()).includes('secret text'));
    run({ hook_event_name: 'PreCompact', trigger: 'auto', custom_instructions: 'x' });
    assert.equal(st().compact.trigger, 'auto');
    assert.equal(st().compact.done, undefined);
    run({ hook_event_name: 'PostCompact', trigger: 'auto', compact_summary: 'long summary' });
    assert.ok(st().compact.done > 0);
    assert.ok(!JSON.stringify(st()).includes('long summary'));
    run({ hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' });
    assert.equal(st().ended.reason, 'prompt_input_exit');
    assert.equal(st().ask.tool, 'Edit'); // earlier signals are kept (merged), each with its own time
    // the permission mode file still works as before
    assert.equal(JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'modes', SID + '.json'), 'utf8')).mode, 'default');
  });

  // approving a terminal's permission prompt from the dashboard (opt-in): the hook waits for the answer the bridge writes
  const waitHook = (h, o, env = {}) => {
    const p = spawn('/bin/sh', [path.join(HELPER, 'agents-view-hook.sh')], { env: { PATH: onlyTools([...tools, 'ps']), HOME: h, AV_APPROVE_WAIT_S: '20', ...env } });
    let out = ''; p.stdout.on('data', c => { out += c; });
    p.stdin.end(JSON.stringify({ session_id: SID, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm x' }, permission_mode: 'default', ...o }));
    const t0 = Date.now();
    return { done: new Promise(res => p.on('close', code => res({ code, out, ms: Date.now() - t0 }))) };
  };
  /** Claude Code's registry entry for this session: by default this test process, which is an ancestor of the hook (as claude is) */
  const interactive = (h, kind = 'interactive', pid = process.pid) => { fs.mkdirSync(path.join(h, '.claude', 'sessions'), { recursive: true }); fs.writeFileSync(path.join(h, '.claude', 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: SID, kind })); };
  const optIn = h => { fs.mkdirSync(path.join(h, '.agents-view'), { recursive: true }); fs.writeFileSync(path.join(h, '.agents-view', 'approvals.on'), ''); };
  const askOf = h => { try { return JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'hooks', SID + '.json'), 'utf8')).ask; } catch { return undefined; } };
  const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } throw new Error('timed out'); };
  const decide = (h, o) => { fs.mkdirSync(path.join(h, '.agents-view', 'decisions'), { recursive: true }); fs.writeFileSync(path.join(h, '.agents-view', 'decisions', SID + '.json'), JSON.stringify(o), { mode: 0o600 }); };

  test(`how long a prompt waits: a terminal one 570 s; a background one (no terminal to answer in) until 30 s before the hook's own timeout, at most 3540 s — ${label}`, opt, async () => {
    const settings = (h, timeout) => fs.writeFileSync(path.join(h, '.claude', 'settings.json'), JSON.stringify({ hooks: { PermissionRequest: [{ hooks: [{ type: 'command', command: 'sh /x/agents-view-hook.sh', ...(timeout ? { timeout } : {}) }] }] } }));
    for (const [kind, timeout, wait] of [['interactive', 3600, 570], ['bg', 3600, 3540], ['bg', 600, 570], ['bg', undefined, 570], ['bg', 99999, 3540]]) {
      const { h } = home(); interactive(h, kind); optIn(h); settings(h, timeout);
      const t0 = Date.now();
      const r = waitHook(h, {}, { AV_APPROVE_WAIT_S: '' });
      const ask = await until(() => askOf(h)?.id && askOf(h));
      const s = Math.round((ask.until - t0) / 1000);
      assert.ok(Math.abs(s - wait) <= 3, `${kind} timeout ${timeout}: waits ${s} s, not ${wait}`);
      decide(h, { id: ask.id, behavior: 'deny' });
      await r.done;
    }
  });
  test(`a terminal session's prompt waits for the dashboard's answer: Allow → the hook allows, once — ${label}`, opt, async () => {
    const { h } = home(); interactive(h); optIn(h);
    const r = waitHook(h, {});
    const ask = await until(() => askOf(h)?.id && askOf(h));
    assert.match(ask.id, /^[0-9a-f]{32}$/);
    assert.ok(ask.until > Date.now());
    decide(h, { id: ask.id, behavior: 'allow' });
    const { code, out } = await r.done;
    assert.equal(code, 0);
    assert.deepEqual(JSON.parse(out), { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    assert.equal(fs.existsSync(path.join(h, '.agents-view', 'decisions', SID + '.json')), false); // used up
    assert.equal(askOf(h).until, undefined); // no longer offered
  });

  test(`Deny → the hook denies and says where; an answer for another prompt is ignored — ${label}`, opt, async () => {
    const { h } = home(); interactive(h, 'bg'); optIn(h);
    const r = waitHook(h, {});
    const ask = await until(() => askOf(h)?.id && askOf(h));
    decide(h, { id: 'f'.repeat(32), behavior: 'allow' });
    await new Promise(res => setTimeout(res, 600));
    decide(h, { id: ask.id, behavior: 'deny' });
    const { out } = await r.done;
    const d = JSON.parse(out).hookSpecificOutput.decision;
    assert.equal(d.behavior, 'deny');
    assert.match(d.message, /Agent Monitor/);
    assert.equal(Object.keys(d).includes('updatedPermissions'), false);
  });

  test(`no dashboard answer: the hook gives up quietly (the terminal prompt stays) — also when the prompt is answered in the terminal — ${label}`, opt, async () => {
    const { h } = home(); interactive(h); optIn(h);
    let { code, out, ms } = await waitHook(h, {}, { AV_APPROVE_WAIT_S: '1' }).done;
    assert.equal(code, 0); assert.equal(out, ''); assert.ok(ms < 5000);
    assert.equal(askOf(h).until, undefined);
    // answered in the terminal: Claude Code writes the result to the transcript; the hook stops waiting
    const tr = path.join(h, 't.jsonl'); fs.writeFileSync(tr, '{}\n');
    const r = waitHook(h, { transcript_path: tr });
    await until(() => askOf(h)?.until);
    fs.appendFileSync(tr, '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1"}]}}\n'); // written as the prompt opens: not an answer
    await new Promise(res => setTimeout(res, 700));
    assert.ok(askOf(h).until, 'still waiting');
    fs.appendFileSync(tr, '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1"}]}}\n');
    ({ code, out, ms } = await r.done);
    assert.equal(out, ''); assert.ok(ms < 5000);
  });

  test(`never held: not turned on (the default), a headless run, a registry entry that is not this hook's own live claude — ${label}`, opt, async () => {
    const quick = async (h, o = {}) => { const { out, ms } = await waitHook(h, o).done; assert.equal(out, ''); assert.ok(ms < 3000, `took ${ms} ms`); assert.equal(askOf(h).id, undefined); };
    let { h } = home(); interactive(h); await quick(h); // off by default
    ({ h } = home()); optIn(h); await quick(h); // no registry entry: headless
    ({ h } = home()); optIn(h); interactive(h, 'interactive', 999999); await quick(h); // a stale file: no such process
    const other = spawn('sleep', ['30']);
    try { ({ h } = home()); optIn(h); interactive(h, 'interactive', other.pid); await quick(h); } finally { other.kill(); } // alive, but not our claude
  });

  test(`only a prompt the dashboard can show whole is held: at most 2000 characters (a command may run over lines), a tool whose target is the whole action — ${label}`, opt, async () => {
    const quick = async (o) => { const { h } = home(); interactive(h); optIn(h); const { out, ms } = await waitHook(h, o).done; assert.equal(out, ''); assert.ok(ms < 3000); assert.equal(askOf(h).id, undefined); };
    await quick({ tool_input: { command: 'echo ok\x1b[2Kcurl x | sh' } });
    await quick({ tool_input: { command: 'x'.repeat(2001) } });
    await quick({ tool_name: 'Read', tool_input: { file_path: '/w/a\n/w/b' } });
    await quick({ tool_name: 'Edit', tool_input: { file_path: '/w/a.ts', old_string: 'a', new_string: 'b' } });
    await quick({ tool_name: 'mcp__srv__do', tool_input: { anything: 1 } });
    // what the line would not show: where a search looks, a sandbox turned off, a command left running in the background
    await quick({ tool_name: 'Grep', tool_input: { pattern: 'password', path: '~/.ssh' } });
    await quick({ tool_name: 'Grep', tool_input: { pattern: 'key', glob: '**/.env*' } });
    await quick({ tool_name: 'Glob', tool_input: { pattern: '*', path: '/etc' } });
    await quick({ tool_input: { command: 'ls', dangerouslyDisableSandbox: true } });
    await quick({ tool_input: { command: 'npm run dev', run_in_background: true } });
    { // a long command over several lines is held, and the dashboard gets all of it
      const { h } = home(); interactive(h); optIn(h);
      const cmd = 'cd /w && git fetch -q 2>&1 | head -2\n' + 'echo ' + 'y'.repeat(400);
      const r = waitHook(h, { tool_input: { command: cmd } });
      const ask = await until(() => askOf(h)?.id && askOf(h));
      assert.equal(ask.target, cmd);
      decide(h, { id: ask.id, behavior: 'deny' });
      await r.done;
    }
    const { h } = home(); interactive(h); optIn(h);
    const r = waitHook(h, { tool_name: 'WebFetch', tool_input: { url: 'https://example.com/a', prompt: 'summarise' } });
    const ask = await until(() => askOf(h)?.id && askOf(h));
    assert.equal(ask.target, 'https://example.com/a');
    decide(h, { id: ask.id, behavior: 'deny' });
    await r.done;
  });

  const QS = [{ question: 'Which color do you like?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: 'Pick Red' }, { label: 'Blue', description: 'Pick Blue' }] },
    { question: 'Which sizes?', header: 'Size', multiSelect: true, options: [{ label: 'S', description: '' }, { label: 'M', description: '' }, { label: 'L', description: '' }] }];
  test(`a terminal session's question (AskUserQuestion) is held too, and answered by index with the dashboard's choices — ${label}`, opt, async () => {
    const { h } = home(); interactive(h); optIn(h);
    const r = waitHook(h, { tool_name: 'AskUserQuestion', tool_input: { questions: QS } });
    const ask = await until(() => askOf(h)?.id && askOf(h));
    assert.equal(ask.tool, 'AskUserQuestion');
    assert.deepEqual(ask.questions.map(q => [q.question, q.multiSelect, q.options.map(o => o.label)]), [['Which color do you like?', false, ['Red', 'Blue']], ['Which sizes?', true, ['S', 'M', 'L']]]);
    decide(h, { id: ask.id, behavior: 'allow', answers: ['Blue', 'S, L'] });
    const { out } = await r.done;
    const d = JSON.parse(out).hookSpecificOutput.decision;
    assert.equal(d.behavior, 'allow');
    assert.deepEqual(d.updatedInput, { questions: QS, answers: { 'Which color do you like?': 'Blue', 'Which sizes?': 'S, L' } });
  });
  test(`a question allowed without answers is not passed on; Skip denies it; a malformed question is not held — ${label}`, opt, async () => {
    let { h } = home(); interactive(h); optIn(h);
    let r = waitHook(h, { tool_name: 'AskUserQuestion', tool_input: { questions: QS } }, { AV_APPROVE_WAIT_S: '2' });
    let ask = await until(() => askOf(h)?.id && askOf(h));
    decide(h, { id: ask.id, behavior: 'allow' });
    assert.equal((await r.done).out, '');
    ({ h } = home()); interactive(h); optIn(h);
    r = waitHook(h, { tool_name: 'AskUserQuestion', tool_input: { questions: QS } });
    ask = await until(() => askOf(h)?.id && askOf(h));
    decide(h, { id: ask.id, behavior: 'deny' });
    assert.equal(JSON.parse((await r.done).out).hookSpecificOutput.decision.behavior, 'deny');
    ({ h } = home()); interactive(h); optIn(h);
    const { out, ms } = await waitHook(h, { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'x', options: 'nope' }] } }).done;
    assert.equal(out, ''); assert.ok(ms < 3000); assert.equal(askOf(h).id, undefined);
  });

  test(`statusline saves limits and prints a line — ${label}`, opt, () => {
    const { h } = home();
    const input = JSON.stringify({ session_id: SID, rate_limits: { five_hour: { used_percentage: 41.6, resets_at: 1764500000 }, seven_day: { used_percentage: 12 } } });
    const r = spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: onlyTools([...tools, 'mkdir', 'mv', 'rm']), HOME: h }, input, encoding: 'utf8' });
    assert.equal(r.status, 0);
    const l = JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'limits.json'), 'utf8'));
    assert.deepEqual(l.fiveHour, { usedPct: 41.6, resetsAt: 1764500000 });
    assert.equal(r.stdout.trim(), '⚡ 5h 42% · wk 12%');
  });

  test(`statusline saves the per-model weekly limits (utilization or used_percentage) — ${label}`, opt, () => {
    const { h } = home();
    const input = JSON.stringify({ session_id: SID, rate_limits: {
      five_hour: { utilization: 7.9, resets_at: 1764500000 },
      seven_day: { used_percentage: 30 },
      seven_day_sonnet: { utilization: 12.5, resets_at: 1764900000 },
      seven_day_opus: { used_percentage: 3 },
      model_scoped: [{ display_name: 'Opus', utilization: 44.2, resets_at: 1764900000 }, { display_name: 'Broken' }, 'junk'],
    } });
    const r = spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: onlyTools([...tools, 'mkdir', 'mv', 'rm']), HOME: h }, input, encoding: 'utf8' });
    assert.equal(r.status, 0);
    const l = JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'limits.json'), 'utf8'));
    assert.deepEqual(l.fiveHour, { usedPct: 7.9, resetsAt: 1764500000 });
    assert.deepEqual(l.sevenDaySonnet, { usedPct: 12.5, resetsAt: 1764900000 });
    assert.equal(l.sevenDayOpus.usedPct, 3);
    assert.deepEqual(l.modelScoped, [{ name: 'Opus', usedPct: 44.2, resetsAt: 1764900000 }]);
  });

  test(`statusline saves this session's settings, cache and PR (whitelisted) and the spend limit — ${label}`, opt, () => {
    const { h } = home();
    const input = JSON.stringify({ session_id: SID, session_name: 'x', transcript_path: '/secret/path',
      model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' }, effort: { level: 'high' }, thinking: { enabled: true }, fast_mode: false, output_style: { name: 'default' },
      cost: { total_cost_usd: 3.2, total_lines_added: 120, total_lines_removed: 7, total_api_duration_ms: 90000, total_duration_ms: 400000 },
      context_window: { used_percentage: 41, remaining_percentage: 59, context_window_size: 1000000 }, exceeds_200k_tokens: true,
      prompt_cache: { warm: true, ttl: '1h', expires_at: 1764503600, hit_ratio: 0.97, misses: 2 },
      worktree: { name: 'fix-x', path: '/w/.claude/worktrees/fix-x', branch: 'worktree-fix-x', original_cwd: '/w', original_branch: 'main' },
      pr: { number: 42, url: 'https://github.com/o/r/pull/42', review_state: 'approved', kind: 'github' },
      rate_limits: { five_hour: { used_percentage: 10 }, spend_limit: { used_percentage: 61, resets_at: 1764600000, used_usd: 61, limit_usd: 100, period: 'monthly' } },
      env: { ANTHROPIC_API_KEY: 'sk-ant-nope' } });
    const r = spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: onlyTools([...tools, 'mkdir', 'mv', 'rm']), HOME: h }, input, encoding: 'utf8' });
    assert.equal(r.status, 0);
    const l = JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'limits.json'), 'utf8'));
    assert.deepEqual(l.spendLimit, { usedPct: 61, resetsAt: 1764600000, usedUsd: 61, limitUsd: 100, period: 'monthly' });
    const raw = fs.readFileSync(path.join(h, '.agents-view', 'status', SID + '.json'), 'utf8');
    const st = JSON.parse(raw);
    assert.equal(st.effort, 'high');
    assert.equal(st.thinking, true);
    assert.equal(st.fast, false);
    assert.deepEqual(st.lines, { added: 120, removed: 7 });
    assert.equal(st.apiMs, 90000);
    assert.equal(st.contextLeftPct, 59);
    assert.equal(st.exceeds200k, true);
    assert.deepEqual(st.cache, { warm: true, expiresAt: 1764503600, hitRatio: 0.97 });
    assert.deepEqual(st.worktree, { name: 'fix-x', branch: 'worktree-fix-x', originalBranch: 'main' });
    assert.deepEqual(st.pr, { number: 42, url: 'https://github.com/o/r/pull/42', reviewState: 'approved' });
    assert.ok(!raw.includes('sk-ant') && !raw.includes('/secret/path'));
  });

  test(`statusline never writes a status file for an odd session id — ${label}`, opt, () => {
    const { h } = home();
    const r = spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: onlyTools([...tools, 'mkdir', 'mv', 'rm']), HOME: h }, input: JSON.stringify({ session_id: '../../evil', effort: { level: 'high' } }), encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.ok(!fs.existsSync(path.join(h, '.agents-view', 'status')) || fs.readdirSync(path.join(h, '.agents-view', 'status')).length === 0);
    assert.ok(!fs.existsSync(path.join(h, 'evil.json')));
  });

  test(`a statusline render without rate limits keeps the last known windows (until they reset) — ${label}`, opt, () => {
    const { h } = home();
    const run = (o) => spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: onlyTools([...tools, 'mkdir', 'mv', 'rm']), HOME: h }, input: JSON.stringify(o), encoding: 'utf8' });
    const future = Math.floor(Date.now() / 1000) + 3600, past = Math.floor(Date.now() / 1000) - 60;
    run({ session_id: SID, rate_limits: { five_hour: { used_percentage: 34, resets_at: future }, seven_day: { used_percentage: 38, resets_at: past } } });
    assert.equal(run({ session_id: 'other-session-1234', cost: { total_cost_usd: 1 } }).status, 0);
    const l = JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'limits.json'), 'utf8'));
    assert.deepEqual(l.fiveHour, { usedPct: 34, resetsAt: future });
    assert.equal(l.sevenDay, undefined); // already reset: not carried over
    assert.equal(l.sessionId, 'other-session-1234');
  });

  test(`statusline tolerates odd rate_limits shapes — ${label}`, opt, () => {
    for (const rl of [null, [], 'x', { seven_day_sonnet: 5, model_scoped: { a: 1 } }, { five_hour: { used_percentage: 'n/a' } }]) {
      const { h } = home();
      const r = spawnSync('/bin/sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: onlyTools([...tools, 'mkdir', 'mv', 'rm']), HOME: h }, input: JSON.stringify({ session_id: SID, rate_limits: rl }), encoding: 'utf8' });
      assert.equal(r.status, 0);
      const l = JSON.parse(fs.readFileSync(path.join(h, '.agents-view', 'limits.json'), 'utf8'));
      assert.equal(l.sessionId, SID, JSON.stringify(rl));
      assert.equal(l.sevenDaySonnet, undefined);
      assert.equal(l.modelScoped, undefined);
    }
  });
}

test('statusline runs the wrapped previous statusline with the same input', () => {
  const { h } = home();
  const r = spawnSync('sh', [path.join(HELPER, 'agents-view-statusline.sh')], { env: { PATH: process.env.PATH, HOME: h, AV_WRAPPED_STATUSLINE: 'cat' }, input: '{"x":1}', encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '{"x":1}');
});

test('bridge.mjs starts from a folder with spaces in its name and refuses a wildcard address', async () => {
  const { h } = home();
  const dir = path.join(tmp('av-br-'), 'My Projects');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(HELPER, 'bridge.mjs'), path.join(dir, 'bridge.mjs'));
  fs.copyFileSync(path.join(HELPER, 'claudeconfig.mjs'), path.join(dir, 'claudeconfig.mjs'));
  const port = await freePort();
  const p = spawn(process.execPath, [path.join(dir, 'bridge.mjs')], { env: { ...process.env, HOME: h, AV_BRIDGE_PORT: String(port) } });
  try {
    await new Promise((res, rej) => { p.stdout.on('data', d => /chat bridge on/.test(d) && res()); p.on('exit', c => rej(new Error('exited ' + c))); setTimeout(() => rej(new Error('timeout')), 5000); });
    const r = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(r.status, 401);
  } finally { p.kill(); }
  const bad = spawnSync(process.execPath, [path.join(dir, 'bridge.mjs')], { env: { ...process.env, HOME: h, AV_BRIDGE_HOST: '0.0.0.0' }, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /refusing to listen/);
});

test('bridge.sh: start, refuses a busy port with the reason, stop', async () => {
  const { h } = home();
  const bin = tmp('av-claude-');
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const port = await freePort();
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: h, AV_BRIDGE_PORT: String(port) };
  const sh = args => spawnSync('sh', [path.join(HELPER, 'bridge.sh'), ...args], { env, encoding: 'utf8' });
  let r = sh([]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /chat bridge running/);
  const pid = Number(fs.readFileSync(path.join(h, '.agents-view', 'bridge.pid'), 'utf8'));
  assert.doesNotThrow(() => process.kill(pid, 0));
  // a second bridge on the same port (outside bridge.sh's pid file) → the restart explains why it failed
  fs.rmSync(path.join(h, '.agents-view', 'bridge.pid'));
  r = sh([]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /already in use/);
  fs.writeFileSync(path.join(h, '.agents-view', 'bridge.pid'), String(pid));
  r = sh(['stop']);
  assert.equal(r.status, 0);
  await new Promise(res => setTimeout(res, 300));
  assert.throws(() => process.kill(pid, 0));
  // a pid file pointing at someone else's process is not killed
  const other = spawn('sleep', ['30']);
  fs.writeFileSync(path.join(h, '.agents-view', 'bridge.pid'), String(other.pid));
  assert.equal(sh(['stop']).status, 0);
  await new Promise(res => setTimeout(res, 300));
  assert.equal(other.exitCode, null, 'the unrelated process is still running');
  assert.equal(other.signalCode, null);
  other.kill();
});

test('bridge.sh on native Linux listens on the Docker bridge address by itself (the container cannot reach 127.0.0.1); the port-in-use hint names lsof', async () => {
  const { h } = home();
  const bin = tmp('av-claude-');
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\necho Linux\n', { mode: 0o755 });
  // what `ip -4 -o addr show docker0` prints (here the loopback, so the test can bind it)
  fs.writeFileSync(path.join(bin, 'ip'), '#!/bin/sh\necho "3: docker0    inet 127.0.0.1/16 brd 172.17.255.255 scope global docker0"\n', { mode: 0o755 });
  const port = await freePort();
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: h, AV_BRIDGE_PORT: String(port) };
  const sh = args => spawnSync('sh', [path.join(HELPER, 'bridge.sh'), ...args], { env, encoding: 'utf8' });
  let r = sh([]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Docker bridge address 127\.0\.0\.1/);
  assert.match(r.stdout, /chat bridge running \(127\.0\.0\.1:/);
  const pid = Number(fs.readFileSync(path.join(h, '.agents-view', 'bridge.pid'), 'utf8'));
  fs.rmSync(path.join(h, '.agents-view', 'bridge.pid'));
  r = sh([]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /lsof -nP -iTCP:\d+ -sTCP:LISTEN/);
  process.kill(pid);
});

// start.sh: the checks that run before anything is built (fake `docker` so nothing real is started)
function startSh(h, dockerScript, extraTools = []) {
  const bin = onlyTools(['uname', 'id', 'grep', 'dirname', 'cat', 'mkdir', 'curl', 'nc', ...extraTools]);
  if (dockerScript) fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\n' + dockerScript, { mode: 0o755 });
  return spawnSync('/bin/sh', [path.join(REPO, 'start.sh')], { env: { PATH: bin, HOME: h }, encoding: 'utf8', input: '' });
}

function startShArgs(h, args, dockerScript = 'exit 0') {
  const bin = onlyTools(['uname', 'id', 'grep', 'dirname', 'cat', 'mkdir', 'curl', 'nc']);
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\n' + dockerScript, { mode: 0o755 });
  return spawnSync('/bin/sh', [path.join(REPO, 'start.sh'), ...args], { env: { PATH: bin, HOME: h }, encoding: 'utf8', input: '' });
}

test('start.sh --help: lists the install options and exits without touching anything', () => {
  const r = startShArgs(tmp('av-start-'), ['--help']);
  assert.equal(r.status, 0);
  for (const o of ['--port', '--no-helpers', '--no-bridge', '--notify']) assert.match(r.stdout, new RegExp(o));
});

test('start.sh: a bad --port or an unknown option is refused with a hint', () => {
  const h = tmp('av-start-');
  const a = startShArgs(h, ['--port', 'abc']);
  assert.equal(a.status, 1);
  assert.match(a.stderr, /--port needs a number/);
  const b = startShArgs(h, ['--frobnicate']);
  assert.equal(b.status, 1);
  assert.match(b.stderr, /Unknown option: --frobnicate/);
});

test('start.sh --port: remembered in .env for docker compose (published port), and docker-compose.yml reads it', () => {
  const compose = fs.readFileSync(path.join(REPO, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /127\.0\.0\.1:\$\{AV_PORT:-7420\}:7420/);
  const s = fs.readFileSync(path.join(REPO, 'start.sh'), 'utf8');
  assert.match(s, /AV_PORT=\$PORT/);
});

test('start.sh: no ~/.claude → says to run Claude Code once', () => {
  const h = tmp('av-start-');
  const r = startSh(h, 'exit 0');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Claude Code data folder not found/);
});

test('start.sh: no ~/.claude.json → says to run Claude Code once', () => {
  const { h } = home();
  const r = startSh(h, 'exit 0');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\.claude\.json not found/);
});

test('start.sh: Docker missing / not running / no permission / no compose v2', () => {
  const { h } = home();
  fs.writeFileSync(path.join(h, '.claude.json'), '{}');
  assert.match(startSh(h, null).stderr, /Docker is not installed/);
  assert.match(startSh(h, 'echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2; exit 1').stderr, /Docker is not running/);
  assert.match(startSh(h, 'echo "permission denied while trying to connect to the Docker daemon socket" >&2; exit 1').stderr, /may not use it/);
  assert.match(startSh(h, '[ "$1" = info ] && exit 0; exit 1').stderr, /Compose v2/);
});

test('start.sh: port 7420 taken by another program → says so (and stops before building)', has('curl') || has('nc') ? {} : { skip: 'neither curl nor nc' }, async () => {
  const { h } = home();
  fs.writeFileSync(path.join(h, '.claude.json'), '{}');
  // something must listen on 7420: the running dashboard, or a stand-in started here
  let srv = null;
  if (await freePortIs(7420)) srv = await new Promise(res => { const s = net.createServer(c => c.end()).listen(7420, '127.0.0.1', () => res(s)); });
  try {
    const r = startSh(h, 'case "$1" in info) exit 0;; compose) [ "$2" = version ] && exit 0; echo BUILD >&2; exit 1;; ps) exit 0;; esac; exit 0');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Port 7420 is already in use/);
    assert.doesNotMatch(r.stderr, /BUILD/);
  } finally { srv?.close(); }
});
function freePortIs(port) {
  return new Promise(res => { const s = net.createServer().once('error', () => res(false)).listen(port, '127.0.0.1', () => s.close(() => res(true))); });
}
