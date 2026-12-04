import { describe, it, expect } from 'vitest';
import { costVisible, planDisplay, valueLine } from './plan';

// What every screen shows for each plan: one row of the matrix per plan id.
describe('planDisplay: the plan matrix', () => {
  const d = (plan: Parameters<typeof planDisplay>[0]['plan'], price: number | null = null, detected: Parameters<typeof planDisplay>[1] = 'team') => planDisplay({ plan, planPriceUsd: price }, detected);

  it('Free: plan limits, API-equivalent $, no price anywhere', () => {
    expect(d('free')).toMatchObject({ id: 'free', label: 'Free', perToken: false, limits: true, price: null, priceText: null, perSeat: false });
    expect(d('free').cost.short).toBe('API-eq.');
  });
  it('Pro: $20 / month', () => {
    expect(d('pro')).toMatchObject({ label: 'Pro', perToken: false, limits: true, price: 20, priceText: '$20 / month', perSeat: false });
  });
  it('Pro (annual): $17 / month, billed yearly', () => {
    expect(d('proAnnual')).toMatchObject({ label: 'Pro (annual)', price: 17, priceText: '$17 / month · billed yearly', perToken: false });
  });
  it('Max: $100 / month', () => {
    expect(d('max')).toMatchObject({ label: 'Max', price: 100, priceText: '$100 / month', limits: true });
  });
  it('Ultra: $200 / month', () => {
    expect(d('ultra')).toMatchObject({ label: 'Ultra', price: 200, priceText: '$200 / month', limits: true });
  });
  it('Team with a seat price: per seat everywhere', () => {
    expect(d('team', 200)).toMatchObject({ label: 'Team', price: 200, priceText: '$200 / seat / month', perSeat: true, perToken: false, limits: true });
  });
  it('Team without a seat price: no price, still a plan', () => {
    expect(d('team', null)).toMatchObject({ label: 'Team', price: null, priceText: null, perSeat: true, perToken: false, limits: true });
  });
  it('Enterprise with and without a seat price', () => {
    expect(d('enterprise', 60)).toMatchObject({ label: 'Enterprise', priceText: '$60 / seat / month', perSeat: true });
    expect(d('enterprise', null)).toMatchObject({ label: 'Enterprise', priceText: null, limits: true });
  });
  it('API key: real spend, never plan limits, no price', () => {
    const a = d('api');
    expect(a).toMatchObject({ label: 'API key', perToken: true, limits: false, price: null, priceText: null });
    expect(a.cost.short).toBe('spent');
    expect(a.cost.long).toBe('spend');
    expect(a.cost.tip).not.toMatch(/API-equivalent/);
  });
  it('a stray seat price on a public plan is ignored', () => {
    expect(d('max', 999)).toMatchObject({ price: 100, priceText: '$100 / month' });
    expect(d('api', 50)).toMatchObject({ price: null, priceText: null });
  });
  it('no plan chosen: the detected one', () => {
    expect(planDisplay({ plan: null, planPriceUsd: null }, 'max')).toMatchObject({ id: 'max', label: 'Max', perToken: false });
    expect(planDisplay({ plan: null, planPriceUsd: null }, 'api')).toMatchObject({ id: 'api', perToken: true, limits: false });
  });
  it('account still unknown: no label, and $ is never shown as a bill', () => {
    expect(planDisplay({ plan: null, planPriceUsd: null }, null)).toMatchObject({ id: null, label: null, perToken: false, limits: true, priceText: null });
  });
  it('a chosen plan wins over the detected one', () => {
    expect(planDisplay({ plan: 'api', planPriceUsd: null }, 'team').perToken).toBe(true);
    expect(planDisplay({ plan: 'team', planPriceUsd: 200 }, 'api').perToken).toBe(false);
  });
});

describe('valueLine per seat', () => {
  it('a Team / Enterprise price reads per seat, like the plan line', () => {
    expect(valueLine(841, 200, 30, true)).toBe('last 30 days at API prices $841 = 4.2× your plan ($200 / seat / month)');
  });
  it('Free ($0): no line', () => {
    expect(valueLine(841, 0, 30)).toBeNull();
  });
});

describe('valueLine small amounts', () => {
  it('under $10 keeps the cents instead of "$0"', () => {
    expect(valueLine(0.42, 200, 30)).toBe('last 30 days at API prices $0.42 = 0.0× your plan ($200 / month)');
    expect(valueLine(3.456, 200, 1)).toBe('last day at API prices $3.46 vs $7 of your plan');
  });
});

describe('costVisible: $ on a plan only when asked for', () => {
  it('an API key always shows its real spend', () => {
    expect(costVisible('api', { showCost: false })).toBe(true);
    expect(costVisible('api', { showCost: true })).toBe(true);
  });
  it('a plan hides the API-equivalent $ by default, shows it with showCost', () => {
    for (const p of ['team', 'max', 'pro', 'free', 'enterprise'] as const) {
      expect(costVisible(p, { showCost: false })).toBe(false);
      expect(costVisible(p, { showCost: true })).toBe(true);
    }
  });
  it('an unknown account is never shown as a bill: hidden unless asked for', () => {
    expect(costVisible(null, { showCost: false })).toBe(false);
    expect(costVisible(null, {})).toBe(false);
  });
  it('planDisplay carries it', () => {
    expect(planDisplay({ plan: 'team', planPriceUsd: 30 }, null).showCost).toBe(false);
    expect(planDisplay({ plan: 'team', planPriceUsd: 30, showCost: true }, null).showCost).toBe(true);
    expect(planDisplay({ plan: null, planPriceUsd: null }, 'api').showCost).toBe(true);
  });
});

describe('planDisplay: a Team seat detected from the account', () => {
  const premium = { seat: 'Premium' as const, priceUsd: 125 };
  it('no price typed: the detected seat sets it, and the label names the seat', () => {
    expect(planDisplay({ plan: null, planPriceUsd: null }, 'team', premium)).toMatchObject({ label: 'Team · Premium seat', price: 125, priceText: '$125 / seat / month' });
  });
  it('a typed price wins (an annual seat, a discount)', () => {
    expect(planDisplay({ plan: null, planPriceUsd: 100 }, 'team', premium)).toMatchObject({ price: 100 });
  });
  it('a plan picked by hand that is not Team ignores the seat', () => {
    expect(planDisplay({ plan: 'max', planPriceUsd: null }, 'team', premium)).toMatchObject({ label: 'Max', price: 100 });
  });
});
