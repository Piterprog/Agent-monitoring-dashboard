import { describe, it, expect } from 'vitest';
import { ago, ktok, usd, tierName, plural, modelLabel, cardTitle, permLabel, stateTime } from './format';

describe('format', () => {
  it('ago', () => { expect(ago(42_000)).toBe('42s'); expect(ago(134_000)).toBe('2m 14s'); expect(ago(3 * 3_600_000)).toBe('3h 0m'); expect(ago(2 * 3_600_000 + 14 * 60_000)).toBe('2h 14m'); expect(ago(3 * 86_400_000)).toBe('3d'); });
  it('ktok', () => { expect(ktok(950)).toBe('950'); expect(ktok(38_200)).toBe('38.2k'); expect(ktok(1_200_000)).toBe('1.2M'); expect(ktok(2_260_000_000)).toBe('2.26B'); });
  it('usd', () => { expect(usd(14.372)).toBe('$14.37'); expect(usd(6598.4)).toBe('$6,598'); expect(usd(0.002)).toBe('<$0.01'); expect(usd(0)).toBe('$0.00'); });
  it('tierName', () => { expect(tierName('default_claude_max_5x')).toBe('Max 5×'); expect(tierName('team_tier_1')).toBe('Team tier 1'); expect(tierName(undefined)).toBe('API key'); });
  it('plural', () => { expect(plural(1, 'agent')).toBe('1 agent'); expect(plural(3, 'agent')).toBe('3 agents'); });
  it('modelLabel turns model ids into short names with a family', () => {
    expect(modelLabel('claude-opus-5-5')).toEqual({ name: 'Opus 5.5', family: 'opus' });
    expect(modelLabel('claude-fable-5-2')).toEqual({ name: 'Fable 5.2', family: 'fable' });
    expect(modelLabel('claude-sonnet-4-6-20260101')).toEqual({ name: 'Sonnet 4.6', family: 'sonnet' });
    expect(modelLabel('claude-haiku-4-5[1m]')).toEqual({ name: 'Haiku 4.5', family: 'haiku' });
    expect(modelLabel('claude-opus-5')).toEqual({ name: 'Opus 5', family: 'opus' });
    expect(modelLabel('some-other')).toEqual({ name: 'some-other', family: 'other' });
  });
  it('modelLabel reads Bedrock and Vertex ids too', () => {
    expect(modelLabel('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toEqual({ name: 'Sonnet 4.5', family: 'sonnet' });
    expect(modelLabel('anthropic.claude-opus-5-5-v1:0')).toEqual({ name: 'Opus 5.5', family: 'opus' });
    expect(modelLabel('claude-haiku-4-5@20251001')).toEqual({ name: 'Haiku 4.5', family: 'haiku' });
    expect(modelLabel('gpt-x')).toEqual({ name: 'gpt-x', family: 'other' });
  });
  it('cardTitle never cuts an emoji in half', () => {
    const t = cardTitle('a'.repeat(63) + '😀 tail of a long title');
    expect(t.endsWith('…')).toBe(true);
    expect(/[\uD800-\uDBFF]…$/.test(t)).toBe(false);
    expect(Array.from(t).length).toBeLessThanOrEqual(65);
  });
  it('cardTitle keeps the full name up to 65 characters', () => {
    expect(cardTitle('agent-view-system-open-source')).toBe('agent-view-system-open-source');
    const long = 'x'.repeat(80);
    expect(cardTitle(long)).toHaveLength(65);
    expect(cardTitle(long).endsWith('…')).toBe(true);
    expect(cardTitle('  spaced  name ')).toBe('spaced name');
  });
  it('permLabel names the permission modes people see in Claude Code', () => {
    expect(permLabel('auto')).toEqual({ text: 'auto mode', tone: 'auto' });
    expect(permLabel('acceptEdits')).toEqual({ text: 'accept edits', tone: 'edits' });
    expect(permLabel('plan')).toEqual({ text: 'plan mode', tone: 'plan' });
    expect(permLabel('bypassPermissions')).toEqual({ text: 'bypass permissions', tone: 'danger' });
    // Claude Code shows the ask-first mode too: "⏸ manual mode on"
    expect(permLabel('default')).toEqual({ text: 'manual mode', tone: 'quiet' });
    expect(permLabel('manual')).toEqual({ text: 'manual mode', tone: 'quiet' });
    expect(permLabel(undefined)).toBeNull();
  });
  it('closed sessions show when they closed (a fixed time), everything else how long it has been', () => {
    const now = new Date(2026, 10, 30, 13, 0).getTime();
    expect(stateTime('closed', new Date(2026, 10, 30, 11, 58).getTime(), now)).toBe('11:58');
    expect(stateTime('closed', new Date(2026, 10, 28, 9, 5).getTime(), now)).toBe('Nov 28');
    expect(stateTime('working', now - 90_000, now)).toBe('1m 30s');
  });
});

import { distinctNames } from './format';
describe('distinctNames', () => {
  it('adds the start time (or a short id) only where names repeat', () => {
    const m = distinctNames([{ id: 'aaaaaaaa1', name: 'x', startedAt: Date.parse('2026-11-30T09:57:00') }, { id: 'bbbbbbbb2', name: 'x' }, { id: 'c', name: 'y' }]);
    expect(m.get('c')).toBe('y');
    expect(m.get('aaaaaaaa1')).toMatch(/^x · Nov 30( 2026)?, 09:57$/);
    expect(m.get('bbbbbbbb2')).toBe('x · #bbbbbb');
  });
});

import { shortPath } from './format';
describe('shortPath', () => {
  it('home folder becomes ~, the rest stays whole', () => {
    expect(shortPath('/Users/alex/work/platform-ops/web-app')).toBe('~/work/platform-ops/web-app');
    expect(shortPath('/home/me/x')).toBe('~/x');
    expect(shortPath('/opt/x')).toBe('/opt/x');
  });
});

import { contextHint, compactNote } from './format';
describe('context hints', () => {
  const base = { contextPct: 50, contextLeftPct: 40 };
  const T = Date.parse('2026-11-30T12:00:00Z');
  it('full: red, says /compact; low: amber with what is left; otherwise nothing', () => {
    expect(contextHint({ ...base, contextPct: 97, contextLevel: 'full', contextLeftPct: 0 }, T)).toMatchObject({ tone: 'full', label: 'ctx full', text: 'Context full · /compact' });
    expect(contextHint({ ...base, contextPct: 95, contextLevel: 'low', contextLeftPct: 2 }, T)).toMatchObject({ tone: 'low', label: 'ctx low', text: 'Context low · 2% left' });
    expect(contextHint(base, T)).toBeNull();
  });
  it('right after a compaction the size is unknown: it says when it was compacted instead of an old %', () => {
    const h = contextHint({ compaction: { at: T - 120_000, trigger: 'auto', pending: true } }, T)!;
    expect(h).toMatchObject({ tone: 'compact', label: 'compacted', value: '2m ago' });
    expect(h.title).toMatch(/auto-compacted/i);
  });
  it('compactNote names auto vs manual and how long ago', () => {
    expect(compactNote({ compaction: { at: T - 30_000, trigger: 'manual' } }, T)).toBe('Compacted just now · /compact');
    expect(compactNote({ compaction: { at: T - 3 * 3_600_000, trigger: 'auto' } }, T)).toBe('Compacted 3h ago · auto');
    expect(compactNote({ compaction: { at: T - 3 * 86_400_000 } }, T)).toBe('Compacted 3d ago');
    expect(compactNote({}, T)).toBeNull();
  });
});

import { humanizeTool, actionLabel, duration, isSyntheticPrompt } from './format';
describe('format — readable actions', () => {
  it('humanizeTool turns camelCase / snake_case MCP tool names into words, keeping product names', () => {
    expect(humanizeTool('addOrEditJiraIssueComment')).toBe('Add or edit Jira issue comment');
    expect(humanizeTool('searchJiraIssuesUsingJql')).toBe('Search Jira issues using JQL');
    expect(humanizeTool('getConfluenceContent')).toBe('Get Confluence content');
    expect(humanizeTool('search_logs')).toBe('Search logs');
    expect(humanizeTool('getAccessibleAtlassianResources')).toBe('Get accessible Atlassian resources');
    expect(humanizeTool('')).toBe('');
  });
  it('actionLabel: MCP server + humanized tool; SubagentHandback reads "handed back"; plain tools keep their target', () => {
    expect(actionLabel({ tool: 'mcp__plugin_atlassian_atlassian__addOrEditJiraIssueComment', target: 'x' })).toBe('Atlassian · Add or edit Jira issue comment');
    expect(actionLabel({ tool: 'SubagentHandback', target: '## Final report: very long text' })).toBe('handed back');
    expect(actionLabel({ tool: 'Bash', target: 'ls' })).toBe('Bash ls');
    expect(actionLabel({ tool: 'Read' })).toBe('Read');
  });
  it('duration keeps the minutes of an hour-long run', () => {
    expect(duration(45_000)).toBe('45s');
    expect(duration(12 * 60_000 + 5000)).toBe('12m');
    expect(duration(119 * 60_000)).toBe('1h 59m');
    expect(duration(3_600_000)).toBe('1h');
    expect(duration(50 * 3_600_000)).toBe('2d 2h');
  });
  it('isSyntheticPrompt spots text Claude Code wrote itself', () => {
    expect(isSyntheticPrompt('This session is being continued from a previous conversation that ran out of context.')).toBe(true);
    expect(isSyntheticPrompt('[Request interrupted by user for tool use]')).toBe(true);
    expect(isSyntheticPrompt('<command-name>/clear</command-name>')).toBe(true);
    expect(isSyntheticPrompt('fix the build')).toBe(false);
  });
});

import { fmtWhen, fmtDay } from './format';
describe('fmtWhen / fmtDay — one date style for the whole app (24-hour)', () => {
  const now = new Date(2026, 10, 30, 18, 0).getTime();
  it('today → time only; this year → "Nov 30, 13:20"; other years → with the year', () => {
    expect(fmtWhen(new Date(2026, 10, 30, 13, 20).getTime(), now)).toBe('13:20');
    expect(fmtWhen(new Date(2026, 10, 30, 0, 5).getTime(), now)).toBe('00:05');
    expect(fmtWhen(new Date(2026, 10, 29, 13, 20).getTime(), now)).toBe('Nov 29, 13:20');
    expect(fmtWhen(new Date(2026, 0, 3, 9, 7).getTime(), now)).toBe('Jan 3, 09:07');
    expect(fmtWhen(new Date(2025, 10, 30, 13, 20).getTime(), now)).toBe('Nov 30 2025, 13:20');
  });
  it('always: the date even for today (headers, tooltips)', () => {
    expect(fmtWhen(new Date(2026, 10, 30, 13, 20).getTime(), now, true)).toBe('Nov 30, 13:20');
  });
  it('fmtDay: date only, year when not this year; a YYYY-MM-DD string is that local day', () => {
    expect(fmtDay(new Date(2026, 10, 28, 9).getTime(), now)).toBe('Nov 28');
    expect(fmtDay(new Date(2025, 3, 15).getTime(), now)).toBe('Apr 15 2025');
    expect(fmtDay('2026-04-15', now)).toBe('Apr 15');
    expect(fmtDay('2026-11-29T23:30:00Z', now)).toBe('Nov 29');
    expect(fmtDay('garbage', now)).toBe('garbage');
  });
});

describe('toolName', () => {
  it('names a tool in words: an MCP id by its server and action, a hand-back plainly, the rest as is', async () => {
    const { toolName } = await import('./format');
    expect(toolName('mcp__plugin_chrome-devtools-mcp_chrome-devtools__take_screenshot')).toBe('Chrome-devtools · Take screenshot');
    expect(toolName('SubagentHandback')).toBe('Sub-agent hand-back');
    expect(toolName('Bash')).toBe('Bash');
  });
});

describe('contextLine', () => {
  it('reads like /context', async () => {
    const { contextLine } = await import('./format');
    expect(contextLine({ contextTokens: 86_200, contextWindow: 400_000, contextLeftPct: 70 })).toBe('86.2k/400k tokens (22%) · Free space 70% · 33k autocompact buffer — as /context shows it');
    expect(contextLine({ contextLeftPct: 70 })).toBeNull();
  });
});
