import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PlanLimitsCard } from './PlanLimits';
import { planDisplay } from '../plan';
import type { PlanId } from '@av/shared';

const pd = (p: PlanId, price: number | null = null) => planDisplay({ plan: p, planPriceUsd: price, showCost: false }, null);
const UNKNOWN = planDisplay({ plan: null, planPriceUsd: null }, null);
const show = (limits: unknown, plan = pd('ultra'), onSettings?: () => void) => render(<PlanLimitsCard limits={limits as never} plan={plan} onSettings={onSettings} />);

describe('PlanLimitsCard (Analysis → Plan & limits)', () => {
  it('shows the bars with Claude Code\'s own names and explains the session window in a tooltip', () => {
    show({ ts: Date.now(), fiveHour: { usedPct: 58, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 31, resetsAt: Date.now() + 86_400_000 }, stale: false });
    expect(screen.getByRole('heading', { name: /Plan & limits/ })).toBeInTheDocument();
    expect(screen.getByText('58% used')).toBeInTheDocument();
    expect(screen.getByText('31% used')).toBeInTheDocument();
    expect(screen.getByText('Current session')).toBeInTheDocument();
    expect(screen.getByText('Current week (all models)')).toBeInTheDocument();
    const info = screen.getByRole('img', { name: /5-hour window for your whole account/ });
    expect(info.tabIndex).toBe(0);
  });

  it('every /usage row, and no forecast on the bars (the pace chart below has it)', () => {
    const now = Date.now();
    const { container } = show({ ts: now, stale: false, fiveHour: { usedPct: 40.7, resetsAt: now + 3_600_000 }, sevenDay: { usedPct: 20, resetsAt: now + 3 * 86_400_000 },
      sevenDaySonnet: { usedPct: 12.9, resetsAt: now + 3 * 86_400_000 }, modelScoped: [{ name: 'Opus', usedPct: 5, resetsAt: now + 3 * 86_400_000 }],
      forecast: { fiveHour: { ratePctPerHour: 30, runsOutAt: now + 3e6, beforeReset: true }, sevenDay: { ratePctPerHour: 1, runsOutAt: null, beforeReset: false } } }, pd('team', 200));
    expect([...container.querySelectorAll('.limbar .lb-l')].map(e => e.textContent)).toEqual(['Current session', 'Current week (all models)', 'Current week (Sonnet only)', 'Current week (Opus)']);
    expect([...container.querySelectorAll('.limbar .lb-pct')].map(e => e.textContent)).toEqual(['40% used', '20% used', '12% used', '5% used']);
    expect(container.textContent).not.toMatch(/runs out ≈|at the reset|not enough data/);
    expect(container.textContent!.match(/\$/g)).toHaveLength(1); // only the seat price
    expect(screen.getByText('★ Team · $200 / seat / month')).toBeInTheDocument();
  });

  it('no limits: the install command with a Copy button', async () => {
    const cmd = 'sh /Users/me/agents-view-system/helper/install.sh';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const orig = globalThis.fetch;
    globalThis.fetch = vi.fn().mockImplementation((u: string) => Promise.resolve({ json: () => Promise.resolve(u.includes('/api/health') ? { installCmd: cmd } : {}) })) as never;
    try {
      show(null);
      expect(await screen.findByText(cmd)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Copy install command/ }));
      expect(writeText).toHaveBeenCalledWith(cmd);
      expect(screen.getByText(/Ultra · \$200 \/ month/)).toBeInTheDocument();
    } finally { globalThis.fetch = orig; }
  });

  it('stale limits say how old they are and how to refresh', () => {
    show({ ts: Date.now() - 20 * 60_000, stale: true, fiveHour: { usedPct: 30, resetsAt: Date.now() + 3_600_000 } });
    expect(screen.getByText(/updated 20m ago — open a Claude Code session to refresh/)).toBeInTheDocument();
  });

  it('a warning leads with an icon, its close button is an icon button; "Change plan" opens Settings', () => {
    const onSettings = vi.fn();
    const { container } = show({ ts: Date.now(), stale: false, fiveHour: { usedPct: 96, resetsAt: Date.now() + 3_600_000 }, warnings: [{ key: 'pl:fiveHour:7:p95', window: 'fiveHour', kind: 'p95', usedPct: 96, resetsAt: Date.now() + 3_600_000 }] }, pd('ultra'), onSettings);
    const warn = container.querySelector('.limwarn')!;
    expect(warn.querySelector('.limwarn-i[aria-hidden="true"]')).not.toBeNull();
    expect(warn.querySelector('button.limwarn-x')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    expect(onSettings).toHaveBeenCalled();
  });

  it('× hides a warning until the reset, also after a remount', () => {
    const l = { ts: Date.now(), stale: false, fiveHour: { usedPct: 82, resetsAt: Date.now() + 3_600_000 }, warnings: [{ key: 'pl:fiveHour:9:p80', window: 'fiveHour', kind: 'p80', usedPct: 82, resetsAt: Date.now() + 3_600_000 }] };
    const { unmount } = show(l);
    expect(screen.getByText('5-hour session limit at 82%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Hide until the reset/ }));
    expect(screen.queryByText('5-hour session limit at 82%')).toBeNull();
    unmount();
    show(l);
    expect(screen.queryByText('5-hour session limit at 82%')).toBeNull();
  });

  it('one line per window (the most severe), at the % the bar shows now; hiding it brings back no lesser one', () => {
    const R = Date.now() + 3_600_000;
    const { container } = show({ ts: Date.now(), stale: false, fiveHour: { usedPct: 97, resetsAt: R },
      warnings: [{ key: 'pl:fiveHour:7:p80', window: 'fiveHour', kind: 'p80', usedPct: 81, resetsAt: R }, { key: 'pl:fiveHour:7:p95', window: 'fiveHour', kind: 'p95', usedPct: 95, resetsAt: R }] });
    expect(screen.getByText('5-hour session limit at 97% — almost out')).toBeInTheDocument();
    expect(container.querySelectorAll('.limwarn')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Hide until the reset/ }));
    expect(container.querySelectorAll('.limwarn')).toHaveLength(0);
  });

  it('the early warning follows the current forecast', () => {
    const base = (fc: object) => ({ ts: Date.now(), stale: false, fiveHour: { usedPct: 57, resetsAt: Date.now() + 6_300_000 }, forecast: { fiveHour: fc },
      warnings: [{ key: 'pl:fiveHour:1:early', window: 'fiveHour', kind: 'early', usedPct: 56, resetsAt: Date.now() + 6_300_000, runsOutAt: Date.now() + 5_000_000 }] });
    const { unmount } = show(base({ ratePctPerHour: 5, runsOutAt: Date.now() + 9e6, beforeReset: false }));
    expect(screen.queryByText(/runs out ≈/)).toBeNull();
    unmount();
    show(base({ ratePctPerHour: 30, runsOutAt: Date.now() + 3e6, beforeReset: true }));
    expect(screen.getByText(/5-hour session limit runs out ≈/)).toBeInTheDocument();
  });

  it('an unknown account has no plan line; an API key has no card at all', () => {
    const { container, unmount } = show(null, UNKNOWN);
    expect(container.querySelector('.pl-n')).toBeNull();
    expect(screen.getByRole('heading', { name: /Plan & limits/ })).toBeInTheDocument();
    unmount();
    const { container: c2 } = show({ ts: Date.now(), stale: false, fiveHour: { usedPct: 40, resetsAt: Date.now() + 3_600_000 } }, pd('api'));
    expect(c2.innerHTML).toBe('');
  });
});

describe('PlanLimitsCard: an early reset and usage credits', () => {
  const now = Date.now(), H = 3_600_000;
  it('a window reset early says so (good news, in green), with its current %, and the old 95 % line is gone', () => {
    const limits = { ts: now, stale: false, sevenDay: { usedPct: 2, resetsAt: now + 9 * H }, earlyReset: { sevenDay: { at: now - H, fromPct: 99 } },
      warnings: [{ key: 'sevenDay:1:reset:2', window: 'sevenDay', kind: 'reset', usedPct: 1, resetsAt: now + 9 * H }] };
    const { container } = show(limits);
    const line = container.querySelector('.limwarn.reset')!;
    expect(line.textContent).toMatch(/Weekly limit \(all models\) was reset early — now 2% used/);
    expect(line.textContent).toMatch(/was 99%/);
  });
  const credits = (c: object) => render(<PlanLimitsCard limits={{ ts: now, stale: false, sevenDay: { usedPct: 10, resetsAt: now + H } } as never} plan={pd('team')} credits={{ fetchedAt: now - 10 * 60_000, ...c } as never} />);
  it('usage credits turned off by the organization: says who turned them off', () => {
    credits({ extraUsage: { enabled: false, disabledReason: 'org_level_disabled' } });
    expect(screen.getByText(/Usage credits/)).toBeInTheDocument();
    expect(screen.getByText(/Off — your organization turned them off/)).toBeInTheDocument();
  });
  it('usage credits on: how much of the monthly limit is used, the balance, and a reached limit', () => {
    credits({ extraUsage: { enabled: true, monthlyLimit: 100, used: 12.5, currency: 'USD', spendLimitReached: true }, balance: { amount: 40, currency: 'USD' }, autoReload: true });
    expect(screen.getByText(/On · \$12\.50 of \$100\.00 this month/)).toBeInTheDocument();
    expect(screen.getByText(/monthly limit reached/i)).toBeInTheDocument();
    expect(screen.getByText(/Balance \$40\.00 · auto-reload on/)).toBeInTheDocument();
  });
  it('a free credit grant that is available is pointed out', () => {
    credits({ extraUsage: { enabled: false }, grant: { available: true, eligible: true, granted: false, amount: 50, currency: 'USD' } });
    expect(screen.getByText(/free credit grant of \$50\.00 is available/i)).toBeInTheDocument();
  });
  it('nothing from Claude Code about credits: no credits row', () => {
    render(<PlanLimitsCard limits={null} plan={pd('team')} />);
    expect(screen.queryByText(/Usage credits/)).toBeNull();
  });
});

describe('usage credits time', () => {
  it('"as of" names the day when the data is not from today (yesterday 15:36 read as today)', () => {
    const now = Date.now();
    const y = new Date(now); y.setDate(y.getDate() - 1); y.setHours(15, 36, 0, 0);
    render(<PlanLimitsCard limits={{ ts: now, stale: false, sevenDay: { usedPct: 10, resetsAt: now + 3_600_000 } } as never} plan={pd('team')} credits={{ fetchedAt: y.getTime(), enabled: false } as never} />);
    expect(screen.getByText(/as of /).textContent).toMatch(/as of \w{3} \d{1,2}, 15:36/);
  });
});

