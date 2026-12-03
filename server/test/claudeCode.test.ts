import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseChangelog, installedClaudeCode, createClaudeCodeChecker, CHANGELOG_URL } from '../src/update/claudeCode.js';

const NOW = 1_800_000_000_000;
const MD = `# Changelog

## 2.1.336

- Added search to the command lists in \`/help\`
- Fixed a freeze when an edit changed thousands of lines

## 2.1.335

- Added a line that says when automatic compaction gives up

## 2.1.334

- Fixed subagents waiting 30 seconds
## 2.1.333
- Older
`;

describe('parseChangelog', () => {
  it('reads versions newest first, each with its notes', () => {
    const r = parseChangelog(MD, 10);
    expect(r.map(x => x.version)).toEqual(['2.1.336', '2.1.335', '2.1.334', '2.1.333']);
    expect(r[0]!.notes).toEqual(['Added search to the command lists in `/help`', 'Fixed a freeze when an edit changed thousands of lines']);
  });
  it('keeps at most `max` versions, skips headings that are not x.y.z and a cut-off last section', () => {
    expect(parseChangelog(MD, 2).map(x => x.version)).toEqual(['2.1.336', '2.1.335']);
    expect(parseChangelog('## Unreleased\n- a\n## 1.0.0\n- b', 5).map(x => x.version)).toEqual(['1.0.0']);
    expect(parseChangelog('garbage', 5)).toEqual([]);
  });
});

describe('installedClaudeCode', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
  it('the version in the newest transcript line of the newest transcript', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
    const p = path.join(dir, 'projects', '-w-app');
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, 'old.jsonl'), JSON.stringify({ version: '2.0.1' }) + '\n');
    fs.utimesSync(path.join(p, 'old.jsonl'), new Date(Date.now() - 1e6), new Date(Date.now() - 1e6));
    fs.writeFileSync(path.join(p, 'new.jsonl'), [{ version: '2.1.300', type: 'user' }, { version: '2.1.301', type: 'assistant' }, { type: 'summary' }].map(x => JSON.stringify(x)).join('\n') + '\n');
    expect(installedClaudeCode(dir)).toBe('2.1.301');
  });
  it('null when there is no transcript', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
    expect(installedClaudeCode(dir)).toBeNull();
  });
});

function stub(body: string, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(body, { status }); }) as unknown as typeof fetch;
  return { f, calls };
}

describe('createClaudeCodeChecker', () => {
  it('nothing leaves the machine while the check is off', async () => {
    const { f, calls } = stub(MD);
    const c = createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => false, installed: () => '2.1.334' });
    const s = await c.check();
    expect(calls).toEqual([]);
    expect(s).toMatchObject({ enabled: false, installed: '2.1.334', latest: null, releases: [] });
  });
  it('one GET of the top of the official changelog: generic User-Agent, a Range, nothing about the user', async () => {
    const { f, calls } = stub(MD, 206);
    const c = createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => true, installed: () => '2.1.334' });
    const s = await c.check();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(CHANGELOG_URL);
    expect(CHANGELOG_URL).toBe('https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md');
    const h = calls[0]!.init!.headers as Record<string, string>;
    expect(h['User-Agent']).toBe('agent-monitor');
    expect(h.Range).toMatch(/^bytes=0-\d+$/);
    expect(Object.keys(h).sort()).toEqual(['Range', 'User-Agent']);
    expect(s.latest).toBe('2.1.336');
    expect(s.behind).toBe(2);
    expect(s.releases.map(r => r.version)).toEqual(['2.1.336', '2.1.335']);
    expect(s.checkedAt).toBe(NOW);
  });
  it('up to date: the newest release stays as "what is new in yours"', async () => {
    const { f } = stub(MD);
    const s = await createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => true, installed: () => '2.1.336' }).check();
    expect(s.behind).toBe(0);
    expect(s.releases.map(r => r.version)).toEqual(['2.1.336']);
  });
  it('the fetched part of the changelog does not reach your version: "behind" is a lower bound (more: true)', async () => {
    const { f } = stub(MD);
    const s = await createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => true, installed: () => '2.1.300' }).check();
    expect(s.behind).toBe(4);
    expect(s.more).toBe(true);
    const near = await createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => true, installed: () => '2.1.334' }).check();
    expect(near.more).toBe(false);
  });
  it('a failed request keeps the last answer and says why', async () => {
    let ok = true;
    const f = (async () => ok ? new Response(MD) : new Response('no', { status: 503 })) as unknown as typeof fetch;
    const c = createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => true, installed: () => '2.1.334' });
    await c.check(); ok = false;
    const s = await c.check();
    expect(s.latest).toBe('2.1.336');
    expect(s.error).toMatch(/503/);
  });
  it('an unknown installed version: no "behind", the newest release only', async () => {
    const { f } = stub(MD);
    const s = await createClaudeCodeChecker({ fetch: f, now: () => NOW, enabled: () => true, installed: () => null }).check();
    expect(s.behind).toBe(0);
    expect(s.releases.map(r => r.version)).toEqual(['2.1.336']);
  });
});
