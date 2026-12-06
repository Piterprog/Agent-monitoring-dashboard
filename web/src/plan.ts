import { createContext, useContext } from 'react';
import { PLANS, perTokenPlan, planPrice, planPriceEditable, planWarnsOnLimits, type PlanId, type Settings, type detectSeat } from '@av/shared';

/** a Team seat read from the account (shared detectSeat) */
export type DetectedSeat = NonNullable<ReturnType<typeof detectSeat>>;

/** The plan in force: the one the user chose, else the one detected from the account. */
export const effectivePlan = (s: Pick<Settings, 'plan'>, detected: PlanId): PlanId => s.plan ?? detected;

const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US');
/** API-equivalent spend: whole dollars, but cents under $10 (never "$0" for a few cents of work) */
const spend = (n: number) => (n > 0 && n < 0.005 ? '<$0.01' : n < 9.995 ? '$' + n.toFixed(2) : money(n));

/** How $ is worded: real spend with an API key, API-equivalent on a plan (not a bill). */
export interface CostWords { /** card label */ short: string; /** in sentences */ long: string; /** tooltip */ tip: string }
const SPEND: CostWords = { short: 'spent', long: 'spend', tip: 'Billed per token (API key): this is real spend.' };
const API_EQ: CostWords = { short: 'API-eq.', long: 'API-equivalent', tip: 'API-equivalent: what this work would cost through the API — on a plan this is not a bill.' };
export const costWords = (perToken: boolean): CostWords => (perToken ? SPEND : API_EQ);

/** Everything a screen needs to show the plan consistently. */
export interface PlanDisplay {
  id: PlanId | null;
  /** null while the account is unknown */
  label: string | null;
  /** billed per token (API key): $ is real spend */
  perToken: boolean;
  /** the 5-hour / weekly plan limits apply */
  limits: boolean;
  /** monthly price (per seat for Team / Enterprise); null: none, free, or not typed */
  price: number | null;
  perSeat: boolean;
  /** '$20 / month', '$200 / seat / month' — null when there is no price to show */
  priceText: string | null;
  cost: CostWords;
  /** $ is shown: always with an API key (real spend), on a plan only with Settings → Show API-equivalent cost */
  showCost: boolean;
}

/**
 * Is $ shown? With an API key it is real spend: always. On a plan (or an account not known yet) it is only what the work
 * would cost through the API, not a bill, so it is hidden unless the user turned on "Show API-equivalent cost".
 */
export const costVisible = (plan: PlanId | null, s: Partial<Pick<Settings, 'showCost'>>): boolean =>
  (plan !== null && perTokenPlan(plan)) || s.showCost === true;

/** The plan as every screen shows it: the chosen plan, else the detected one; unknown never reads as a bill. */
export function planDisplay(s: Pick<Settings, 'plan' | 'planPriceUsd'> & Partial<Pick<Settings, 'showCost'>>, detected: PlanId | null, seat: DetectedSeat | null = null): PlanDisplay {
  const id = s.plan ?? detected;
  // a Team seat read from the account prices itself (Premium / Standard) until you type your own price
  const teamSeat = id === 'team' && seat ? seat : null;
  // only an API key pays per token; an unknown account is never shown as a bill
  const perToken = id !== null && perTokenPlan(id);
  const perSeat = id !== null && planPriceEditable(id);
  const raw = id ? planPrice(id, s.planPriceUsd ?? teamSeat?.priceUsd ?? null) : null;
  const price = raw !== null && raw > 0 ? raw : null;
  const priceText = price === null ? null : `${money(price)} / ${perSeat ? 'seat / ' : ''}month${id === 'proAnnual' ? ' · billed yearly' : ''}`;
  const name = id ? PLANS.find(p => p.id === id)?.label ?? null : null;
  return { id, label: name && teamSeat ? `${name} · ${teamSeat.seat} seat` : name, perToken, limits: id === null || planWarnsOnLimits(id), price, perSeat, priceText, cost: costWords(perToken), showCost: costVisible(id, s) };
}

/** Billed per token? Read by the cards (Graph, History) to word their $. Default: a plan (never a bill). */
export const PerTokenContext = createContext(false);
export const usePerToken = () => useContext(PerTokenContext);
/** Is $ shown (costVisible)? Read by the cards, panel and History. Default true: a screen outside the provider keeps its $. */
export const CostVisibleContext = createContext(true);
export const useCostVisible = () => useContext(CostVisibleContext);

/** The API-equivalent dollars next to what the plan costs, over the days the dashboard keeps (no extrapolation). */
export function valueLine(costUsd: number, priceUsd: number | null, keptDays: number, perSeat = false): string | null {
  if (priceUsd === null || priceUsd <= 0) return null;
  const days = Math.min(30, keptDays);
  if (days >= 30) return `last 30 days at API prices ${spend(costUsd)} = ${(costUsd / priceUsd).toFixed(1)}× your plan (${money(priceUsd)} / ${perSeat ? 'seat / ' : ''}month)`;
  return `last ${days === 1 ? 'day' : `${days} days`} at API prices ${spend(costUsd)} vs ${money((priceUsd * days) / 30)} of your plan`;
}
