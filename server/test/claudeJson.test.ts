import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readClaudeJson } from '../src/ingest/claudeJson.js';
import { readAccount } from '../src/ingest/account.js';

describe('readClaudeJson', () => {
  it('keeps a sanitized last-good copy and falls back to it when the file vanishes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-cj-'));
    const f = path.join(dir, '.claude.json'), cache = path.join(dir, 'data', 'cj.json');
    fs.writeFileSync(f, JSON.stringify({
      oauthAccount: { emailAddress: 'me@x.com', organizationUuid: 'org-1', userRateLimitTier: 'default_claude_max_5x', seatTier: 'team_tier_1', subscriptionCreatedAt: '2026-04-15' },
      additionalModelCostsCache: { 'claude-opus-5-5': { inputTokens: 4, outputTokens: 20 } },
      additionalModelOptionsCache: [{ value: 'claude-fable-5-2[1m]', label: 'Fable' }],
      mcpServers: { jenkins: { type: 'http', url: 'https://j?token=SECRET', headers: { Authorization: 'SECRET' } }, d: { command: 'npx', env: { K: 'SECRET' } } },
      projects: { '/w/p': { mcpServers: { x: { type: 'sse', url: 'https://SECRET' } }, history: ['SECRET prompt'] } },
      mcpNeedsAuthNoticed: ['plugin:a:b'],
    }));
    const a = readClaudeJson(f, cache)!;
    expect(a.oauthAccount).toEqual({ userRateLimitTier: 'default_claude_max_5x', seatTier: 'team_tier_1', subscriptionCreatedAt: '2026-04-15' });
    expect(a.mcpServers).toEqual({ jenkins: { type: 'http' }, d: { type: 'stdio' } });
    expect(JSON.stringify(a)).not.toContain('SECRET');
    expect(fs.readFileSync(cache, 'utf8')).not.toContain('SECRET');
    expect(fs.readFileSync(cache, 'utf8')).not.toContain('me@x.com');
    fs.unlinkSync(f);
    expect(readClaudeJson(f, cache)!.oauthAccount!.userRateLimitTier).toBe('default_claude_max_5x');
    expect(readAccount(f, dir, cache).plan?.tier).toBe('default_claude_max_5x');
  });
});
