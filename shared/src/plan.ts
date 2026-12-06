export type PlanId = 'free' | 'pro' | 'proAnnual' | 'max' | 'ultra' | 'team' | 'enterprise' | 'api';

/** Anthropic's plans and monthly prices (claude.com/pricing, 2026-11-30). price null: set per seat / by contract — the user types it. */
export const PLANS: { id: PlanId; label: string; price: number | null; note: string }[] = [
  { id: 'free', label: 'Free', price: 0, note: 'limited usage every 5 hours and every week · no Claude Code' },
  { id: 'pro', label: 'Pro', price: 20, note: 'billed monthly' },
  { id: 'proAnnual', label: 'Pro (annual)', price: 17, note: '$200 billed up front' },
  { id: 'max', label: 'Max', price: 100, note: '5× Pro usage' },
  { id: 'ultra', label: 'Ultra', price: 200, note: 'no 5-hour limit · 10× Pro weekly' },
  { id: 'team', label: 'Team', price: null, note: 'per seat: Standard $25 ($20 annual) · Premium $125 ($100 annual)' },
  { id: 'enterprise', label: 'Enterprise', price: null, note: '$20 per seat (annual) plus usage at API rates' },
  { id: 'api', label: 'API key', price: null, note: 'pay per token — $ shown is real spend' },
];

/** The plan from ~/.claude.json fields (userRateLimitTier, seatTier). A Team / Enterprise seat wins over the tier it carries. */
export function detectPlan(tier: string | null, seat: string | null): PlanId {
  const s = (seat ?? '').toLowerCase(), t = (tier ?? '').toLowerCase();
  if (s.includes('enterprise')) return 'enterprise';
  if (s.includes('team')) return 'team';
  if (/ultra|max_?20x/.test(t)) return 'ultra';
  if (/max/.test(t)) return 'max';
  if (t.includes('pro')) return 'pro';
  if (t.includes('free')) return 'free';
  if (t.includes('enterprise')) return 'enterprise';
  if (t.includes('team')) return 'team';
  return 'api';
}

/** A Team seat from ~/.claude.json: Premium carries Max usage, Standard does not (monthly list prices, claude.com/pricing).
 *  null for anything that is not a Team seat. An annual price or a typed one (Settings) wins over this. */
export function detectSeat(tier: string | null, seat: string | null): { seat: 'Premium' | 'Standard'; priceUsd: number } | null {
  if (detectPlan(tier, seat) !== 'team') return null;
  const named = /premium/i.test(seat ?? '') ? 'Premium' : /standard/i.test(seat ?? '') ? 'Standard' : null; // the seat may say it
  const premium = named ? named === 'Premium' : /max|ultra/i.test(tier ?? '');
  return premium ? { seat: 'Premium', priceUsd: 125 } : { seat: 'Standard', priceUsd: 25 };
}

/** The plan everything is shown for: the one chosen in Settings, else the detected one (no account → an API key). */
export function effectivePlan(chosen: PlanId | null | undefined, detected: PlanId | null | undefined): PlanId {
  return chosen ?? detected ?? 'api';
}

/** Team and Enterprise are priced per seat / by contract: only they take a typed price. */
export const planPriceEditable = (plan: PlanId): boolean => plan === 'team' || plan === 'enterprise';

/** The monthly price of a plan: the table's, or the user's for Team / Enterprise. */
export function planPrice(plan: PlanId, userPrice: number | null): number | null {
  const p = PLANS.find(x => x.id === plan);
  return p?.price ?? (planPriceEditable(plan) ? userPrice : null);
}

/** Only an API key pays per token: its $ is real spend. On every other plan $ is the API-equivalent value. */
export const perTokenPlan = (plan: PlanId): boolean => plan === 'api';

/** Plan limits (5-hour / weekly, from Claude Code) and their warnings apply to every subscription, never to an API key. */
export const planWarnsOnLimits = (plan: PlanId): boolean => !perTokenPlan(plan);

/**
 * included: part of the plan · credits: only through paid usage credits (Fable on Pro) · premiumSeat: Team premium seats only ·
 * restricted: verified organisations only (Mythos) · none: not on this plan · unknown: a model this table does not know.
 */
export type ModelAccess = 'included' | 'credits' | 'premiumSeat' | 'restricted' | 'none' | 'unknown';

/** Which models a plan may use (claude.com/pricing, 2026-11-30). `tier` (userRateLimitTier) tells a Team premium seat: it carries a Max tier. */
export function modelAccess(plan: PlanId, model: string, tier: string | null): ModelAccess {
  const fam = /^claude-(opus|sonnet|haiku|fable|mythos)\b/.exec(model)?.[1];
  if (!fam) return 'unknown';
  if (fam === 'mythos') return 'restricted';
  if (plan === 'api' || plan === 'enterprise' || plan === 'max' || plan === 'ultra') return 'included';
  if (fam === 'sonnet' || fam === 'haiku') return 'included';
  if (plan === 'free') return 'none';
  if (fam === 'opus') return 'included';
  // Fable
  if (plan === 'team') return /max/i.test(tier ?? '') ? 'included' : 'premiumSeat';
  return 'credits'; // pro, proAnnual
}
