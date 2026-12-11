import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { Usage } from './Usage';
import { fillDays } from './Usage';
import { planDisplay } from '../plan';
import type { PlanId } from '@av/shared';
// $ shown (Settings → Show API-equivalent cost) unless a test says otherwise: most tests here are about the $ figures
const pd = (p: PlanId, price: number | null = null, showCost = true) => planDisplay({ plan: p, planPriceUsd: price, showCost }, null);
// a limit chip on the plan line ("Session 58%": the name and the bold % are separate nodes)
const chip = (re: RegExp) => (_: string, el: Element | null) => !!el?.classList.contains('ps-lim') && re.test(el.textContent ?? '');
const SHOWN = planDisplay({ plan: null, planPriceUsd: null, showCost: true }, null);

const report = { byDay: [{ day: '2026-11-30', input: 0, output: 1, cacheWrite: 0, cacheRead: 9, costUsd: 3, costByType: { input: 0, output: 2, cacheWrite: 1, cacheRead: 0 } }], byProject: [['alpha', 3]], bySession: [{ id: 'S', name: 'One', costUsd: 3 }], byAgentType: [['main', 10]], byModel: [{ model: 'claude-opus-5-5', requests: 1, tokens: 10, costUsd: 3, last: 1 }], topTools: [['Bash', 4]], cacheSavedUsd: 7, totals: { today: { costUsd: 3, tokens: 10 }, d7: { costUsd: 3, tokens: 10 }, d30: { costUsd: 3, tokens: 10 } }, tokenMix: { input: 0, output: 1, cacheWrite: 0, cacheRead: 9 } };

describe('Usage load errors', () => {
  it('a failed report says so with Retry instead of loading forever', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('500')).mockResolvedValue(report);
    render(<Usage plan={SHOWN} load={load} limits={null} budget={null} onBudget={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(/Could not load usage/)).toBeNull());
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('Usage', () => {
  it('shows totals, budget and the enable-limits hint when no limits', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={40} onBudget={() => {}} />);
    expect(await screen.findAllByText('$3.00', { selector: '.big' })).toHaveLength(3);
    expect(screen.getAllByText(/Enable limits in Settings/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/API-equivalent/)).toBeInTheDocument();
    expect(screen.getByText('$7.00')).toBeInTheDocument();
  });
  it('limits are one line, linked to Analysis', async () => {
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={{ ts: Date.now(), fiveHour: { usedPct: 58, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 31, resetsAt: Date.now() + 86_400_000 }, stale: false }} budget={null} onBudget={() => {}} />);
    expect(await screen.findByText(chip(/Session 58%/))).toBeInTheDocument();
    expect(container.querySelector('.plansum')!.textContent).toContain('Week 31%');
    expect(container.querySelector('.limbar')).toBeNull();
  });
});

describe('fillDays', () => {
  it('one slot per day ending today, gaps filled with zero', () => {
    const row = (day: string, c: number) => ({ day, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, costUsd: c, costByType: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 } });
    const out = fillDays([row('2026-11-28', 5), row('2026-11-30', 7)], 4, new Date(2026, 10, 30, 11));
    expect(out.map(d => [d.day, d.costUsd])).toEqual([['2026-11-27', 0], ['2026-11-28', 5], ['2026-11-29', 0], ['2026-11-30', 7]]);
  });
});

import { niceTicks } from './Usage';
describe('niceTicks', () => {
  it('round axis steps that cover the max', () => {
    expect(niceTicks(207.75)).toEqual([0, 50, 100, 150, 200, 250]);
    expect(niceTicks(3.2)).toEqual([0, 1, 2, 3, 4]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});

describe('Usage top sessions', () => {
  it('two sessions with the same name carry a visible start-time tag', async () => {
    const r = { ...report, bySession: [{ id: 'A', name: 'agent-view-system-open-source', startedAt: Date.parse('2026-11-30T10:54:00'), costUsd: 2 }, { id: 'B', name: 'agent-view-system-open-source', startedAt: Date.parse('2026-11-30T07:51:00'), costUsd: 1 }] };
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(r)} limits={null} budget={null} onBudget={() => {}} />);
    await waitFor(() => expect([...container.querySelectorAll('.hb .tag')].map(t => t.textContent)).toEqual(['Nov 30, 10:54', 'Nov 30, 07:51'].map(t => new Date().getFullYear() === 2026 ? t : t.replace(',', ' 2026,'))));
  });
});

describe('Usage KPI tiles', () => {
  it('lay out from CSS (no inline column count that would squeeze them on narrow widths)', async () => {
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ktiles')).not.toBeNull());
    expect((container.querySelector('.ktiles') as HTMLElement).style.gridTemplateColumns).toBe('');
  });
});

describe('Usage layout: KPI strip, then one plan line', () => {
  const now = Date.now();
  const lim = { ts: now, stale: false, fiveHour: { usedPct: 20, resetsAt: now + 3_600_000 }, sevenDay: { usedPct: 25, resetsAt: now + 5 * 86_400_000 } };
  it('row 1 is the KPI tiles across the full width, row 2 is the plan line across the full width', async () => {
    const { container } = render(<Usage load={vi.fn().mockResolvedValue(report)} limits={lim} budget={null} onBudget={() => {}} plan={pd('max')} />);
    await waitFor(() => expect(container.querySelector('.ktiles')).not.toBeNull());
    const cards = [...container.querySelectorAll('.ugrid>.card')] as HTMLElement[];
    expect(cards[0].classList.contains('ktiles')).toBe(true);
    expect(cards[0].style.gridColumn).toBe('span 12');
    expect(cards[0].querySelectorAll(':scope>div')).toHaveLength(4);
    expect(cards[1].classList.contains('plansum')).toBe(true);
    expect(cards[1].style.gridColumn).toBe('span 12');
    expect(cards[1].textContent).toMatch(/Session 20%.*Week 25%/);
    expect(cards[1].querySelector('a[href="#/analysis"]')!.textContent).toMatch(/Limits & forecast/);
  });
  it('the daily budget stays on the plan line when $ is shown', async () => {
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} />);
    await waitFor(() => expect(container.querySelector('.plansum .lim')).not.toBeNull());
  });
});

describe('Usage budget and limits', () => {
  it('Enter saves the daily budget; the limits hint opens Settings', async () => {
    const onBudget = vi.fn(), onSettings = vi.fn();
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={onBudget} onSettings={onSettings} />);
    const input = await screen.findByLabelText('Daily budget');
    (input as HTMLInputElement).focus();
    fireEvent.change(input, { target: { value: '200' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onBudget).toHaveBeenCalledWith(200);
    fireEvent.click(screen.getByRole('button', { name: /enable limits/ })); // the note at the top; the card itself shows the install command
    expect(onSettings).toHaveBeenCalled();
  });
});

describe('Usage explains its dollars', () => {
  it('on a plan it says this is not a bill and points to the limits; it states the gap to /cost', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} />);
    expect(await screen.findByText(/not a bill/)).toBeInTheDocument();
    expect(screen.getByText(/5–15% higher/)).toBeInTheDocument();
  });
  it('with an API key it says the dollars are what is charged', async () => {
    render(<Usage load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} plan={pd('api')} onBudget={() => {}} />);
    expect(await screen.findByText(/Console/)).toBeInTheDocument();
  });
});

describe('Usage plan line', () => {
  it('the plan and its price; "Change plan" opens Settings', async () => {
    const onSettings = vi.fn();
    render(<Usage load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} plan={pd('ultra')} onSettings={onSettings} />);
    expect(await screen.findByText(/Ultra · \$200 \/ month/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    expect(onSettings).toHaveBeenCalled();
  });
  it('no limits yet: says so and points to Analysis, where the install command is', async () => {
    const { container } = render(<Usage load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} plan={pd('ultra')} />);
    await screen.findByText(/Limits not set up/);
    expect(container.querySelector('.plansum a[href="#/analysis"]')!.textContent).toMatch(/Analysis/);
    expect(container.querySelector('.cmdrow')).toBeNull();
  });
  it('the bars, warnings and planner live in Analysis now: none of them here', async () => {
    const l = { ts: Date.now(), stale: false, fiveHour: { usedPct: 96, resetsAt: Date.now() + 3_600_000 }, warnings: [{ key: 'u:fiveHour:7:p95', window: 'fiveHour', kind: 'p95', usedPct: 96, resetsAt: Date.now() + 3_600_000 }] };
    const { container } = render(<Usage load={vi.fn().mockResolvedValue(report)} limits={l as never} budget={null} onBudget={() => {}} plan={pd('ultra')} />);
    await screen.findByText(chip(/Session 96%/));
    expect(container.querySelector('.limbar')).toBeNull();
    expect(container.querySelector('.limwarn')).toBeNull();
    expect(screen.queryByRole('heading', { name: /Plan & limits/ })).toBeNull();
    expect(screen.queryByText('Who spends')).toBeNull();
    expect(screen.queryByRole('heading', { name: /By model/ })).toBeNull();
  });
});

describe('Usage — numbers that read together', () => {
  const rep = { ...report, totals: { today: { costUsd: 282, tokens: 9_600_000, cacheRead: 2_670_000_000 }, d7: { costUsd: 3, tokens: 10, cacheRead: 0 }, d30: { costUsd: 3, tokens: 10, cacheRead: 0 } },
    costByType: { input: 0.02, output: 124, cacheWrite: 233, cacheRead: 532 }, cacheSavedUsd: 9_900 };
  it('a tile says how many cache reads sit beside the new tokens', async () => {
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(rep)} limits={null} budget={null} onBudget={() => {}} />);
    // the number is its own span (stronger than the muted unit), so read the whole line
    await waitFor(() => expect(container.querySelector('.tokline')?.textContent).toMatch(/^9\.6M new tokens\+ 2\.67B cache reads$/));
  });
  it('the token-mix bars go biggest first, like the other rankings', async () => {
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(rep)} limits={null} budget={null} onBudget={() => {}} />);
    await screen.findByText(/Cache reads are 60% of the cost/);
    const card = [...container.querySelectorAll('.card')].find(c => c.querySelector('h3')?.textContent?.startsWith('Token mix'))!;
    expect([...card.querySelectorAll('.hb .t')].map(t => t.textContent)).toEqual(['cache read', 'cache write', 'output', 'input']);
  });
  it('the token-mix caption comes from the cost split, and the cache tile is not called a saving', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(rep)} limits={null} budget={null} onBudget={() => {}} />);
    expect(await screen.findByText(/Cache reads are 60% of the cost/)).toBeInTheDocument();
    expect(screen.queryByText(/Cache saved you/)).toBeNull();
    expect(screen.getByText(/Caching avoided/)).toBeInTheDocument();
  });
});

describe('Usage — caching avoided sign', () => {
  it('a positive value is green', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue({ ...report, cacheSavedUsd: 12 })} limits={null} budget={null} onBudget={() => {}} />);
    const h = await screen.findByText('Caching avoided');
    const big = h.parentElement!.querySelector('.big') as HTMLElement;
    expect(big.style.color).toBe('var(--ok-ink)');
    expect(screen.queryByText(/caching cost more than it saved/)).toBeNull();
  });
  it('zero or negative is neutral and says caching cost more than it saved', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue({ ...report, cacheSavedUsd: -3.62 })} limits={null} budget={null} onBudget={() => {}} />);
    const h = await screen.findByText('Caching avoided');
    const big = h.parentElement!.querySelector('.big') as HTMLElement;
    expect(big.style.color).not.toBe('var(--ok-ink)');
    expect(screen.getByText('caching cost more than it saved at API prices')).toBeInTheDocument();
    expect(big.textContent).toBe('−$3.62');
  });
});

describe('Usage full names', () => {
  it('top sessions and projects show the whole name on its own line (never cut)', async () => {
    const long = 'XY-7001 : Docs site: rebuild the search index and drop stale pages from the sitemap, preview + live';
    const { container } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue({ ...report, bySession: [{ id: 'S', name: long, costUsd: 3 }] })} limits={null} budget={null} onBudget={() => {}} />);
    await screen.findByText(long);
    expect(screen.getByText(long).closest('.hb')!.className).toContain('stacked');
    expect(container.querySelectorAll('.hb.stacked').length).toBeGreaterThanOrEqual(2); // projects too
  });
});

describe('Usage note when limits are on', () => {
  it('does not ask to enable limits that are already on', async () => {
    const l = { ts: Date.now(), stale: false, fiveHour: { usedPct: 46, resetsAt: Date.now() + 3_600_000 } };
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={l} budget={null} onBudget={() => {}} onSettings={() => {}} />);
    await screen.findByText(chip(/Session 46%/));
    expect(screen.queryByRole('button', { name: /enable limits/i })).toBeNull();
    expect(screen.getByText(/shown in Analysis/)).toBeInTheDocument();
  });
});

describe('Usage windows shorter than 30 days', () => {
  it('7 days kept: no second "7 days" tile', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} retentionDays={7} />);
    await screen.findByText('Today');
    expect(screen.getAllByRole('heading', { name: '7 days' })).toHaveLength(1);
  });
  it('1 day kept: only Today (no "7 days" built from one day, no "1 days")', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} retentionDays={1} />);
    await screen.findByText('Today');
    expect(screen.queryByRole('heading', { name: '7 days' })).toBeNull();
    expect(screen.queryByText(/1 days/)).toBeNull();
  });
});

describe('Usage plan line', () => {
  it('a Team seat price reads per seat', async () => {
    render(<Usage load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} plan={pd('team', 200)} />);
    expect(await screen.findByText('★ Team · $200 / seat / month')).toBeInTheDocument();
  });
});

describe('Usage follows the plan (every plan id)', () => {
  const lim = { ts: Date.now(), stale: false, fiveHour: { usedPct: 40, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 20, resetsAt: Date.now() + 86_400_000 } };
  const r30 = { ...report, totals: { ...report.totals, d30: { costUsd: 841, tokens: 10 } } };
  const show = (plan: ReturnType<typeof pd>, limits: unknown = lim) => render(<Usage load={vi.fn().mockResolvedValue(r30)} limits={limits as never} budget={null} onBudget={() => {}} plan={plan} retentionDays={30} />);
  const planLine = (c: HTMLElement) => c.querySelector('.pl-n')?.textContent;
  const value = (c: HTMLElement) => c.querySelector('.valueline')?.textContent ?? null;

  it.each([
    ['free', null, '★ Free', null],
    ['pro', null, '★ Pro · $20 / month', '($20 / month)'],
    ['proAnnual', null, '★ Pro (annual) · $17 / month · billed yearly', '($17 / month)'],
    ['max', null, '★ Max · $100 / month', '($100 / month)'],
    ['ultra', null, '★ Ultra · $200 / month', '($200 / month)'],
    ['team', 200, '★ Team · $200 / seat / month', '($200 / seat / month)'],
    ['team', null, '★ Team', null],
    ['enterprise', 60, '★ Enterprise · $60 / seat / month', '($60 / seat / month)'],
    ['enterprise', null, '★ Enterprise', null],
  ] as [PlanId, number | null, string, string | null][])('%s (seat %s): plan line, value line, limits, API-equivalent $', async (id, price, line, val) => {
    const { container } = show(pd(id, price));
    await screen.findAllByText('$3.00', { selector: '.big' });
    expect(planLine(container)).toBe(line);
    if (val) expect(value(container)).toContain(val); else expect(value(container)).toBeNull();
    expect(container.querySelector('.plansum')!.textContent).toContain('Session 40%');
    expect(screen.getByText(/\$ = API-equivalent/)).toBeInTheDocument();
    expect(screen.getByText(/not a bill/)).toBeInTheDocument();
  });

  it('a plan without limits.json asks to enable limits and never calls $ a bill', async () => {
    show(pd('max'), null);
    await screen.findAllByText('$3.00', { selector: '.big' });
    expect(screen.getAllByText(/enable limits/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Limits not set up/)).toBeInTheDocument();
    expect(screen.queryByText(/dollars are charged/)).toBeNull();
    expect(screen.getByLabelText('Daily budget').closest('.lim')?.getAttribute('title')).toMatch(/API-equivalent/);
  });

  it('API key: real spend, no plan limits UI at all (no bars, no warnings, no install hint, no value line)', async () => {
    const l = { ...lim, warnings: [{ key: 'fiveHour:9:p80', window: 'fiveHour', kind: 'p80', usedPct: 82, resetsAt: Date.now() + 3_600_000 }] };
    const { container } = show(pd('api'), l);
    await screen.findAllByText('$3.00', { selector: '.big' });
    expect(planLine(container)).toBe('★ API key · billed per token');
    expect(value(container)).toBeNull();
    expect(container.querySelector('.ps-lim')).toBeNull();
    expect(container.querySelector('.plansum a[href="#/analysis"]')).toBeNull();
    expect(screen.queryByText(/Limits not set up/)).toBeNull();
    expect(screen.queryByText(/API-equivalent/)).toBeNull();
    expect(screen.getByText(/\$ = spend/)).toBeInTheDocument();
    expect(screen.getByLabelText('Daily budget').closest('.lim')?.getAttribute('title')).toMatch(/real spend/);
    expect(screen.getByText(/Caching avoided/).closest('div')?.getAttribute('title')).not.toMatch(/Not money you saved/);
  });

  it('account still unknown: no plan line, $ stays API-equivalent', async () => {
    const { container } = show(planDisplay({ plan: null, planPriceUsd: null, showCost: true }, null));
    await screen.findAllByText('$3.00', { selector: '.big' });
    expect(planLine(container)).toBeUndefined();
    expect(screen.getByText(/\$ = API-equivalent/)).toBeInTheDocument();
  });
});

describe('Usage with $ hidden (a plan, Settings → Show API-equivalent cost off — the default)', () => {
  const now = Date.now();
  const lim = { ts: now, stale: false, fiveHour: { usedPct: 40.7, resetsAt: now + 3_600_000 }, sevenDay: { usedPct: 20, resetsAt: now + 3 * 86_400_000 },
    sevenDaySonnet: { usedPct: 12.9, resetsAt: now + 3 * 86_400_000 }, modelScoped: [{ name: 'Opus', usedPct: 5, resetsAt: now + 3 * 86_400_000 }] };
  const rep = { ...report, totals: { today: { costUsd: 3, tokens: 10 }, d7: { costUsd: 4, tokens: 15 }, d30: { costUsd: 4, tokens: 15 } }, byProject: [['alpha', 3], ['beta', 1]], bySession: [{ id: 'S', name: 'One', costUsd: 3 }, { id: 'T', name: 'Two', costUsd: 1 }],
    byModel: [{ model: 'claude-opus-5-5', requests: 1, tokens: 10, costUsd: 3, last: 1 }, { model: 'claude-haiku-5-5', requests: 2, tokens: 5, costUsd: 1, last: 1 }],
    costByType: { input: 0, output: 2, cacheWrite: 1, cacheRead: 0 }, windowCost: { fiveHour: 10, sevenDay: 150 },
    windowTop: { sevenDay: [{ id: 'S', name: 'One', costUsd: 90 }] },
    byTask: { today: [], d7: [], d30: [{ key: 'ticket:DS-1', kind: 'ticket', label: 'DS-1', costUsd: 3, tokens: 10, lastActive: now, sessions: [] }] } };
  const show = (plan = pd('team', 200, false), limits: unknown = lim) => render(<Usage load={vi.fn().mockResolvedValue(rep)} limits={limits as never} budget={40} onBudget={() => {}} plan={plan} retentionDays={30} />);

  it('the day chart works by keyboard: one tab stop, each day named with its share, the arrows move', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    const hits = [...container.querySelectorAll<SVGElement>('.dayhit')];
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.filter(h => h.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect(hits[hits.length - 1].getAttribute('aria-label')).toMatch(/^\d+%|<1%/);
    expect(hits[hits.length - 1].getAttribute('aria-label')).toMatch(/Today/);
    (hits[0] as unknown as HTMLElement).focus();
    fireEvent.keyDown(hits[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(hits[1]);
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    fireEvent.keyDown(hits[1], { key: 'End' }); // today in one key
    expect(document.activeElement).toBe(hits[hits.length - 1]);
    fireEvent.keyDown(hits[hits.length - 1], { key: 'Home' });
    expect(document.activeElement).toBe(hits[0]);
  });
  it('one way to set up limits (the plan row), not a second link in the note', async () => {
    const { container } = show(undefined, null);
    await screen.findByText('Usage by day');
    expect(container.querySelector('.usage-note')!.textContent).not.toMatch(/enable them/);
    expect(container.querySelector('.plansum')!.textContent).toMatch(/Set up in Analysis/);
  });
  it('the Token mix text says <1% for a tiny share, like its bars', async () => {
    render(<Usage load={vi.fn().mockResolvedValue({ ...rep, costByType: { input: 0.001, output: 10, cacheWrite: 10, cacheRead: 80 } })} limits={lim as never} budget={40} onBudget={() => {}} plan={pd('team', 200, false)} retentionDays={30} />);
    expect(await screen.findByText(/input <1%/)).toBeInTheDocument();
  });
  it('the day chart labels its days like the rest of the app ("Nov 30"), not ISO', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    const labs = [...container.querySelectorAll('.dlab')].map(e => e.textContent);
    expect(labs.length).toBeGreaterThan(0);
    for (const l of labs) expect(l).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
  });
  it('Token mix bars use the same measure as its text: share of usage (tokens in the tooltip)', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    const card = [...container.querySelectorAll('.card')].find(c => c.querySelector('h3')?.textContent?.startsWith('Token mix'))!;
    expect([...card.querySelectorAll('.hb .v')].map(v => v.textContent)).toEqual(['67%', '33%', '0%', '0%']);
    expect(card.querySelector('.hb .t')!.getAttribute('title')).toMatch(/tokens/);
  });

  it('no $ anywhere but the plan price; shares of usage instead of $; limits as one line', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    // the only $ left is what the seat costs
    expect(container.textContent!.match(/\$/g)).toHaveLength(1);
    expect(screen.getByText('★ Team · $200 / seat / month')).toBeInTheDocument();
    expect(container.querySelector('.valueline')).toBeNull();
    expect(container.querySelector('.plansum')!.textContent).toContain('Session 40%');
    // no "$ per 1%" tooltip on a plan with $ hidden
    expect([...container.querySelectorAll('.ps-lim')].some(e => e.getAttribute('title')?.includes('per 1%'))).toBe(false);
    // tiles: tokens, not $
    expect(container.querySelector('.ktiles .big')!.textContent).toBe('10');
    // charts and rankings in share of usage
    expect(container.querySelector('.uchart')!.textContent).toContain('%');
    const top = screen.getByText('Top projects').closest('.card')!;
    expect(top.textContent).toMatch(/share of usage/);
    expect(top.textContent).toContain('75%');
    expect(screen.getByText('Top sessions').closest('.card')!.textContent).toContain('25%');
    expect(screen.getByRole('columnheader', { name: 'Share' })).toBeInTheDocument();
    expect(screen.getByText(/Cache reads are \d+% of usage/)).toBeInTheDocument();
    // no daily $ budget on a plan with $ hidden
    expect(screen.queryByLabelText('Daily budget')).toBeNull();
  });

  it('the page says what the shares are and how to see $', async () => {
    show();
    await screen.findByText('Usage by day');
    expect(screen.getAllByText(/share of usage/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Show API-equivalent cost/)).toBeInTheDocument();
    expect(screen.queryByText(/\$ = API-equivalent/)).toBeNull();
  });
  it('on a plan the last tile is the week\'s limit — the number that matters — not the cache-read share', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    const tile = [...container.querySelectorAll('.ktiles > div')].pop()!;
    expect(tile.querySelector('h3')!.textContent).toBe('Weekly limit');
    expect(tile.querySelector('.big')!.textContent).toBe('20% used');
    // without limit readings it stays the cache-read share
    cleanup();
    const { container: c2 } = show(undefined, null);
    await waitFor(() => expect(c2.querySelector('.ktiles')).not.toBeNull());
    expect([...c2.querySelectorAll('.ktiles > div')].pop()!.querySelector('h3')!.textContent).toBe('Cache reads');
    // of the token volume, not "of all tokens" (Token mix shows a share of usage, a different measure)
    expect([...c2.querySelectorAll('.ktiles > div')].pop()!.querySelector('.sub')!.textContent).toMatch(/^of token volume/);
  });
  it('the day chart says what its % is: each day\'s share of the whole period', async () => {
    show();
    expect((await screen.findByRole('heading', { name: /^Usage by day/ })).textContent).toBe("Usage by day each day's share of the period's usage");
  });
  it('the plan note under the title is one short sentence, not a paragraph', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    expect(container.querySelector('.usage-note')!.textContent!.length).toBeLessThan(170);
  });

  it('an unknown account hides $ too; an API key always shows its real spend', async () => {
    const { container, unmount } = show(planDisplay({ plan: null, planPriceUsd: null }, null));
    await screen.findByText('Usage by day');
    expect(container.textContent).not.toContain('$');
    unmount();
    show(pd('api', null, false));
    await screen.findAllByText('$3.00', { selector: '.big' });
    expect(screen.getByLabelText('Daily budget')).toBeInTheDocument();
  });
});

describe('Usage lists read like the rest of the app', () => {
  const r2 = { ...report, byProject: [['/Users/me/work/chat-test', 5], ['/Users/me/play/chat-test', 4], ['Background runs', 2]], byAgentType: [['main', 8], ['sub-agent', 2]], topTools: [['mcp:claude_ai_Atlassian', 6], ['mcp:plugin_atlassian_atlassian', 3], ['Bash', 2]] };
  const show = async () => { render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(r2)} limits={null} budget={null} onBudget={() => {}} />); await screen.findByText('Top projects'); };
  it('projects: the full folder with ~ for home, the full path in the tooltip; temporary folders explained', async () => {
    await show();
    const a = screen.getByText('~/work/chat-test'), b = screen.getByText('~/play/chat-test');
    expect(a.closest('[title]')).toHaveAttribute('title', '/Users/me/work/chat-test');
    expect(b.closest('[title]')).toHaveAttribute('title', '/Users/me/play/chat-test');
    expect(screen.getByText('Background runs').closest('[title]')!.getAttribute('title')).toMatch(/temporary folder.*agents-view/i);
  });
  it('tools: MCP servers by their human names (as on the cards), the raw id in the tooltip', async () => {
    await show();
    expect(screen.queryByText(/^mcp:/)).toBeNull();
    expect(screen.getByText('MCP Atlassian (claude.ai)').closest('[title]')!.getAttribute('title')).toContain('mcp:claude_ai_Atlassian');
    expect(screen.getByText('MCP Atlassian')).toBeInTheDocument();
  });
  it('/cost is said to run about 5–15% higher', async () => {
    await show();
    expect(screen.getByText(/about 5–15% higher/)).toBeInTheDocument();
    expect(screen.queryByText(/5–10%/)).toBeNull();
  });
});

import { tickLabel } from './Usage';
describe('Cost by day axis labels', () => {
  it('a tiny max (a day of Haiku cache reads) keeps distinct labels, never "<$0.01" on every line', () => {
    const t = niceTicks(0.003);
    const step = t[1] - t[0];
    expect(t.map(v => tickLabel(v, step))).toEqual(['$0', '$0.001', '$0.002', '$0.003']);
  });
  it('round dollars stay short; cents keep two digits; thousands are grouped', () => {
    expect([0, 50, 100, 150].map(v => tickLabel(v, 50))).toEqual(['$0', '$50', '$100', '$150']);
    expect([0, 2.5, 5].map(v => tickLabel(v, 2.5))).toEqual(['$0', '$2.50', '$5.00']);
    expect(tickLabel(2000, 1000)).toBe('$2,000');
  });
});

describe('Usage plan line carries each window\'s $ when $ is shown', () => {
  it('the % chips keep the "$ per 1%" tooltip; never visible text', async () => {
    const now = Date.now();
    const lim = { ts: now, fiveHour: { usedPct: 20, resetsAt: now + 3_600_000 }, sevenDay: { usedPct: 25, resetsAt: now + 5 * 86_400_000 }, stale: false };
    const { container } = render(<Usage load={vi.fn().mockResolvedValue({ ...report, windowCost: { fiveHour: 10, sevenDay: 150 } })} limits={lim} budget={null} onBudget={() => {}} plan={pd('team', 200)} />);
    await waitFor(() => expect(container.querySelectorAll('.plansum .ps-lim')).toHaveLength(2));
    const tips = [...container.querySelectorAll('.plansum .ps-lim')].map(e => (e as HTMLElement).title);
    expect(tips[0]).toContain('$10.00 at API prices in Claude Code this window ≈ $0.50 per 1%');
    expect(tips[1]).toContain('$150.00 at API prices in Claude Code this window ≈ $6.00 per 1%');
    expect(container.textContent).not.toContain('per 1%');
  });
});

import { usageUrl } from './Usage';
describe('usageUrl', () => {
  it('sends the offset and the zone name, so days across a daylight-saving switch still start at local midnight', () => {
    const url = usageUrl(14);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(url).toBe(`/api/usage?days=14&tz=${new Date().getTimezoneOffset()}&tzName=${encodeURIComponent(zone)}`);
  });
});

describe('Usage — by task and the weekly planner', () => {
  const NOW = Date.now();
  const byTask = { today: [], d7: [], d30: [{ key: 'ticket:ABC-615', kind: 'ticket', label: 'ABC-615', costUsd: 9, tokens: 112, lastActive: NOW - 500, sessions: [{ id: 'T1', name: 'ABC-615 : desk', project: '/w/a', costUsd: 9, tokens: 112, lastActive: NOW - 500 }] }] };
  const rep = { ...report, byTask, windowTop: { sevenDay: [{ id: 'T1', name: 'ABC-615 : desk', costUsd: 9 }] }, windowCost: { sevenDay: 12 } };
  const limits = { ts: NOW, stale: false, sevenDay: { usedPct: 40, resetsAt: NOW + 3 * 86_400_000 }, forecast: { sevenDay: { ratePctPerHour: 0.2, runsOutAt: null, beforeReset: false } } };
  it('a "By task" card; a session in it opens through onOpenSession', async () => {
    const onOpen = vi.fn();
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(rep)} limits={null} budget={null} onBudget={() => {}} onOpenSession={onOpen} />);
    expect(await screen.findByText('By task')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /ABC-615/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ABC-615 : desk' }));
    expect(onOpen).toHaveBeenCalledWith('T1');
  });
  it('the weekly planner is gone from Usage (Analysis → week split answers who used the week)', async () => {
    render(<Usage load={vi.fn().mockResolvedValue(rep)} limits={limits} budget={null} onBudget={() => {}} plan={pd('team', 200)} />);
    await screen.findByText('By task');
    expect(screen.queryByText('Biggest users this week')).toBeNull();
  });
  it('an older server without byTask: no card, nothing breaks', async () => {
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} />);
    await screen.findByText('Top projects');
    expect(screen.queryByText('By task')).toBeNull();
  });
});

import { barGap, labelEvery } from './Usage';
describe('Usage by day on a narrow screen', () => {
  it('the gap between bars shrinks with the slot, so a phone still shows bars, not hairlines', () => {
    expect(barGap(28)).toBe(3);
    expect(barGap(7.6)).toBeLessThanOrEqual(1);
    expect(7.6 - 2 * barGap(7.6)).toBeGreaterThan(5);
  });
  it('day labels keep at least 56px apart', () => {
    expect(labelEvery(28)).toBe(2);
    expect(labelEvery(7.6)).toBe(8);
  });
});

describe('names match Analysis', () => {
  it('the home folder reads "Home folder (~)" in Top projects, as in Analysis', async () => {
    const { projectRow } = await import('./Usage');
    expect(projectRow(['/Users/me', 2])[0]).toBe('Home folder (~)');
    expect(projectRow(['/Users/me/shop', 2])[0]).toBe('~/shop');
  });
});

describe('Usage: a limit window past its reset, and the budget box', () => {
  it('a window past its reset reads "reset" (as the header and Analysis say), not its old % and a past reset time', async () => {
    const now = Date.now();
    const lim = { ts: now - 3 * 3_600_000, stale: false, fiveHour: { usedPct: 97, resetsAt: now - 3_600_000 }, sevenDay: { usedPct: 40, resetsAt: now - 1000 } };
    const { container } = render(<Usage load={vi.fn().mockResolvedValue(report)} limits={lim} budget={null} onBudget={() => {}} plan={pd('max', null, false)} />);
    await waitFor(() => expect(container.querySelector('.plansum')).not.toBeNull());
    expect(container.querySelector('.plansum')!.textContent).toMatch(/Session reset.*Week reset/);
    expect(container.querySelector('.plansum')!.textContent).not.toContain('97%');
    const tile = [...container.querySelectorAll('.ktiles > div')].find(d => d.querySelector('h3')?.textContent === 'Weekly limit')!;
    expect(tile.textContent).toMatch(/reset/i);
    expect(tile.textContent).not.toContain('40%');
  });
  it('a typo in the budget is explained and saves nothing; "$25" is 25', async () => {
    const onBudget = vi.fn();
    render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={40} onBudget={onBudget} />);
    const input = await screen.findByLabelText('Daily budget') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '25,5' } }); fireEvent.blur(input);
    expect(onBudget).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/number of dollars/);
    fireEvent.change(input, { target: { value: '$25' } }); fireEvent.blur(input);
    expect(onBudget).toHaveBeenCalledWith(25);
  });
  it('the box follows a budget set elsewhere (Settings) and a click in and out does not clear it', async () => {
    const onBudget = vi.fn();
    const { rerender } = render(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={onBudget} />);
    const input = await screen.findByLabelText('Daily budget') as HTMLInputElement;
    rerender(<Usage plan={SHOWN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={25} onBudget={onBudget} />);
    expect(input.value).toBe('25');
    fireEvent.focus(input); fireEvent.blur(input);
    expect(onBudget).not.toHaveBeenCalled();
  });
});
