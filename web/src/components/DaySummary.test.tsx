import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { DaySummary as Day } from '@av/shared';
import { DaySummary, dayText, shiftDate } from './DaySummary';

const MIN = 60_000, H = 3_600_000;
const day = (p: Partial<Day> = {}): Day => ({
  date: '2026-11-30', from: 0, to: 0, today: true, oldest: '2026-11-17',
  sessions: [
    { id: 'S1', name: 'Fix login', project: 'alpha', cwd: '/w/alpha', firstAt: 0, lastAt: 0, activeMs: H + 20 * MIN, costUsd: 3.1, tokens: 1_200_000, cacheReadTokens: 9e6, subAgents: 3, edits: 8, files: 3 },
    { id: 'S2', name: 'Docs', project: 'beta', cwd: '/w/beta', firstAt: 0, lastAt: 0, activeMs: 12 * MIN, costUsd: 0.42, tokens: 30_000, cacheReadTokens: 0, subAgents: 0, edits: 0, files: 0 },
  ],
  totals: { sessions: 2, activeMs: H + 32 * MIN, costUsd: 3.52, tokens: 1_230_000, cacheReadTokens: 9e6, subAgents: 3, edits: 8, files: 3 },
  unfinished: [{ id: 'S3', name: 'Deploy', project: 'infra', reason: 'input', agents: 0, open: true }, { id: 'S1', name: 'Fix login', project: 'alpha', reason: 'agents', agents: 2, open: true }],
  busiestHour: { hour: 10, activeMs: 40 * MIN, costUsd: 2 },
  limits: { fiveHourMaxPct: 72, sevenDayEndPct: 33.4 },
  hasEdits: true, perToken: false, headline: 'Today: 2 sessions · $3.52 · 2 unfinished',
  ...p,
});

beforeEach(() => { try { localStorage.clear(); } catch { /* ignore */ } });

describe('shiftDate', () => {
  it('steps calendar days across months and years', () => {
    expect(shiftDate('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2024-03-01', -1)).toBe('2024-02-29');
  });
});

describe('dayText', () => {
  it('a clean plain-text / markdown summary for a standup', () => {
    const t = dayText(day());
    expect(t).toBe([
      '**Today (Mon, Nov 30)** — 2 sessions · 1h 32m worked · $3.52 API-equivalent · 1.2M tokens · 3 sub-agents · 8 edits in 3 files',
      'Busiest hour: 10:00–11:00 · Limits: 5-hour peak 72%, weekly 33% at day end',
      '',
      'Sessions:',
      '- Fix login (alpha) — 1h 20m · $3.10 · 3 sub-agents · 8 edits',
      '- Docs (beta) — 12m · $0.42',
      '',
      'Unfinished:',
      '- Deploy (infra) — waiting for input',
      '- Fix login (alpha) — 2 sub-agents still running',
    ].join('\n'));
  });

  it('an earlier day, an API key, no edits data, no limits, nothing unfinished', () => {
    const t = dayText(day({ today: false, date: '2026-11-29', perToken: true, hasEdits: false, limits: undefined, unfinished: [], busiestHour: null,
      sessions: [{ ...day().sessions[1], edits: undefined, files: undefined }], totals: { sessions: 1, activeMs: 12 * MIN, costUsd: 0.42, tokens: 30_000, cacheReadTokens: 0, subAgents: 0 } }));
    expect(t).toBe(['**Sun, Nov 29** — 1 session · 12m worked · $0.42 spent · 30.0k tokens', '', 'Sessions:', '- Docs (beta) — 12m · $0.42'].join('\n'));
    expect(t).not.toMatch(/undefined|NaN|null/);
  });

  it('$ hidden (a plan without showCost): no $ anywhere, tokens stay', () => {
    const t = dayText(day({ showCost: false }));
    expect(t).not.toContain('$');
    expect(t).toContain('1.2M tokens');
    expect(t).toContain('- Docs (beta) — 12m\n');
  });

  it('a quiet day says so', () => {
    expect(dayText(day({ sessions: [], unfinished: [], busiestHour: null, limits: undefined, totals: { sessions: 0, activeMs: 0, costUsd: 0, tokens: 0, cacheReadTokens: 0, subAgents: 0 } })))
      .toBe('**Today (Mon, Nov 30)** — no Claude Code sessions');
  });
});

describe('DaySummary card', () => {
  const api = (d: Day | ((url: string) => Day)) => vi.fn((url: string) => Promise.resolve(typeof d === 'function' ? d(url) : d));

  it('$ hidden (a plan without showCost): the card shows no $; tokens stay', async () => {
    render(<DaySummary get={api(day({ showCost: false })) as never} onOpen={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Day summary' });
    expect(card.textContent).not.toContain('$');
    expect(within(card).getByText('1.2M')).toBeInTheDocument();
  });

  it('headline numbers, sessions with time and $, unfinished with Open buttons', async () => {
    localStorage.setItem('av-day-open', '1'); // the session list unfolded
    const onOpen = vi.fn();
    const get = api(day());
    render(<DaySummary get={get as never} onOpen={onOpen} />);
    const card = await screen.findByRole('region', { name: 'Day summary' });
    expect(get.mock.calls[0][0]).toMatch(/^\/api\/day\?tz=-?\d+&tzName=/);
    expect(get.mock.calls[0][0]).not.toMatch(/date=/);
    expect(within(card).getByText('Today')).toBeInTheDocument();
    expect(within(card).getByText('1h 32m')).toBeInTheDocument();
    expect(within(card).getByText('$3.52')).toBeInTheDocument();
    expect(within(card).getByText('10:00–11:00')).toBeInTheDocument();
    expect(within(card).getByText('72%')).toBeInTheDocument();
    const table = within(card).getByRole('table', { name: /sessions/i });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map(r => r.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/Fix login.*alpha.*1h 20m.*8 edits.*\$3\.10/)]));
    const opens = within(card).getAllByRole('button', { name: /^Open / });
    expect(opens).toHaveLength(2);
    fireEvent.click(opens[0]);
    expect(onOpen).toHaveBeenCalledWith('S3');
    expect(within(card).getByText(/waiting for input/)).toBeInTheDocument();
    expect(within(card).getByText(/2 sub-agents still running/)).toBeInTheDocument();
  });

  it('hierarchy: four primary numbers (time worked, sessions, tokens, edits) and a quieter secondary row; sentence-case labels', async () => {
    render(<DaySummary get={api(day({ showCost: false })) as never} onOpen={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Day summary' });
    const primary = card.querySelector('.dsum-kpis')!;
    expect([...primary.querySelectorAll('.dsum-kpi i')].map(e => e.textContent)).toEqual(['Time worked', 'Sessions', 'Tokens', 'Edits']);
    const secondary = card.querySelector('.dsum-more')!;
    expect([...secondary.querySelectorAll('i')].map(e => e.textContent)).toEqual(['Sub-agents', 'Busiest hour', '5-hour peak', 'Weekly limit']);
    // every label starts with a capital and has no other capitals but a leading number
    for (const l of card.querySelectorAll('.dsum-kpi i, .dsum-more i, .dsum-tbl th')) expect(l.textContent).toMatch(/^([A-Z0-9$][^A-Z]*)?$/);
  });

  it('$ is a primary number only when visible; the label says what it is', async () => {
    localStorage.setItem('av-day-open', '1'); // the session list unfolded
    const { unmount } = render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Day summary' });
    expect([...card.querySelectorAll('.dsum-kpis .dsum-kpi i')].map(e => e.textContent)).toContain('API-equivalent');
    expect(within(card).getByRole('columnheader', { name: '$' })).toBeInTheDocument();
    unmount();
    render(<DaySummary get={api(day({ showCost: false })) as never} onOpen={() => {}} />);
    const c2 = await screen.findByRole('region', { name: 'Day summary' });
    expect(within(c2).queryByRole('columnheader', { name: '$' })).toBeNull();
  });

  it('unfinished is a calm reminder (not a red stat): a sentence per session with Open', async () => {
    render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    const card = await screen.findByRole('region', { name: 'Day summary' });
    expect(card.querySelector('.kpi.warn')).toBeNull();
    const notes = card.querySelectorAll('.dsum-open li');
    expect([...notes].map(n => n.textContent)).toEqual([
      expect.stringMatching(/^Deploy in infra is waiting for input/),
      expect.stringMatching(/^Fix login in alpha has 2 sub-agents still running/),
    ]);
  });

  it('the collapse button is a real button with a label and a size', async () => {
    render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    const t = screen.getByRole('button', { name: /Show the day's sessions/ });
    expect(t.className).toMatch(/dsum-tog/);
    expect(t.querySelector('svg')).not.toBeNull();
  });

  it('‹ › step through the kept days: › stops at today, ‹ at the oldest kept day', async () => {
    const get = api(url => { const d = /date=([\d-]+)/.exec(url)?.[1]; return d ? day({ date: d, today: false }) : day(); });
    render(<DaySummary get={get as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await screen.findByText('Sun, Nov 29');
    expect(get.mock.calls.at(-1)![0]).toMatch(/date=2026-11-29/);
    expect(screen.getByRole('button', { name: 'Next day' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    await screen.findByText('Today');
    // at the oldest kept day ‹ is off
    get.mockImplementation(() => Promise.resolve(day({ date: '2026-11-17', oldest: '2026-11-17', today: false })));
    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Previous day' })).toBeDisabled());
  });

  it("starts folded: the numbers and what is still open show, the day's session list (the table below has them) waits for a click", async () => {
    render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    expect(screen.getByRole('button', { name: /Show the day's sessions/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('table', { name: "The day's sessions" })).toBeNull();
    expect(screen.getByRole('region', { name: 'Day summary' }).querySelectorAll('.dsum-open li').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Show the day's sessions/ }));
    expect(screen.getByRole('table', { name: "The day's sessions" })).toBeInTheDocument();
  });

  it('collapses to the headline line, and remembers it', async () => {
    const { unmount } = render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    fireEvent.click(screen.getByRole('button', { name: /Show the day's sessions/ }));
    const t = screen.getByRole('button', { name: /Hide the day's sessions/ });
    expect(t).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(t);
    expect(screen.queryByRole('table', { name: "The day's sessions" })).toBeNull();
    expect(screen.getByText('$3.52')).toBeInTheDocument();
    unmount();
    render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    expect(screen.getByRole('button', { name: /Show the day's sessions/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('Copy as text puts the summary on the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<DaySummary get={api(day()) as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    fireEvent.click(screen.getByRole('button', { name: 'Copy as text' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(dayText(day())));
    expect(await screen.findByText('✓ Copied')).toBeInTheDocument();
  });

  it('edits only with file-change data; limits only when the server sent them; spend wording with an API key', async () => {
    render(<DaySummary get={api(day({ hasEdits: false, limits: undefined, perToken: true })) as never} onOpen={() => {}} />);
    await screen.findByText('Today');
    expect(screen.queryByText('Edits')).toBeNull();
    expect(screen.queryByText(/5-hour peak/)).toBeNull();
    expect(screen.getByText('Spent')).toBeInTheDocument();
  });

  it('a quiet day and a failed load', async () => {
    render(<DaySummary get={api(day({ sessions: [], unfinished: [], busiestHour: null, totals: { sessions: 0, activeMs: 0, costUsd: 0, tokens: 0, cacheReadTokens: 0, subAgents: 0 } })) as never} onOpen={() => {}} />);
    expect(await screen.findByText(/Nothing yet today/)).toBeInTheDocument();
    // no row of zeros on a quiet day
    expect(screen.queryByText('Time worked')).toBeNull();
  });

  it('a failed load says so instead of showing zeros', async () => {
    render(<DaySummary get={vi.fn().mockRejectedValue(new Error('500')) as never} onOpen={() => {}} />);
    expect(await screen.findByText(/Could not load the day summary/)).toBeInTheDocument();
  });
});

describe('DaySummary: robustness', () => {
  it('an answer that is not a day summary is a failed load, not a crash', async () => {
    render(<DaySummary get={vi.fn().mockResolvedValue({ byDay: [] }) as never} onOpen={() => {}} />);
    expect(await screen.findByText(/Could not load the day summary/)).toBeInTheDocument();
  });
});
