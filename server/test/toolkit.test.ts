import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanToolkit, parseList, failedList } from '../src/ingest/toolkit.js';
import { readAccount, extraModelLabel } from '../src/ingest/account.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const iso = (ago: number) => new Date(NOW - ago).toISOString();
const L = (o: object) => JSON.stringify(o) + '\n';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tk-'));
  const p = path.join(root, 'projects', '-w');
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, 'S1.jsonl'),
    L({ type: 'attachment', timestamp: iso(5000), attachment: { type: 'deferred_tools_delta', addedNames: "['mcp__jenkins__getJob', 'Read']", failedMcpServers: "['plugin:design:asana']", pendingMcpServers: '[]' } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'mcp_instructions_delta', addedNames: ['claude.ai Atlassian'] } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'skill_listing', names: "['superpowers:brainstorming', 'dataviz']", skillCount: 2 } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'agent_listing_delta', addedTypes: "['Explore', 'Plan']" } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'hook_success', hookName: 'SessionStart:startup', exitCode: 0, durationMs: 120 } }) +
    // what a hook said is not a run of its own (and not a failure)
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'hook_additional_context', hookName: 'SessionStart', content: 'You have superpowers' } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'hook_system_message', hookName: 'PostToolUse:Bash', content: 'Tip: …' } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'hook_non_blocking_error', hookName: 'PreToolUse:Bash', exitCode: 1, durationMs: 40, stderr: 'boom' } }) +
    L({ type: 'attachment', timestamp: iso(4000), attachment: { type: 'hook_cancelled', hookName: 'UserPromptSubmit', command: '/Users/someone/.config/term/status --token=sk-ant-api03-abcdefghijklmnopqrstuvwxyz', durationMs: 30000, timedOut: true, timeoutMs: 30000 } }) +
    L({ type: 'assistant', timestamp: iso(3000), effort: 'medium', message: { model: 'claude-opus-5-5', usage: { speed: 'standard' }, content: [{ type: 'tool_use', id: 't1', name: 'mcp__jenkins__getJob', input: {} }, { type: 'tool_use', id: 't2', name: 'Skill', input: { skill: 'dataviz' } }] } }) +
    L({ type: 'user', timestamp: iso(1000), message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'boom' }] } }) +
    L({ type: 'attachment', timestamp: iso(500), attachment: { type: 'deferred_tools_delta', failedMcpServers: "['jenkins']" } }));
  const cj = path.join(root, '.claude.json');
  fs.writeFileSync(cj, JSON.stringify({
    oauthAccount: { emailAddress: 'me@example.com', displayName: 'Me', organizationUuid: 'org-secret', userRateLimitTier: 'default_claude_max_5x', seatTier: 'team_tier_1', subscriptionCreatedAt: '2026-04-15T11:57:49Z' },
    mcpServers: { jenkins: { type: 'http', url: 'https://jenkins/mcp?token=SECRET', headers: { Authorization: 'Bearer SECRET' } }, drawio: { command: 'npx', env: { KEY: 'SECRET' } } },
    mcpNeedsAuthNoticed: ['plugin:engineering:datadog'],
    additionalModelOptionsCache: [{ value: 'claude-fable-5-2[1m]', label: 'Fable', description: 'Fable 5.2 · Most capable' }],
  }));
  fs.mkdirSync(path.join(root, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(root, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'superpowers@official': [{ version: '7.0.2' }] } }));
  fs.writeFileSync(path.join(root, 'stats-cache.json'), JSON.stringify({ totalSessions: 56, totalMessages: 32846, firstSessionDate: '2026-08-10T07:50:57Z', hourCounts: { 9: 5 }, modelUsage: { 'claude-opus-5': { outputTokens: 1 } } }));
  return { root, cj };
}

describe('toolkit', () => {
  it('parseList accepts JSON arrays and python-style strings', () => {
    expect(parseList(['a'])).toEqual(['a']);
    expect(parseList("['a', 'b']")).toEqual(['a', 'b']);
    expect(parseList('[]')).toEqual([]);
  });

  it('MCP status (latest wins), calls, errors, latency; skills; hooks; agents; plugins; no secrets', async () => {
    const { root, cj } = fixture();
    const r = await scanToolkit({ claudeDir: root, claudeJson: cj, days: 30, now: NOW });
    const j = r.mcp.find(m => m.name === 'jenkins')!;
    expect(j).toMatchObject({ status: 'failed', calls: 1, errors: 1, source: 'user', type: 'http' });
    expect(j.p50ms).toBe(2000);
    expect(r.mcp.find(m => m.name === 'claude_ai_Atlassian')).toMatchObject({ status: 'connected', source: 'claude.ai connector' });
    expect(r.mcp.find(m => m.name === 'plugin_design_asana')!.status).toBe('failed');
    // only ever noticed as needing auth, never connected or called: available, not a problem
    expect(r.mcp.find(m => m.name === 'plugin_engineering_datadog')!.status).toBe('available');
    expect(r.mcp.find(m => m.name === 'drawio')!.status).toBe('configured');
    expect(r.skillsUsed).toEqual([expect.objectContaining({ name: 'dataviz', n: 1 })]);
    expect(r.skillsAvailable).toEqual(['dataviz', 'superpowers:brainstorming']);
    expect(r.hooks).toEqual([{ name: 'SessionStart:startup', n: 1, fail: 0, avgMs: 120 }, { name: 'PreToolUse:Bash', n: 1, fail: 1, avgMs: 40, exitCode: 1 },
      { name: 'UserPromptSubmit', n: 1, fail: 1, avgMs: 30000, timedOut: 1, timeoutMs: 30000, command: expect.stringMatching(/^~\/\.config\/term\/status /) }]);
    expect(JSON.stringify(r.hooks)).not.toContain('sk-ant-api03');
    expect(r.agentTypes).toEqual(['Explore', 'Plan']);
    expect(r.plugins).toEqual([{ name: 'superpowers@official', version: '7.0.2', enabled: true }]);
    expect(r.effort).toEqual([['medium', 1]]);
    expect(JSON.stringify(r)).not.toContain('SECRET');
  });

  it('an extra model is named with its version ("Fable 5.2 (1M)", not "Fable (1M)")', () => {
    expect(extraModelLabel({ id: 'claude-fable-5-2', label: 'Fable', description: 'Fable 5.2 · Most capable', longContext: true })).toBe('Fable 5.2 (1M)');
    expect(extraModelLabel({ id: 'claude-opus-5-5[1m]', label: 'Opus 5.5', description: 'long context', longContext: true })).toBe('Opus 5.5 (1M)');
    expect(extraModelLabel({ id: 'x', label: 'Custom', description: 'Something else · fast', longContext: false })).toBe('Custom');
  });
  it('account exposes only plan fields', () => {
    const { root, cj } = fixture();
    const a = readAccount(cj, root);
    expect(a.plan).toEqual({ tier: 'default_claude_max_5x', seat: 'team_tier_1', since: '2026-04-15T11:57:49Z' });
    expect(a.extraModels).toEqual([{ id: 'claude-fable-5-2', label: 'Fable', description: 'Fable 5.2 · Most capable', longContext: true }]);
    expect(a.lifetime).toMatchObject({ totalSessions: 56, totalMessages: 32846 });
    const s = JSON.stringify(a);
    expect(s).not.toContain('me@example.com');
    expect(s).not.toContain('org-secret');
  });

  it('servers that only expose authenticate tools are "needs auth", not connected', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tk2-'));
    const p = path.join(root, 'projects', '-w'); fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, 'S.jsonl'), L({ type: 'attachment', timestamp: iso(1000), attachment: { type: 'deferred_tools_delta', addedNames: "['mcp__plugin_slack_slack__authenticate', 'mcp__plugin_slack_slack__complete_authentication', 'mcp__jenkins__getJob']" } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    expect(r.mcp.find(m => m.name === 'plugin_slack_slack')!.status).toBe('available');
    expect(r.mcp.find(m => m.name === 'jenkins')!.status).toBe('connected');
  });

  it('"needs auth" only for a server that was connected or called before; never-connected ones are "available"', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tk4-'));
    const p = path.join(root, 'projects', '-w'); fs.mkdirSync(p, { recursive: true });
    const auth = (srv: string) => `'mcp__${srv}__authenticate', 'mcp__${srv}__complete_authentication'`;
    fs.writeFileSync(path.join(p, 'S1.jsonl'),
      // linear was connected earlier, notion was called earlier, gmail never connected
      L({ type: 'attachment', timestamp: iso(9000), attachment: { type: 'deferred_tools_delta', addedNames: "['mcp__claude_ai_Linear__list_issues']" } }) +
      L({ type: 'assistant', timestamp: iso(8000), message: { content: [{ type: 'tool_use', id: 'n1', name: 'mcp__claude_ai_Notion__search', input: {} }] } }) +
      L({ type: 'attachment', timestamp: iso(1000), attachment: { type: 'deferred_tools_delta', addedNames: `[${auth('claude_ai_Linear')}, ${auth('claude_ai_Notion')}, ${auth('claude_ai_Gmail')}]` } }));
    // a later session in another file may list it first: order of files must not matter
    fs.writeFileSync(path.join(p, 'S0.jsonl'), L({ type: 'attachment', timestamp: iso(500), attachment: { type: 'deferred_tools_delta', addedNames: `[${auth('claude_ai_Gmail')}]` } }));
    const cj = path.join(root, '.claude.json');
    fs.writeFileSync(cj, JSON.stringify({ mcpNeedsAuthNoticed: ['claude.ai Linear', 'claude.ai Box'] }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: cj, days: 30, now: NOW });
    const st = (n: string) => r.mcp.find(m => m.name === n)!.status;
    expect(st('claude_ai_Linear')).toBe('needs auth');
    expect(st('claude_ai_Notion')).toBe('needs auth');
    expect(st('claude_ai_Gmail')).toBe('available');
    expect(st('claude_ai_Box')).toBe('available');
    // real problems sort before the long tail of available connectors
    const idx = (n: string) => r.mcp.findIndex(m => m.name === n);
    expect(idx('claude_ai_Linear')).toBeLessThan(idx('claude_ai_Gmail'));
  });

  it('collects each server\'s tools (with call counts), instructions, and skill descriptions; connected first', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tk3-'));
    const p = path.join(root, 'projects', '-w'); fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, 'S.jsonl'),
      L({ type: 'attachment', timestamp: iso(5000), attachment: { type: 'deferred_tools_delta', addedNames: "['mcp__jenkins__getJob', 'mcp__jenkins__getBuildLog', 'mcp__plugin_x_y__authenticate']" } }) +
      L({ type: 'attachment', timestamp: iso(5000), attachment: { type: 'mcp_instructions_delta', addedNames: ['jenkins'], addedBlocks: "['## jenkins\\nUse these tools to inspect Jenkins builds and logs.']" } }) +
      L({ type: 'attachment', timestamp: iso(5000), attachment: { type: 'skill_listing', names: "['dataviz']", content: '- dataviz: Use this skill whenever you are about to create ANY chart.\n- other: x' } }) +
      L({ type: 'assistant', timestamp: iso(3000), message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__jenkins__getJob', input: {} }] } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    expect(r.mcp[0].name).toBe('jenkins');
    const j = r.mcp.find(m => m.name === 'jenkins')!;
    expect(j.tools).toEqual([{ name: 'getJob', calls: 1 }, { name: 'getBuildLog', calls: 0 }]);
    expect(j.instructions).toContain('inspect Jenkins builds');
    expect(r.skillInfo.dataviz).toContain('create ANY chart');
  });
  it('a later "pending" start-up state never hides a real status; effort / speed count each request once', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tk2-'));
    const p = path.join(root, 'projects', '-w'); fs.mkdirSync(p, { recursive: true });
    const a = (id: string, ms: number, text: string) => L({ type: 'assistant', requestId: 'r-' + id, timestamp: iso(ms), effort: 'high', message: { id, model: 'claude-opus-5-5', usage: { speed: 'standard' }, content: [{ type: 'text', text }] } });
    fs.writeFileSync(path.join(p, 'S1.jsonl'),
      L({ type: 'attachment', timestamp: iso(5000), attachment: { type: 'deferred_tools_delta', addedNames: "['mcp__claude_ai_Atlassian__search']" } }) +
      a('m1', 4000, 'part one') + a('m1', 4000, 'part two') + a('m2', 3000, 'other'));
    fs.writeFileSync(path.join(p, 'S2.jsonl'), L({ type: 'attachment', timestamp: iso(1000), attachment: { type: 'deferred_tools_delta', pendingMcpServers: "['claude.ai Atlassian']" } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none.json'), days: 30, now: NOW });
    expect(r.mcp.find(m => m.name === 'claude_ai_Atlassian')!.status).toBe('connected');
    expect(r.effort).toEqual([['high', 2]]);
    expect(r.speed).toEqual([['standard', 2]]);
  });
});


describe('toolkit QA round 3', () => {
  const mk = (tag: string) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tkq-' + tag)); const p = path.join(root, 'projects', '-w'); fs.mkdirSync(p, { recursive: true }); return { root, p }; };
  const use = (id: string, ms: number, name: string) => L({ type: 'assistant', timestamp: iso(ms), message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
  const res = (id: string, ms: number, extra: object = {}, is_error = false, content = 'ok') => L({ type: 'user', timestamp: iso(ms), ...extra, message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content }] } });

  it('a permission denial is not a server error; it is counted as denied', async () => {
    const { root, p } = mk('d');
    fs.writeFileSync(path.join(p, 'S.jsonl'),
      use('a', 9000, 'mcp__jira__search') + res('a', 8000, { permissionDecision: { decision: 'reject', source: 'config', reasonType: 'classifier' }, toolDenialKind: 'automode-blocked' }, true, 'Permission to use mcp__jira__search has been denied.') +
      use('b', 7000, 'mcp__jira__search') + res('b', 6000, {}, true, "The user doesn't want to proceed with this tool use.") +
      use('c', 5000, 'mcp__jira__search') + res('c', 4000, { permissionDecision: { decision: 'accept', source: 'config' } }, true, '{"error":true,"message":"JQL failed"}'));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    expect(r.mcp.find(m => m.name === 'jira')).toMatchObject({ calls: 3, errors: 1, denied: 2 });
  });

  it('p50 latency leaves out calls that waited for your approval', async () => {
    const { root, p } = mk('l');
    fs.writeFileSync(path.join(p, 'S.jsonl'),
      use('a', 100_000, 'mcp__jira__get') + res('a', 99_000, { permissionDecision: { decision: 'accept', source: 'config', reasonType: 'rule' } }) +
      use('b', 90_000, 'mcp__jira__get') + res('b', 88_000, { permissionDecision: { decision: 'accept', source: 'config' } }) +
      use('c', 80_000, 'mcp__jira__get') + res('c', 20_000, { permissionDecision: { decision: 'accept', source: 'user_temporary' } }) +
      use('d', 15_000, 'mcp__jira__get') + res('d', 5_000, { permissionDecision: { decision: 'accept', source: 'user_permanent' } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    const j = r.mcp.find(m => m.name === 'jira')!;
    expect(j.p50ms).toBe(2000);
    // when every call waited for you there is no clean sample: no number rather than a misleading one
    const { root: r2, p: p2 } = mk('l2');
    fs.writeFileSync(path.join(p2, 'S.jsonl'), use('a', 80_000, 'mcp__jira__get') + res('a', 20_000, { permissionDecision: { decision: 'accept', source: 'user_temporary' } }));
    expect((await scanToolkit({ claudeDir: r2, claudeJson: path.join(r2, 'none'), days: 30, now: NOW })).mcp[0].p50ms).toBeNull();
  });

  it('a failure from an older session that later session starts no longer report is "configured" (not loaded), with the last error kept', async () => {
    const { root, p } = mk('f');
    const delta = (ms: number, failed: unknown, added = "['mcp__jenkins__getJob']") => L({ type: 'attachment', timestamp: iso(ms), attachment: { type: 'deferred_tools_delta', addedNames: added, failedMcpServers: failed, pendingMcpServers: [] } });
    fs.writeFileSync(path.join(p, 'OLD.jsonl'), delta(9 * DAY_MS, [{ name: 'plugin:design:asana', error: 'Incompatible auth server: does not support dynamic client registration' }, { name: 'gh', errorCode: 'ENOTFOUND', error: 'getaddrinfo ENOTFOUND gh.example?token=sk-abcdefghijklmnopqrstuvwx' }]));
    // a later session start in the same project: asana is not mentioned at all; gh fails again
    fs.writeFileSync(path.join(p, 'NEW.jsonl'), delta(DAY_MS, []) + delta(DAY_MS - 1000, [{ name: 'gh', errorCode: 'ENOTFOUND', error: 'getaddrinfo ENOTFOUND gh.example' }]));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    const asana = r.mcp.find(m => m.name === 'plugin_design_asana')!;
    expect(asana.status).toBe('configured');
    expect(asana.statusError).toMatch(/Incompatible auth server/);
    const gh = r.mcp.find(m => m.name === 'gh')!;
    expect(gh.status).toBe('failed');
    expect(gh.statusError).toBe('ENOTFOUND: getaddrinfo ENOTFOUND gh.example');
    expect(JSON.stringify(r)).not.toContain('sk-abcdefghij');
    expect(r.mcp.find(m => m.name === 'jenkins')!.status).toBe('connected');
    // once it connects again, the old error no longer explains anything
    fs.appendFileSync(path.join(p, 'NEW.jsonl'), delta(DAY_MS - 2000, [], "['mcp__gh__search']"));
    const r2 = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    expect(r2.mcp.find(m => m.name === 'gh')).toMatchObject({ status: 'connected' });
    expect(r2.mcp.find(m => m.name === 'gh')!.statusError).toBeUndefined();
  });

  it('plugins: installed and synced, each with enabled from settings.json (names only); hook events configured', async () => {
    const { root } = mk('p');
    fs.mkdirSync(path.join(root, 'plugins', 'synced', 'org1', 'uuid-1', '.claude-plugin'), { recursive: true });
    fs.mkdirSync(path.join(root, 'plugins', 'synced', 'org1', 'cowork', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugins', 'synced', 'org1', 'uuid-1', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'design', version: '1.2.0' }));
    fs.writeFileSync(path.join(root, 'plugins', 'synced', 'org1', 'cowork', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'cowork', version: '0.2.2' }));
    fs.writeFileSync(path.join(root, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'superpowers@official': [{ scope: 'user', version: '7.0.2', installedAt: '2026-11-20T10:00:00.000Z', installPath: '/Users/me/secret' }], 'code-review@official': [{ scope: 'user', version: '1.0.1' }] } }));
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({
      enabledPlugins: { 'superpowers@official': true, 'code-review@official': false, 'cowork@synced': false },
      hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'echo SECRET_TOKEN' }] }], SessionStart: [{ hooks: [] }] },
      env: { API_KEY: 'SECRET_ENV' },
    }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    expect(r.plugins).toEqual([
      { name: 'superpowers@official', version: '7.0.2', enabled: true, installedAt: Date.parse('2026-11-20T10:00:00.000Z') },
      { name: 'design@synced', version: '1.2.0', enabled: true },
      { name: 'code-review@official', version: '1.0.1', enabled: false },
      { name: 'cowork@synced', version: '0.2.2', enabled: false },
    ]);
    expect(r.hooksConfigured).toEqual(['PreToolUse', 'SessionStart']);
    expect(r.hooksOwn).toBe(1); // one handler of yours; an empty event is none
    const s = JSON.stringify(r);
    expect(s).not.toContain('SECRET');
  });

  it('account lifetime stats say how fresh they are (stats-cache lastComputedDate)', () => {
    const { root } = mk('a');
    fs.writeFileSync(path.join(root, 'stats-cache.json'), JSON.stringify({ totalSessions: 3, totalMessages: 9, lastComputedDate: '2026-11-29', hourCounts: { 9: 3 } }));
    expect(readAccount(path.join(root, 'none'), root, '').lifetime).toMatchObject({ totalSessions: 3, asOf: '2026-11-29' });
  });
});
const DAY_MS = 86_400_000;

describe('failedList', () => {
  it('reads names and errors from JSON arrays and python-style strings (never field names as servers)', () => {
    expect(failedList("['jenkins']")).toEqual([{ name: 'jenkins', error: null }]);
    expect(failedList("[{'name': 'jenkins', 'errorCode': 'ENOTFOUND', 'error': 'getaddrinfo ENOTFOUND host'}]")).toEqual([{ name: 'jenkins', error: 'ENOTFOUND: getaddrinfo ENOTFOUND host' }]);
    expect(failedList([{ name: 'ide', error: 'Connection closed' }])).toEqual([{ name: 'ide', error: 'Connection closed' }]);
  });
});

describe('toolkit QA round 4', () => {
  const mk = (tag: string) => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'av-tk4q-' + tag)); const p = path.join(root, 'projects', '-w'); fs.mkdirSync(p, { recursive: true }); return { root, p }; };
  const none = (root: string) => path.join(root, 'none');
  const delta = (ms: number, o: object, extra: object = {}) => L({ type: 'attachment', timestamp: iso(ms), ...extra, attachment: { type: 'deferred_tools_delta', ...o } });

  it('a resumed / forked session repeats the old lines: calls, errors, skills and hook runs are counted once', async () => {
    const { root, p } = mk('dup');
    const old = L({ type: 'attachment', uuid: 'f1', timestamp: iso(9500), attachment: { type: 'deferred_tools_delta', failedMcpServers: "['gh']" } }) +
      L({ type: 'attachment', uuid: 'h1', timestamp: iso(9000), attachment: { type: 'hook_success', hookName: 'SessionStart:startup', exitCode: 0, durationMs: 100 } }) +
      L({ type: 'assistant', uuid: 'a1', timestamp: iso(8000), message: { content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__jira__search', input: {} }, { type: 'tool_use', id: 'tu2', name: 'Skill', input: { skill: 'dataviz' } }] } }) +
      L({ type: 'user', uuid: 'u1', timestamp: iso(7000), message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: 'boom' }] } });
    fs.writeFileSync(path.join(p, 'OLD.jsonl'), old);
    // the continuation copies the history, then makes one new call
    fs.writeFileSync(path.join(p, 'NEW.jsonl'), old + L({ type: 'assistant', uuid: 'a2', timestamp: iso(5000), message: { content: [{ type: 'tool_use', id: 'tu3', name: 'mcp__jira__search', input: {} }] } }));
    fs.utimesSync(path.join(p, 'OLD.jsonl'), new Date(NOW - 60_000), new Date(NOW - 60_000));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    expect(r.mcp.find(m => m.name === 'jira')).toMatchObject({ calls: 2, errors: 1, sessions: 2 });
    expect(r.mcp.find(m => m.name === 'jira')!.tools).toEqual([{ name: 'search', calls: 2 }]);
    expect(r.skillsUsed).toEqual([expect.objectContaining({ name: 'dataviz', n: 1 })]);
    expect(r.hooks).toEqual([{ name: 'SessionStart:startup', n: 1, fail: 0, avgMs: 100 }]);
    expect(r.mcp.find(m => m.name === 'gh')!.failures!.map(f => f.sessionId)).toEqual(['OLD']);
  });

  it('a skill you typed as /name counts as used (only names in the skill list); aliases do not hide a description', async () => {
    const { root, p } = mk('slash');
    fs.writeFileSync(path.join(p, 'S.jsonl'),
      L({ type: 'attachment', timestamp: iso(9000), attachment: { type: 'skill_listing', names: "['ship-local', 'dataviz']", content: '- ship-local (ship): Commit and push.\n- dataviz: Charts.' } }) +
      L({ type: 'user', uuid: 'c1', timestamp: iso(8000), message: { role: 'user', content: '<command-message>ship-local</command-message>\n<command-name>/ship-local</command-name>' } }) +
      L({ type: 'user', uuid: 'c2', timestamp: iso(7000), message: { role: 'user', content: '<command-name>/mcp</command-name>' } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    expect(r.skillsUsed).toEqual([{ name: 'ship-local', n: 1, sessions: 1, last: NOW - 8000 }]);
    expect(r.skillInfo['ship-local']).toBe('Commit and push.');
  });

  it('a long skill description is cut at a word, with an ellipsis', async () => {
    const { root, p } = mk('longdesc');
    const long = 'Analyze meeting notes to find action items and create tasks for assigned work, '.repeat(6).trim();
    fs.writeFileSync(path.join(p, 'S.jsonl'), L({ type: 'attachment', timestamp: iso(9000), attachment: { type: 'skill_listing', names: "['notes']", content: `- notes: ${long}` } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    const d = r.skillInfo.notes;
    expect(d.length).toBeLessThanOrEqual(301);
    expect(d.endsWith('…')).toBe(true);
    expect(long.startsWith(d.slice(0, -1))).toBe(true);
    expect(long[d.length - 1]).toBe(' ');
  });

  it('speed is counted for requests without an effort field too', async () => {
    const { root, p } = mk('speed');
    fs.writeFileSync(path.join(p, 'S.jsonl'),
      L({ type: 'assistant', requestId: 'r1', timestamp: iso(4000), effort: 'high', message: { id: 'm1', usage: { speed: 'standard' }, content: [{ type: 'text', text: 'a' }] } }) +
      L({ type: 'assistant', requestId: 'r2', timestamp: iso(3000), message: { id: 'm2', model: 'claude-haiku-5-5', usage: { speed: 'standard' }, content: [{ type: 'text', text: 'b' }] } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    expect(r.speed).toEqual([['standard', 2]]);
    expect(r.effort).toEqual([['high', 1]]);
  });

  it('a server that failed then recovered is connected; the sessions where it failed are listed (project, session, error)', async () => {
    const { root, p } = mk('rec');
    fs.writeFileSync(path.join(p, 'A.jsonl'), delta(3 * DAY_MS, { failedMcpServers: [{ name: 'jenkins', error: 'Connection closed' }] }, { cwd: '/Users/me/repo-a', sessionId: 'A' }));
    fs.writeFileSync(path.join(p, 'B.jsonl'), delta(2 * DAY_MS, { failedMcpServers: [{ name: 'jenkins', errorCode: 'ETIMEDOUT', error: 'timeout' }] }, { cwd: '/Users/me/repo-b' }));
    fs.writeFileSync(path.join(p, 'C.jsonl'), delta(DAY_MS, { addedNames: "['mcp__jenkins__getJob']" }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    const j = r.mcp.find(m => m.name === 'jenkins')!;
    expect(j.status).toBe('connected');
    expect(j.statusError).toBeUndefined();
    expect(j.failures).toEqual([
      { sessionId: 'B', project: 'repo-b', at: NOW - 2 * DAY_MS, error: 'ETIMEDOUT: timeout' },
      { sessionId: 'A', project: 'repo-a', at: NOW - 3 * DAY_MS, error: 'Connection closed' },
    ]);
    // still failing: the latest failure explains the status
    fs.writeFileSync(path.join(p, 'D.jsonl'), delta(1000, { failedMcpServers: "['jenkins']" }, { cwd: '/x/repo-d' }));
    const r2 = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    expect(r2.mcp.find(m => m.name === 'jenkins')).toMatchObject({ status: 'failed' });
    expect(r2.mcp.find(m => m.name === 'jenkins')!.failures![0]).toMatchObject({ sessionId: 'D', project: 'repo-d' });
  });

  it('connected in one session and failing in another at about the same time: connected (it works there), the failing session listed', async () => {
    const { root, p } = mk('split');
    // your terminal session reconnected it half an hour ago; a session started earlier with an old token keeps failing at each start
    fs.writeFileSync(path.join(p, 'U.jsonl'), delta(30 * 60_000, { addedNames: "['mcp__acme-logs__query']" }, { sessionId: 'U' }));
    fs.writeFileSync(path.join(p, 'M.jsonl'), delta(60_000, { failedMcpServers: [{ name: 'acme-logs', error: 'HTTP 403' }] }, { cwd: '/x/dash', sessionId: 'M' }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    const l = r.mcp.find(m => m.name === 'acme-logs')!;
    expect(l.status).toBe('connected');
    expect(l.failures?.[0]).toMatchObject({ sessionId: 'M', project: 'dash' });
  });

  it('failures keep at most 5 sessions, one entry per session (the latest)', async () => {
    const { root, p } = mk('many');
    for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(p, `S${i}.jsonl`), delta((i + 1) * 60_000, { failedMcpServers: "['gh']" }) + delta((i + 1) * 60_000 - 1000, { failedMcpServers: "['gh']" }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    const f = r.mcp.find(m => m.name === 'gh')!.failures!;
    expect(f.map(x => x.sessionId)).toEqual(['S0', 'S1', 'S2', 'S3', 'S4']);
  });

  it('no MCP at all: empty lists, no crash; 60 servers: all reported, each once', async () => {
    const { root } = mk('empty');
    const r = await scanToolkit({ claudeDir: root, claudeJson: none(root), days: 30, now: NOW });
    expect(r.mcp).toEqual([]);
    expect(r.skillsUsed).toEqual([]);
    expect(r.plugins).toEqual([]);
    const { root: r2, p } = mk('sixty');
    const names = Array.from({ length: 60 }, (_, i) => `srv${String(i).padStart(2, '0')}`);
    fs.writeFileSync(path.join(p, 'S.jsonl'), delta(5000, { addedNames: names.map(n => `mcp__${n}__go`) }));
    const cj = path.join(r2, '.claude.json');
    fs.writeFileSync(cj, JSON.stringify({ mcpServers: Object.fromEntries(names.map(n => [n, { type: 'http', url: 'https://x' }])) }));
    const rr = await scanToolkit({ claudeDir: r2, claudeJson: cj, days: 30, now: NOW });
    expect(rr.mcp).toHaveLength(60);
    expect(new Set(rr.mcp.map(m => m.name)).size).toBe(60);
    expect(rr.mcp.every(m => m.status === 'connected' && m.source === 'user')).toBe(true);
  });

  it('empty or partial stats-cache: no lifetime numbers made up', () => {
    const { root } = mk('sc');
    fs.writeFileSync(path.join(root, 'stats-cache.json'), '{}');
    expect(readAccount(none(root), root, '')).toMatchObject({ lifetime: null, hourCounts: {} });
    fs.writeFileSync(path.join(root, 'stats-cache.json'), '');
    expect(readAccount(none(root), root, '')).toMatchObject({ lifetime: null, hourCounts: {} });
    fs.writeFileSync(path.join(root, 'stats-cache.json'), JSON.stringify({ totalSessions: 2, hourCounts: { 9: 'x', 10: 2 } }));
    expect(readAccount(none(root), root, '')).toMatchObject({ lifetime: { totalSessions: 2, totalMessages: null }, hourCounts: { 10: 2 } });
  });

  it("your own skills are the folders in ~/.claude/skills with a SKILL.md (not synced ones); Agent Monitor's own hooks are not yours", async () => {
    const { root } = mk('own');
    for (const d of ['mine', 'synced/org/theirs']) { fs.mkdirSync(path.join(root, 'skills', d), { recursive: true }); fs.writeFileSync(path.join(root, 'skills', d, 'SKILL.md'), '---\nname: x\n---'); }
    fs.mkdirSync(path.join(root, 'skills', 'empty'), { recursive: true });
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ hooks: {
      PreCompact: [{ hooks: [{ type: 'command', command: 'sh ~/.agents-view/agents-view-hook.sh' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'afplay done.aiff' }, { type: 'command', command: '/x/agents-view-hook.sh stop' }] }],
    } }));
    const r = await scanToolkit({ claudeDir: root, claudeJson: path.join(root, 'none'), days: 30, now: NOW });
    expect(r.skillsOwn).toEqual(['mine']);
    expect(r.hooksOwn).toBe(1);
  });
});
