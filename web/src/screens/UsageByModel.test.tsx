import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { Usage, dayModels, sharePct } from './Usage';
import { planDisplay } from '../plan';

const key = (back: number) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const m = (requests: number, tokens: number, costUsd: number) => ({ requests, tokens, costUsd, last: Date.now() });
const zero = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
const day = (back: number, byModel: Record<string, ReturnType<typeof m>>, newTokens: number) => {
  const costUsd = Object.values(byModel).reduce((a, x) => a + x.costUsd, 0);
  return { day: key(back), input: 0, output: newTokens, cacheWrite: 0, cacheRead: 0, costUsd, costByType: { ...zero, output: costUsd }, byModel };
};
// yesterday: a big Opus day; today: a small one, mostly Haiku
const byDay = [
  day(1, { 'claude-opus-5-5': m(40, 900_000, 90), 'claude-sonnet-5-5': m(5, 100_000, 10) }, 1_000_000),
  day(0, { 'claude-opus-5-5': m(2, 12_500, 1), 'claude-haiku-5-5': m(30, 350_000, 3) }, 362_500),
];
const report = { byDay, byProject: [], bySession: [], byAgentType: [], topTools: [], cacheSavedUsd: 0,
  byModel: [{ model: 'claude-opus-5-5', requests: 42, tokens: 912_500, costUsd: 91, last: 1 }, { model: 'claude-sonnet-5-5', requests: 5, tokens: 100_000, costUsd: 10, last: 1 }, { model: 'claude-haiku-5-5', requests: 30, tokens: 350_000, costUsd: 3, last: 1 }],
  totals: { today: { costUsd: 4, tokens: 362_500 }, d7: { costUsd: 104, tokens: 1_362_500 }, d30: { costUsd: 104, tokens: 1_362_500 } }, tokenMix: zero };
const PLAN = planDisplay({ plan: 'max', planPriceUsd: null, showCost: false }, null);
const show = () => render(<Usage plan={PLAN} load={vi.fn().mockResolvedValue(report)} limits={null} budget={null} onBudget={() => {}} />);

describe('Usage by day: which model worked, and today at a glance', () => {
  it('dayModels groups a day by model name, biggest first, with its family', () => {
    expect(dayModels(byDay[1])).toEqual([
      { name: 'Haiku 5.5', family: 'haiku', costUsd: 3, tokens: 350_000, requests: 30 },
      { name: 'Opus 5.5', family: 'opus', costUsd: 1, tokens: 12_500, requests: 2 },
    ]);
    // an old report without byModel has no models, not a crash
    expect(dayModels({ ...byDay[1], byModel: undefined })).toEqual([]);
  });

  it('sharePct never says 100% while something else has a share, and says <1% for a sliver', () => {
    expect(sharePct(13_681, 13_700)).toBe('>99%');
    expect(sharePct(5, 5)).toBe('100%');
    expect(sharePct(0.1, 100)).toBe('<1%');
    expect(sharePct(0, 100)).toBe('0%');
    expect(sharePct(75, 100)).toBe('75%');
  });

  it('sharePct: a part equal to the whole up to float error is 100%, not >99%', () => {
    expect(sharePct(0.1315 + (0.4587 + 0.219), 0.1315 + 0.4587 + 0.219)).toBe('100%');
  });

  it('a day with tokens but no price (unknown model) still lists its model, not "no usage"', async () => {
    const free = { ...report, byDay: [day(0, { 'claude-mystery-1': m(3, 12_000, 0) }, 12_000)] };
    const { container } = render(<Usage plan={PLAN} load={vi.fn().mockResolvedValue(free)} limits={null} budget={null} onBudget={() => {}} />);
    await screen.findByText('Usage by day');
    const tip = [...container.querySelectorAll('.uchart rect.dayhit')].at(-1)!.querySelector('title')!.textContent!;
    expect(tip).not.toContain('no usage');
    expect(tip).toContain('Mystery 1 · ');
  });

  it('a report without per-day models (older server) opens the chart by token type', async () => {
    const old = { ...report, byDay: byDay.map(({ byModel: _m, ...d }) => d) };
    render(<Usage plan={PLAN} load={vi.fn().mockResolvedValue(old)} limits={null} budget={null} onBudget={() => {}} />);
    const card = (await screen.findByText('Usage by day')).closest('.card') as HTMLElement;
    expect(within(card).getByRole('button', { name: 'Token types' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the chart is coloured by model by default, with a model legend; Token types brings the old view back', async () => {
    const { container } = show();
    const card = (await screen.findByText('Usage by day')).closest('.card') as HTMLElement;
    const modelsBtn = within(card).getByRole('button', { name: 'Models' });
    expect(modelsBtn.getAttribute('aria-pressed')).toBe('true');
    const fams = [...container.querySelectorAll('.uchart rect[data-family]')].map(r => r.getAttribute('data-family'));
    expect(new Set(fams)).toEqual(new Set(['opus', 'sonnet', 'haiku']));
    expect([...card.querySelectorAll('.legend span')].map(s => s.textContent)).toEqual(['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']);
    fireEvent.click(within(card).getByRole('button', { name: 'Token types' }));
    expect(container.querySelector('.uchart rect[data-family]')).toBeNull();
    expect([...card.querySelectorAll('.legend span')].map(s => s.textContent)).toEqual(['output', 'cache write', 'cache read', 'input']);
  });

  it("today is labelled in the chart's own unit (its share), even when its bar is tiny", async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    expect(container.querySelector('.uchart .todaylab')!.textContent).toBe('Today · 4%');
  });

  it('a whole-height hover area per day tells the tokens, the share and each model', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    const hits = [...container.querySelectorAll('.uchart rect.dayhit')];
    expect(hits).toHaveLength(30);
    const tip = hits[hits.length - 1].querySelector('title')!.textContent!;
    expect(tip).toMatch(/^Today · /);
    expect(tip).toContain('362.5k tokens');
    expect(tip).toContain('4% of the period');
    expect(tip).toContain('Haiku 5.5 · 75% of the day');
    expect(tip).toContain('Opus 5.5 · 25% of the day');
  });

  it('the tooltip lists models in the legend order and says what the shares are of; the last axis label stays inside', async () => {
    const { container } = show();
    await screen.findByText('Usage by day');
    const tip = [...container.querySelectorAll('.uchart rect.dayhit')].at(-1)!.querySelector('title')!.textContent!;
    expect(tip.split('\n')[0]).toMatch(/· 4% of the period's usage$/);
    // Opus before Haiku, as in the legend (family order), each "of the day"
    expect(tip.split('\n').slice(1)).toEqual(['Opus 5.5 · 25% of the day · 2 req', 'Haiku 5.5 · 75% of the day · 30 req']);
    const labels = [...container.querySelectorAll('.uchart text.dlab')];
    expect(labels.at(-1)!.getAttribute('text-anchor')).toBe('end');
  });
});
