import { describe, it, expect } from 'vitest';
import { detectPlan, detectSeat, effectivePlan, modelAccess, PLANS, planPrice, planPriceEditable, planWarnsOnLimits, perTokenPlan } from '@av/shared';

describe('detectPlan', () => {
  it('a Team seat wins over the Max tier it carries', () => { expect(detectPlan('default_claude_max_5x', 'team_tier_1')).toBe('team'); });
  it('legacy Max 20× → Ultra (the $200 plan)', () => { expect(detectPlan('default_claude_max_20x', null)).toBe('ultra'); });
  it('Ultra tier', () => { expect(detectPlan('default_claude_ultra', null)).toBe('ultra'); });
  it('Max 5× → Max', () => { expect(detectPlan('default_claude_max_5x', null)).toBe('max'); });
  it('Pro', () => { expect(detectPlan('default_claude_pro', null)).toBe('pro'); expect(detectPlan('claude_pro', null)).toBe('pro'); });
  it('Free', () => { expect(detectPlan('default_claude_free', null)).toBe('free'); });
  it('Enterprise seat, also over a tier', () => { expect(detectPlan(null, 'enterprise_tier_1')).toBe('enterprise'); expect(detectPlan('default_claude_max_5x', 'enterprise')).toBe('enterprise'); });
  it('Team / Enterprise named only in the tier', () => { expect(detectPlan('default_team', null)).toBe('team'); expect(detectPlan('enterprise_usage', null)).toBe('enterprise'); });
  it('case does not matter', () => { expect(detectPlan('DEFAULT_CLAUDE_MAX_20X', 'Team_Premium')).toBe('team'); });
  it('no plan at all, or an unknown tier: an API key', () => { expect(detectPlan(null, null)).toBe('api'); expect(detectPlan('', '')).toBe('api'); expect(detectPlan('something_new', null)).toBe('api'); });
});

describe('detectSeat (what a Team seat costs, from the usage it carries)', () => {
  it('a Team seat with Max usage is Premium ($125 / month); with plain usage Standard ($25)', () => {
    expect(detectSeat('default_claude_max_5x', 'team_tier_1')).toEqual({ seat: 'Premium', priceUsd: 125 });
    expect(detectSeat('default_claude_max_20x', 'team')).toEqual({ seat: 'Premium', priceUsd: 125 });
    expect(detectSeat('default_claude_ai', 'team_tier_1')).toEqual({ seat: 'Standard', priceUsd: 25 });
    expect(detectSeat(null, 'team_tier_1')).toEqual({ seat: 'Standard', priceUsd: 25 });
  });
  it('a seat that names itself wins over the tier', () => {
    expect(detectSeat('default_claude_ai', 'team_premium')).toEqual({ seat: 'Premium', priceUsd: 125 });
    expect(detectSeat('default_claude_max_5x', 'team_standard')).toEqual({ seat: 'Standard', priceUsd: 25 });
  });
  it('not a Team seat: nothing to detect (Enterprise is by contract; other plans have a fixed price)', () => {
    expect(detectSeat('default_claude_max_5x', 'enterprise_tier_1')).toBeNull();
    expect(detectSeat('default_claude_max_5x', null)).toBeNull();
    expect(detectSeat(null, null)).toBeNull();
  });
});

describe('effectivePlan', () => {
  it('the chosen plan wins; null → the detected one', () => {
    expect(effectivePlan('pro', 'team')).toBe('pro');
    expect(effectivePlan(null, 'team')).toBe('team');
    expect(effectivePlan(null, null)).toBe('api');
  });
});

describe('PLANS', () => {
  it('follow the pricing page', () => {
    expect(PLANS.map(p => [p.id, p.label, p.price])).toEqual([['free', 'Free', 0], ['pro', 'Pro', 20], ['proAnnual', 'Pro (annual)', 17], ['max', 'Max', 100], ['ultra', 'Ultra', 200], ['team', 'Team', null], ['enterprise', 'Enterprise', null], ['api', 'API key', null]]);
  });
  it('Team names both seat prices; Enterprise says usage is billed at API rates', () => {
    expect(PLANS.find(p => p.id === 'team')!.note).toMatch(/\$25.*\$125/);
    expect(PLANS.find(p => p.id === 'enterprise')!.note).toMatch(/\$20.*API rates/);
  });
  it('price: the table, or the user\'s only for Team / Enterprise', () => {
    expect(planPrice('max', 999)).toBe(100);
    expect(planPrice('team', 200)).toBe(200);
    expect(planPrice('enterprise', null)).toBeNull();
    expect(planPrice('api', 50)).toBeNull();
    expect(planPrice('free', 5)).toBe(0);
  });
  it('only Team / Enterprise take a typed price', () => {
    expect(PLANS.filter(p => planPriceEditable(p.id)).map(p => p.id)).toEqual(['team', 'enterprise']);
  });
});

describe('per token and limits', () => {
  it('only an API key pays per token', () => { expect(PLANS.filter(p => perTokenPlan(p.id)).map(p => p.id)).toEqual(['api']); });
  it('every subscription warns on limits; an API key never does', () => {
    expect(PLANS.filter(p => planWarnsOnLimits(p.id)).map(p => p.id)).toEqual(['free', 'pro', 'proAnnual', 'max', 'ultra', 'team', 'enterprise']);
  });
});

describe('modelAccess', () => {
  const fams = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
  const row = (plan: Parameters<typeof modelAccess>[0], tier: string | null = null) => fams.map(m => modelAccess(plan, m, tier));
  it('Free: Sonnet and Haiku only', () => { expect(row('free')).toEqual(['none', 'included', 'included', 'none']); });
  it('Pro: Fable only through usage credits', () => { expect(row('pro')).toEqual(['included', 'included', 'included', 'credits']); expect(row('proAnnual')).toEqual(row('pro')); });
  it('Max / Ultra / Enterprise / API key: everything', () => {
    for (const p of ['max', 'ultra', 'enterprise', 'api'] as const) expect(row(p)).toEqual(['included', 'included', 'included', 'included']);
  });
  it('Team: Fable needs a premium seat — a seat that carries a Max tier is one', () => {
    expect(row('team')).toEqual(['included', 'included', 'included', 'premiumSeat']);
    expect(row('team', 'default_claude_max_5x')).toEqual(['included', 'included', 'included', 'included']);
  });
  it('Mythos: verified organisations only — never claimed as included', () => { for (const p of ['free', 'max', 'enterprise', 'api'] as const) expect(modelAccess(p, 'claude-mythos-5-2', null)).toBe('restricted'); });
  it('older and unknown models are not claimed beyond the family', () => {
    expect(modelAccess('free', 'claude-opus-4-8', null)).toBe('none');
    expect(modelAccess('pro', 'claude-sonnet-4-6', null)).toBe('included');
    expect(modelAccess('pro', 'gpt-x', null)).toBe('unknown');
  });
});
