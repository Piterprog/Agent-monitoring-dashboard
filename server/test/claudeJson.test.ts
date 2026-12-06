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

  it('usage credits from Claude Code\'s own /usage cache: on or off (and why), how much is used, a free grant — never the org ids the caches are keyed by', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-cj-'));
    const f = path.join(dir, '.claude.json');
    const ORG = '7be4d8da-f3c2-4a3f-8ce7-bcc71280ad69', ACC = '18795a06-053b-4a84-b55c-36b5ea2238d6';
    fs.writeFileSync(f, JSON.stringify({
      oauthAccount: { organizationUuid: ORG },
      cachedExtraUsageDisabledReason: 'org_level_disabled',
      overageCreditGrantCache: { [ACC]: { info: { available: false, eligible: false, granted: false, amount_minor_units: null, currency: null }, timestamp: 1 },
        [ORG]: { info: { available: true, eligible: true, granted: false, amount_minor_units: 5000, currency: 'USD' }, timestamp: 2 } },
      cachedUsageUtilization: { fetchedAtMs: 1796538575175, accountUuid: ACC, utilization: {
        extra_usage: { is_enabled: true, monthly_limit: 10000, used_credits: 1250, utilization: 12.5, currency: 'USD', decimal_places: 2, disabled_reason: null, user_disabled: false, spend_limit_reached: false, credits_can_pay: 'yes' },
        spend: { used: { amount_minor: 1250, currency: 'USD', exponent: 2 }, limit: { amount_minor: 10000, currency: 'USD', exponent: 2 }, enabled: true, balance: { amount_minor: 4000, currency: 'USD', exponent: 2 }, auto_reload: { enabled: true }, disclaimer: 'Usage credits cover you …' },
        promo_credits: null,
      } },
    }));
    const c = readClaudeJson(f, undefined)!.credits!;
    expect(c).toEqual({
      fetchedAt: 1796538575175,
      extraUsage: { enabled: true, userDisabled: false, spendLimitReached: false, monthlyLimit: 100, used: 12.5, currency: 'USD' },
      balance: { amount: 40, currency: 'USD' }, autoReload: true,
      grant: { available: true, eligible: true, granted: false, amount: 50, currency: 'USD' },
    });
    expect(JSON.stringify(c)).not.toContain(ORG);
    expect(JSON.stringify(c)).not.toContain(ACC);
    // off: the reason Claude Code gives (your organization turned it off), nothing made up
    fs.writeFileSync(f, JSON.stringify({ cachedExtraUsageDisabledReason: 'org_level_disabled', cachedUsageUtilization: { fetchedAtMs: 5, utilization: { extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, disabled_reason: null, user_disabled: false } } } }));
    expect(readClaudeJson(f, undefined)!.credits).toEqual({ fetchedAt: 5, extraUsage: { enabled: false, disabledReason: 'org_level_disabled', userDisabled: false } });
    // nothing cached yet: no credits at all
    fs.writeFileSync(f, JSON.stringify({}));
    expect(readClaudeJson(f, undefined)!.credits).toBeUndefined();
  });
});
