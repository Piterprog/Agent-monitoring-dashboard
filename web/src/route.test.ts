import { describe, it, expect } from 'vitest';
import { hashFitsTab, tabFromHash, hashForTab, chatFromHash, hashForChat, learnFromHash } from './route';

describe('tab in the address', () => {
  it('reads the tab from the hash so a refresh stays where you were', () => {
    expect(tabFromHash('#/usage')).toBe('usage');
    expect(tabFromHash('#/toolkit')).toBe('toolkit');
    expect(tabFromHash('#/analysis')).toBe('analysis');
    expect(tabFromHash('#/history')).toBe('history');
    expect(tabFromHash('#/wall')).toBe('graph'); // the Wall was removed: old bookmarks land on the graph
    expect(tabFromHash('#/graph')).toBe('graph');
    expect(tabFromHash('#/chats')).toBe('chats'); // the Chats screen
    expect(tabFromHash('#/scheduled')).toBe('scheduled');
    expect(tabFromHash('#/tips')).toBe('tips');
  });
  it('ignores anything else (empty, the intro, unknown)', () => {
    expect(tabFromHash('')).toBeNull();
    expect(tabFromHash('#/welcome')).toBeNull();
    expect(tabFromHash('#/nope')).toBeNull();
  });
  it('writes the hash for a tab', () => {
    expect(hashForTab('usage')).toBe('#/usage');
    expect(hashForTab('scheduled')).toBe('#/scheduled');
  });
});

describe('standalone chat in the address', () => {
  it('#/chat/<id> names one session; it is not a tab', () => {
    expect(chatFromHash('#/chat/abc-123')).toBe('abc-123');
    expect(chatFromHash('#/chat/a%2Fb')).toBe('a/b');
    expect(tabFromHash('#/chat/abc-123')).toBeNull();
  });
  it('anything else is not a chat', () => {
    expect(chatFromHash('#/chat/')).toBeNull();
    expect(chatFromHash('#/graph')).toBeNull();
    expect(chatFromHash('')).toBeNull();
  });
  it('writes the hash for a chat', () => {
    expect(hashForChat('a/b')).toBe('#/chat/a%2Fb');
  });
});

describe('renamed tabs', () => {
  it('Extensions and Sessions have their own addresses; old #/toolkit and #/history bookmarks still open them', () => {
    expect(hashForTab('toolkit')).toBe('#/extensions');
    expect(hashForTab('history')).toBe('#/sessions');
    expect(tabFromHash('#/extensions')).toBe('toolkit');
    expect(tabFromHash('#/sessions')).toBe('history');
    expect(tabFromHash('#/toolkit')).toBe('toolkit');
    expect(tabFromHash('#/history')).toBe('history');
  });
});

describe('a Library entry in the address', () => {
  it('#/tips/<entry> opens the Tips tab on that entry', () => {
    expect(tabFromHash('#/tips/compact')).toBe('tips');
    expect(learnFromHash('#/tips/compact')).toBe('compact');
    expect(learnFromHash('#/tips')).toBeNull();
    expect(learnFromHash('#/graph')).toBeNull();
    expect(learnFromHash('#/tips/<script>')).toBeNull();
  });
});

describe('hashFitsTab', () => {
  it('a Library entry link stays as it is on the Tips tab (it is not rewritten to #/tips)', () => {
    expect(hashFitsTab('#/tips/clear', 'tips')).toBe(true);
    expect(hashFitsTab('#/tips', 'tips')).toBe(true);
    expect(hashFitsTab('#/tips/clear', 'graph')).toBe(false);
    expect(hashFitsTab('#/wall', 'graph')).toBe(false);
  });
});

describe('Claude Code screen: a link to one section', () => {
  it('#/claude-code/<section>[/<kind>] opens the Claude Code tab', async () => {
    const { tabFromHash } = await import('./route');
    expect(tabFromHash('#/claude-code/mcp')).toBe('config');
    expect(tabFromHash('#/claude-code/defs/skill')).toBe('config');
    expect(tabFromHash('#/config/plugins')).toBe('config');
  });
});
