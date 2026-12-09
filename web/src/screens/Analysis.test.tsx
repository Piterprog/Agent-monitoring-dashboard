import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { Analysis, analysisUrl, rangeLabel } from './Analysis';
import type { AutonomyReport, DelegationReport, LimitPaceReport, ModelMixReport, RhythmReport, WeekSplitReport } from '@av/shared';

const H = 3_600_000, DAY = 86_400_000;
const NOW = Date.now();
const fam = (opus: number, haiku = 0) => ({ opus, sonnet: 0, haiku, fable: 0, other: 0 });

const FULL: Record<string, unknown> = {
  pace: {
    since: NOW - 3 * DAY,
    current: {
      sevenDay: { window: 'sevenDay', start: NOW - 3 * DAY, resetsAt: NOW + 4 * DAY, usedPct: 42, points: [{ ts: NOW - 2 * DAY, usedPct: 20 }, { ts: NOW, usedPct: 42 }], forecast: { ratePctPerHour: 0.58, runsOutAt: NOW + 99 * H, beforeReset: false }, atResetPct: 98 },
      fiveHour: { window: 'fiveHour', start: NOW - 3 * H, resetsAt: NOW + 2 * H, usedPct: 80, points: [{ ts: NOW - H, usedPct: 50 }, { ts: NOW, usedPct: 80 }], forecast: { ratePctPerHour: 90, runsOutAt: NOW + 13 * 60_000, beforeReset: true }, atResetPct: 100 },
    },
    past: [{ start: NOW - 10 * DAY, resetsAt: NOW - 3 * DAY, finalPct: 72, peakDay: { day: '2026-11-24', pct: 40 }, partial: false, points: [{ ts: NOW - 9 * DAY, usedPct: 10 }, { ts: NOW - 4 * DAY, usedPct: 72 }] }],
  } satisfies LimitPaceReport,
  week: {
    windows: [{ start: NOW - 3 * DAY, resetsAt: NOW + 4 * DAY, usedPct: 42, current: true }, { start: NOW - 10 * DAY, resetsAt: NOW - 3 * DAY, usedPct: 72, current: false }],
    window: { start: NOW - 3 * DAY, resetsAt: NOW + 4 * DAY, current: true }, from: NOW - 3 * DAY, to: NOW, usedPct: 42, covered: true,
    byProject: [{ key: '/Users/me/repo', label: '/Users/me/repo', share: 0.75, pts: 31.5 }, { key: 'Temporary folders', label: 'Temporary folders', share: 0.25, pts: 10.5 }],
    byModel: [{ key: 'claude-opus-5-5', label: 'claude-opus-5-5', share: 1, pts: 42 }],
    bySession: [{ key: 'S1', label: 'Fix the login', share: 1, pts: 42 }],
  } satisfies WeekSplitReport,
  models: { days: [{ day: '2026-11-29', byFamily: fam(0.4), burnPct: null }, { day: '2026-11-30', byFamily: fam(0.5, 0.1), burnPct: 12 }, { day: '2026-12-01', byFamily: fam(0.2), burnPct: 5 }], total: fam(0.9, 0.1), opusWork: [{ type: 'main', share: 0.6, runs: 3, light: false }, { type: 'Explore', share: 0.25, runs: 12, light: true }, { type: 'general-purpose', share: 0.05, runs: 2, light: false }], burnKnown: true } satisfies ModelMixReport,
  rhythm: { days: [{ day: '2026-11-29', activeMin: 0 }, { day: '2026-11-30', activeMin: 95 }], prompts: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (d === 0 && h === 10 ? 4 : 0))), hot: [[0, 10]], totalPrompts: 4 } satisfies RhythmReport,
  autonomy: { weeks: [{ week: '2026-11-23', prompts: 10, medianTools: 3, maxRun: 40 }, { week: '2026-11-30', prompts: 5, medianTools: 6.5, maxRun: 120 }] } satisfies AutonomyReport,
  delegation: { agents: [{ name: 'Explore', runs: 3, activeMs: 5 * 60_000, share: 0.1 }], skills: [{ name: 'dataviz', runs: 2, activeMs: 60_000, share: 0.2 }], mcp: [{ name: 'claude-in-chrome', runs: 9, activeMs: 30_000, share: 0.05 }] } satisfies DelegationReport,
};
const EMPTY: Record<string, unknown> = {
  pace: { since: null, current: {}, past: [] },
  week: { windows: [], window: null, from: NOW - 7 * DAY, to: NOW, usedPct: null, covered: true, byProject: [], byModel: [], bySession: [] },
  models: { days: [{ day: '2026-11-30', byFamily: fam(0), burnPct: null }], total: fam(0), burnKnown: false, opusWork: [] },
  rhythm: { days: [{ day: '2026-11-30', activeMin: 0 }], prompts: Array.from({ length: 7 }, () => new Array(24).fill(0)), hot: [], totalPrompts: 0 },
  autonomy: { weeks: [{ week: '2026-11-30', prompts: 0, medianTools: 0, maxRun: 0 }] },
  delegation: { agents: [], skills: [], mcp: [] },
};
const loader = (data: Record<string, unknown>) => vi.fn(async (url: string) => data[/\/api\/analysis\/(\w+)/.exec(url)![1]] as never);

describe('Analysis load errors', () => {
  it('charts that cannot load say so once, with Retry, instead of Loading… forever', async () => {
    let fail = true;
    const ok = loader(FULL);
    const load = vi.fn(async (url: string) => { if (fail) throw new Error('500'); return ok(url); });
    render(<Analysis load={load} retentionDays={30} />);
    expect(await screen.findByText(/Some charts could not load/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(/Some charts could not load/)).toBeNull());
  });
});

describe('analysisUrl', () => {
  it('names the chart, the period and the viewer\'s zone', () => {
    const u = analysisUrl('models', 30);
    expect(u).toMatch(/^\/api\/analysis\/models\?days=30&tz=-?\d+/);
    expect(analysisUrl('week', 7, { window: 123 })).toContain('window=123');
    const r = analysisUrl('models', { from: '2026-11-23', to: '2026-11-27' });
    expect(r).toMatch(/from=2026-11-23&to=2026-11-27/);
    expect(r).not.toContain('days=');
  });
});

describe('rangeLabel', () => {
  it('short dates, one month written once, a single day alone', () => {
    expect(rangeLabel('2026-11-23', '2026-11-27')).toBe('23–27 Nov');
    expect(rangeLabel('2026-11-28', '2026-12-02')).toBe('28 Nov – 2 Dec');
    expect(rangeLabel('2026-11-27', '2026-11-27')).toBe('27 Nov');
    expect(rangeLabel('2025-12-30', '2026-01-02')).toBe('30 Dec 2025 – 2 Jan 2026');
  });
});

describe('Analysis tab', () => {
  it('the subtitle says what the whole page covers (not only limits)', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Estimated split of the 42% used/);
    expect(container.querySelector('.hf .psub')!.textContent).toBe('How your Claude Code work goes: limits, models, rhythm, delegation and outcomes.');
  });
  it('six charts in order, each titled by its question with a line on how it is computed', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Estimated split of the 42% used/);
    const qs = [...container.querySelectorAll('.acard h2')].map(h => h.firstChild!.textContent);
    expect(qs).toEqual([
      'Will I run out before the reset?', 'Where did this week go?', 'Am I spending Opus on work a cheaper model could do?',
      'What does my rhythm look like?', 'Am I delegating more, or babysitting?', 'Which agents, skills and MCP servers actually do the work?', 'Where did my sessions get to?', 'Where does time go to problems?', 'Your Claude Code stats',
    ]);
    for (const c of container.querySelectorAll('.acard')) expect(c.querySelector('.how')?.textContent?.length).toBeGreaterThan(20);
    // every chart is an accessible group with a title and a description
    // (an aria-label names it as well as a <title>, without the browser's own tooltip over the whole chart)
    for (const svg of container.querySelectorAll('svg.uchart')) { expect(svg.querySelector('title') ?? svg.getAttribute('aria-label')).toBeTruthy(); expect(svg.querySelector('desc')).not.toBeNull(); }
    expect(container.textContent).not.toContain('$');
  });

  it('shows real values: pace verdicts, the split in points of the limit, model shares, hot hours, autonomy and delegation', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Estimated split of the 42% used/);
    expect(screen.getByText(/runs out .*before the reset/)).toBeInTheDocument();
    expect(screen.getByText(/≈ 98% at the reset/)).toBeInTheDocument();
    expect(screen.getByText('~/repo')).toBeInTheDocument();
    expect(screen.getByText('32%')).toBeInTheDocument(); // 31.5 points of the 42% (exact in the tooltip)
    expect(screen.getByText(/Opus doing read-only work/)).toBeInTheDocument();
    expect(container.querySelectorAll('[data-chart=rhythm] svg.uchart path.hot')).toHaveLength(1);
    expect(screen.getByText('72%')).toBeInTheDocument(); // the past week's final %
    expect([...container.querySelectorAll('[data-chart=autonomy] text.bval')].map(t => t.textContent)).toContain('120');
    const del = container.querySelector('[data-chart=delegation]') as HTMLElement;
    expect(within(del).getByText('Explore')).toBeInTheDocument();
    fireEvent.click(within(del).getByRole('radio', { name: 'MCP servers' }));
    expect(within(del).getByText('9')).toBeInTheDocument();
    expect(container.textContent).not.toContain('$');
  });

  it('says on the card what the week split percentages are (points of the weekly limit), not only in the ⓘ', async () => {
    render(<Analysis load={loader(FULL)} retentionDays={30} />);
    expect(await screen.findByText(/Each bar: % of your weekly limit · 42% used in all/)).toBeInTheDocument();
  });
  it('each chart that follows the period says which one; the limit charts and the /stats card do not', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Each bar: % of your weekly limit/);
    const chip = (id: string) => container.querySelector(`[data-chart="${id}"] .aperiod`)?.textContent ?? null;
    for (const id of ['models', 'rhythm', 'autonomy', 'delegation', 'outcomes', 'friction']) expect(chip(id)).toBe('Last 30 days');
    for (const id of ['pace', 'week', 'ccstats']) expect(chip(id)).toBeNull();
    expect(container.textContent).not.toMatch(/charts 2–6/);
    fireEvent.click(screen.getByRole('radio', { name: '7d' }));
    await waitFor(() => expect(chip('rhythm')).toBe('Last 7 days'));
  });
  it('the model card answers with the Opus work by agent: one mix bar, the read-only kinds marked as ones a cheaper model could do', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelector('[data-chart=models] .mixbar')).not.toBeNull());
    const card = container.querySelector('[data-chart=models]')!;
    expect(card.querySelectorAll('.mixbar [data-family]').length).toBe(2);
    expect(card.textContent).toMatch(/25% of the period's usage was Opus doing read-only work/);
    const rows = [...card.querySelectorAll('.opuswork .abar')].map(r => r.textContent);
    expect(rows[0]).toMatch(/Main conversation.*60%.*3 sessions/);
    expect(rows[1]).toMatch(/Explore.*→ Haiku would do.*25%.*12 runs/);
    expect(rows[2]).not.toMatch(/Haiku would do/);
  });
  it('delegation: a verdict in words and weekly bars with their values written on them', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelector('[data-chart=autonomy] .wbars')).not.toBeNull());
    const card = container.querySelector('[data-chart=autonomy]')!;
    expect(card.textContent).toMatch(/This week: 6\.5 tool calls per prompt, up from 3 — you're delegating more/);
    const vals = (id: string) => [...card.querySelectorAll(`#${id} text.bval`)].map(t => t.textContent);
    expect(vals('au-med')).toEqual(['3', '6.5']);
    expect(vals('au-max')).toEqual(['40', '120']);
  });
  it('the week split is three separate blocks, each saying what it splits and in what unit', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelectorAll('[data-chart=week] .split').length).toBe(3));
    const heads = [...container.querySelectorAll('[data-chart=week] .split .split-h')].map(h => h.textContent);
    expect(heads).toEqual(['By projectwhich folder the work ran in% of limit', 'By modelwhich model did it% of limit', 'Top sessionswhich conversations% of limit']);
  });
  it('the model card is three framed blocks, each saying what it shows', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelectorAll('[data-chart=models] .ablock').length).toBe(3));
    const heads = [...container.querySelectorAll('[data-chart=models] .ablock .ablock-h')].map(h => h.textContent);
    expect(heads).toEqual(["Modelsshare of the period's usage", 'Opus work, by agentwho used Opus% of usage', 'Weekly limit burned per dayfrom your limit readings% of limit']);
    // no native tooltip over the whole burn chart (the bars have their own)
    expect(container.querySelector('[data-chart=models] .burnchart svg title')).toBeNull();
    expect(container.querySelector('[data-chart=models] .burnchart svg')!.getAttribute('aria-label')).toMatch(/Weekly limit % burned per day/);
  });
  it('rhythm reads without hovering: two framed blocks with their units, legends with numbers, an hour label every 3 hours', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelectorAll('[data-chart=rhythm] .ablock').length).toBe(2));
    const card = container.querySelector('[data-chart=rhythm]')!;
    expect([...card.querySelectorAll('.ablock-h .subq')].map(h => h.textContent)).toEqual(['Active time per day', 'Prompts by hour']);
    expect(card.querySelector('.rh-cal .hmlegend')!.textContent).toMatch(/^0.*1 h 35 m$/);
    expect(card.querySelector('.rh-hours .hmlegend')!.textContent).toMatch(/^0.*\d+ prompts$/);
    expect([...card.querySelectorAll('.rh-hours svg text.hl')].map(t => t.textContent)).toEqual(['00', '03', '06', '09', '12', '15', '18', '21']);
  });
  it('the burn chart starts at the first day with a limit reading', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelector('[data-chart=models] .burnchart')).not.toBeNull());
    const labels = [...container.querySelectorAll('[data-chart=models] .burnchart text.dlabel')].map(t => t.textContent);
    expect(labels).toEqual(['30 Nov', '1 Dec']);
  });
  it('a tooltip with the exact value on hover and on keyboard focus', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Estimated split of the 42% used/);
    const cell = container.querySelector('[data-chart=rhythm] rect.hm.s5, [data-chart=rhythm] rect[aria-label^="4 prompts"]') as SVGElement;
    fireEvent.mouseEnter(cell);
    expect(screen.getByRole('tooltip').textContent).toMatch(/4 prompts.*Mon 10:00–11:00.*95%/);
    fireEvent.mouseLeave(cell);
    const bar = container.querySelector('[data-chart=week] [data-mark]') as HTMLElement;
    fireEvent.focus(bar);
    expect(screen.getByRole('tooltip').textContent).toContain('31.5% of the limit');
  });

  it('honest empty states, and still no $', async () => {
    const { container } = render(<Analysis load={loader(EMPTY)} retentionDays={30} onSettings={() => {}} />);
    await screen.findByText(/No limit readings yet/);
    // one call to action (the Plan & limits card): the pace card points to it, and an empty burn chart is not drawn
    expect(screen.queryByRole('button', { name: /enable limits/i })).toBeNull();
    expect(container.querySelector('[data-chart=models] [aria-label="Weekly limit burned per day"]')).toBeNull();
    expect(screen.getByText(/No weekly limit reading: the last 7 days/)).toBeInTheDocument();
    expect(screen.getByText('No usage in this period.')).toBeInTheDocument();
    expect(screen.getByText('No activity in this period.')).toBeInTheDocument();
    expect(screen.getByText('No prompts in this period.')).toBeInTheDocument();
    expect(screen.getByText(/No sub-agents used in this period/)).toBeInTheDocument();
    expect(container.textContent).not.toContain('$');
  });

  it('the period selector: capped by retention, refetches charts 2–6 (not the pace)', async () => {
    const load = loader(FULL);
    render(<Analysis load={load} retentionDays={14} />);
    await screen.findByText(/Estimated split of the 42% used/);
    expect(screen.getByRole('radio', { name: '30d' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: '14d' })).toBeChecked();
    load.mockClear();
    fireEvent.click(screen.getByRole('radio', { name: '7d' }));
    await waitFor(() => expect(load.mock.calls.length).toBe(7));
    const urls = load.mock.calls.map(c => c[0]);
    expect(urls.every(u => u.includes('days=7'))).toBe(true);
    expect(urls.some(u => u.includes('/pace'))).toBe(false);
  });

  it('a custom from–to period: the charts ask for that range, say it on each card, and ✕ goes back to 30 days', async () => {
    const load = loader(FULL);
    const { container } = render(<Analysis load={load} retentionDays={30} />);
    await screen.findByText(/Each bar: % of your weekly limit/);
    fireEvent.click(screen.getByRole('button', { name: 'Custom…' }));
    const from = screen.getByLabelText('From') as HTMLInputElement, to = screen.getByLabelText('To') as HTMLInputElement;
    const d = (back: number) => { const x = new Date(); x.setDate(x.getDate() - back); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    // the fields only offer the kept history, up to today
    expect(from.min).toBe(d(29));
    expect(to.max).toBe(d(0));
    fireEvent.change(from, { target: { value: d(9) } });
    fireEvent.change(to, { target: { value: d(5) } });
    load.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(load.mock.calls.length).toBe(7));
    const urls = load.mock.calls.map(c => c[0]);
    expect(urls.every(u => u.includes(`from=${d(9)}`) && u.includes(`to=${d(5)}`) && !u.includes('days='))).toBe(true);
    const label = rangeLabel(d(9), d(5));
    await waitFor(() => expect(container.querySelector('[data-chart="rhythm"] .aperiod')!.textContent).toBe(label));
    // no preset is selected while a custom range is on
    expect(within(screen.getByRole('radiogroup', { name: 'Period' })).getAllByRole('radio').some(r => r.getAttribute('aria-checked') === 'true')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: `Clear the custom period ${label}` }));
    await waitFor(() => expect(container.querySelector('[data-chart="rhythm"] .aperiod')!.textContent).toBe('Last 30 days'));
  });
  it('Apply is refused when the range is backwards', async () => {
    render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Each bar: % of your weekly limit/);
    fireEvent.click(screen.getByRole('button', { name: 'Custom…' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-28' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-20' } });
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  });
  it('picks a previous weekly window', async () => {
    const load = loader(FULL);
    render(<Analysis load={load} retentionDays={30} />);
    await screen.findByText(/Estimated split of the 42% used/);
    load.mockClear();
    fireEvent.click(screen.getByRole('radio', { name: /^To / }));
    await waitFor(() => expect(load.mock.calls.some(c => String(c[0]).includes(`window=${NOW - 3 * DAY}`))).toBe(true));
  });
  it('values on the autonomy bars stay inside the chart (centred on their week, never past the right edge)', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelectorAll('[data-chart=autonomy] svg.uchart').length).toBe(2));
    for (const svg of container.querySelectorAll('[data-chart=autonomy] svg.uchart')) {
      const w = Number(svg.getAttribute('width'));
      for (const t of svg.querySelectorAll('text.bval, text.xl')) {
        expect(t.getAttribute('text-anchor')).toBe('middle');
        expect(Number(t.getAttribute('x'))).toBeLessThan(w - 8);
      }
    }
  });
  it('answers first: a strip of big numbers above the charts; how each chart is computed sits behind an ⓘ', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelector('.glance')).not.toBeNull());
    expect(container.querySelector('.glance')!.textContent).toContain('Weekly limit');
    const card = container.querySelector('[data-chart=week]') as HTMLElement;
    const info = within(card).getByRole('button', { name: /How this is computed/ });
    expect(info.getAttribute('aria-expanded')).toBe('false');
    expect(card.querySelector('.how')!.hasAttribute('hidden')).toBe(true);
    fireEvent.click(info);
    expect(card.querySelector('.how')!.hasAttribute('hidden')).toBe(false);
  });
  it('limit charts: the 5-hour axis keeps its edge labels inside; the week axis marks days at midnight with the name centred on the day', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Estimated split/);
    const panes = container.querySelectorAll('[data-chart=pace] svg.uchart');
    const five = [...panes[0].querySelectorAll('text.xt')];
    expect(five.at(-1)!.getAttribute('text-anchor')).toBe('end');
    expect(five[0].getAttribute('text-anchor')).toBe('start');
    const week = panes[1];
    const mid = [...week.querySelectorAll('line.dayl')].map(l => Number(l.getAttribute('x1')));
    expect(mid.length).toBeGreaterThan(4);
    for (const t of week.querySelectorAll('text.xt')) expect(t.getAttribute('text-anchor')).toBe('middle');
  });
  it('two sessions with the same name in "Top sessions" are told apart by their start day; each ⓘ names its chart', async () => {
    const twin = { ...FULL, week: { ...(FULL.week as object), bySession: [{ key: 'a', label: 'twin', share: 0.4, pts: 10, startedAt: Date.parse('2026-11-30T07:55') }, { key: 'b', label: 'twin', share: 0.2, pts: 5, startedAt: Date.parse('2026-11-29T10:54') }] } };
    const { container } = render(<Analysis load={loader(twin as never)} retentionDays={30} />);
    await screen.findByText(/Estimated split/);
    const tags = [...container.querySelectorAll('[data-chart=week] .abar .atag')].map(t => t.textContent);
    expect(tags).toHaveLength(2);
    expect(new Set(tags).size).toBe(2);
    const infos = [...container.querySelectorAll('.ainfo')].map(b => b.getAttribute('aria-label'));
    expect(new Set(infos).size).toBe(infos.length);
  });
  it('the week used before limit history began is said under the burn chart, not lost', async () => {
    const m = { ...(FULL.models as object), beforeHistory: { pct: 18, since: Date.parse('2026-11-30T15:37') } };
    const { container } = render(<Analysis load={loader({ ...FULL, models: m } as never)} retentionDays={30} />);
    await screen.findByText(/Estimated split/);
    expect(container.querySelector('[data-chart=models] .burnnote')!.textContent).toMatch(/^\+18% of that week's limit was used before limit history began \(Mon 30 Nov, 15:37\)/);
  });
  it('where sessions got to (shipped / edited / explored / abandoned) and where time goes to problems', async () => {
    const data = { ...FULL,
      outcomes: { counts: { pr: 1, commit: 2, edited: 3, explored: 1, abandoned: 4 }, sessions: [{ id: 'a', name: 'Fix login', outcome: 'pr', commits: 2, prs: 1, edits: 5, durationMs: 3_600_000 }] },
      friction: { errorsByTool: [{ tool: 'Bash', errors: 7, calls: 120 }, { tool: 'mcp__claude-in-chrome__computer', errors: 1, calls: 9 }], denied: 2, interrupted: 3 } };
    const { container } = render(<Analysis load={loader(data as never)} retentionDays={30} />);
    await screen.findByText(/Estimated split/);
    await waitFor(() => expect(container.querySelector('[data-chart=outcomes]')).not.toBeNull());
    const out = container.querySelector('[data-chart=outcomes]') as HTMLElement;
    expect(out.textContent).toMatch(/Shipped/);
    expect(out.textContent).toMatch(/3 of 11/);
    const fr = container.querySelector('[data-chart=friction]') as HTMLElement;
    expect(fr.textContent).toMatch(/Bash/);
    expect(fr.textContent).toMatch(/Failed tool calls, by tool/);
    expect(fr.textContent).toMatch(/7 failed of 120 · 5\.8%/);
    expect(fr.textContent).toMatch(/1 failed of 9 · 11%/);
    expect(fr.textContent).toMatch(/2 denied/);
    expect(fr.textContent).not.toContain('mcp__');
  });
});

import { planDisplay } from '../plan';
describe('Analysis → Plan & limits', () => {
  const lim = { ts: NOW, stale: false, fiveHour: { usedPct: 40, resetsAt: NOW + H }, sevenDay: { usedPct: 20, resetsAt: NOW + 3 * DAY } };
  it('the first card is the plan with every limit row, as /usage lists them', async () => {
    const onSettings = vi.fn();
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} limits={lim} plan={planDisplay({ plan: 'max', planPriceUsd: null }, null)} onSettings={onSettings} />);
    const first = container.querySelector('.agrid > .card')!;
    expect(first.classList.contains('limcard')).toBe(true);
    expect(within(first as HTMLElement).getByText('Current session')).toBeInTheDocument();
    expect(within(first as HTMLElement).getByText('★ Max · $100 / month')).toBeInTheDocument();
    fireEvent.click(within(first as HTMLElement).getByRole('button', { name: 'Change plan' }));
    expect(onSettings).toHaveBeenCalled();
  });
  it('no plan given (an older caller): no card, the charts still render', async () => {
    const { container } = render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await waitFor(() => expect(container.querySelector('.agrid > .card')).not.toBeNull());
    expect(container.querySelector('.limcard')).toBeNull();
  });
});

describe('Analysis: periods that exist, and an API key', () => {
  it('no 90d choice: history is kept 30 days at most', async () => {
    render(<Analysis load={loader(FULL)} retentionDays={30} />);
    await screen.findByText(/Estimated split of the 42% used/);
    expect(screen.queryByRole('radio', { name: '90d' })).toBeNull();
    expect(screen.getByRole('radio', { name: '30d' })).toBeEnabled();
  });
  it('an API key has no plan limits: the pace card says so instead of pointing to a card that is not there', async () => {
    render(<Analysis load={loader(EMPTY)} retentionDays={30} plan={planDisplay({ plan: 'api', planPriceUsd: null }, null)} />);
    expect(await screen.findByText(/An API key has no plan limits/)).toBeInTheDocument();
    expect(screen.queryByText(/Plan & limits above/)).toBeNull();
  });
});
