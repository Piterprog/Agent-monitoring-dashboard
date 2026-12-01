import { describe, it, expect } from 'vitest';
import { summaryOf, humanTool, statusNote, STATUS_MEANING } from './mcpText';

describe('mcp text helpers', () => {
  it('summary is the first full sentence, never cut mid-word', () => {
    expect(summaryOf('The queries this organization has certified, and results its members share. Certify only when asked.')).toBe('The queries this organization has certified, and results its members share.');
    expect(summaryOf('**IMPORTANT: If the tools are deferred, load them first.** Then go.')).toBe('If the tools are deferred, load them first.');
    const long = 'word '.repeat(80);
    const s = summaryOf(long);
    expect(s.endsWith('…')).toBe(true);
    expect(s.length).toBeLessThanOrEqual(221);
    expect(/\sword…$|word…$/.test(s)).toBe(true);
  });
  it('humanizes tool names', () => {
    expect(humanTool('get_certified_query_source')).toBe('Get certified query source');
    expect(humanTool('searchJiraIssuesUsingJql')).toBe('Search jira issues using jql');
    expect(humanTool('tabs_context_mcp')).toBe('Tabs context');
  });
  it('an available (never connected) server says how to connect it', () => {
    expect(statusNote('available')).toBe("Not connected. Connect it in claude.ai → Settings → Connectors, or remove it if you don't use it.");
    expect(statusNote('connected')).toBeNull();
  });
  it('an available plugin server is not sent to claude.ai connectors (QA4)', () => {
    const n = statusNote('available', 'plugin')!;
    expect(n).not.toMatch(/claude\.ai/);
    expect(n).toMatch(/plugin/);
  });
  it('every status has a plain-words meaning (QA4)', () => {
    for (const s of ['connected', 'failed', 'needs auth', 'available', 'configured', 'pending', 'disconnected']) expect(STATUS_MEANING[s]).toBeTruthy();
  });
});
