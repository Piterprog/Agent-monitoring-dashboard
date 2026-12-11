import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { AutonomyReport, LimitPaceReport, ModelMixReport, OutcomesReport } from '@av/shared';
import { OutcomesCard } from './Outcomes';
import { ModelMixCard } from './ModelMix';
import { PaceCard } from './Pace';
import { AutonomyCard } from './Autonomy';

const NOW = Date.now(), H = 3_600_000, DAY = 86_400_000;
const fam = (opus: number) => ({ opus, sonnet: 0, haiku: 0, fable: 0, other: 0 });

describe('Analysis cards say what they show (design review)', () => {
  it('nothing shipped reads as a fact about what was seen, not as an alarm', () => {
    const r: OutcomesReport = { counts: { pr: 0, commit: 0, edited: 81, explored: 2, abandoned: 0 }, sessions: [] };
    render(<OutcomesCard r={r} />);
    expect(screen.getByText('No commits or pull requests seen')).toBeInTheDocument();
    expect(screen.queryByText(/Shipped 0 of/)).toBeNull();
  });
  it('with something shipped it still says "Shipped N of M"', () => {
    const r: OutcomesReport = { counts: { pr: 1, commit: 2, edited: 3, explored: 0, abandoned: 0 }, sessions: [] };
    render(<OutcomesCard r={r} />);
    expect(screen.getByText('Shipped 3 of 6')).toBeInTheDocument();
  });
  it('short sessions with no changes are named for what they are, not "Abandoned"', () => {
    const r: OutcomesReport = { counts: { pr: 1, commit: 0, edited: 2, explored: 0, abandoned: 5 }, sessions: [] };
    const { container } = render(<OutcomesCard r={r} />);
    expect(container.textContent).toMatch(/Short, no changes/);
    expect(container.textContent).not.toMatch(/Abandoned/);
  });
  it('a shipped session names its project, so two with one name read apart', () => {
    const one = (id: string, project: string) => ({ id, name: 'Fix flaky test', project, outcome: 'commit' as const, commits: 1, prs: 0, edits: 1, durationMs: 60_000 });
    const r: OutcomesReport = { counts: { pr: 0, commit: 2, edited: 0, explored: 0, abandoned: 0 }, sessions: [one('A', 'web-shop'), one('B', 'infra')] };
    const { container } = render(<OutcomesCard r={r} />);
    const rows = [...container.querySelectorAll('.oships li')].map(li => li.textContent);
    expect(rows[0]).toMatch(/web-shop/); expect(rows[1]).toMatch(/infra/);
  });
  it('a shipped session’s link carries its whole name (it is cut on a narrow card)', () => {
    const name = 'A very long session name about refactoring the checkout totals';
    const r: OutcomesReport = { counts: { pr: 0, commit: 1, edited: 0, explored: 0, abandoned: 0 }, sessions: [{ id: 'S', name, outcome: 'commit', commits: 1, prs: 0, edits: 3, durationMs: 60_000 }] };
    render(<OutcomesCard r={r} onOpenSession={() => {}} />);
    expect(screen.getByRole('button', { name })).toHaveAttribute('title', name);
  });
  it('one day of weekly limit readings: a note, not an axis with a single 1 px bar', () => {
    const r: ModelMixReport = { days: [{ day: '2026-12-01', byFamily: fam(0.5), burnPct: null }, { day: '2026-12-02', byFamily: fam(0.5), burnPct: 1 }], total: fam(1), burnKnown: true, opusWork: [] };
    const { container } = render(<ModelMixCard r={r} />);
    expect(container.querySelector('.burnchart svg')).toBeNull();
    expect(screen.getByText(/One day of readings so far/)).toBeInTheDocument();
  });
  it('the run-out chart names its two dashed lines', () => {
    const r: LimitPaceReport = { since: NOW - DAY, past: [], current: { fiveHour: { window: 'fiveHour', start: NOW - 3 * H, resetsAt: NOW + 2 * H, usedPct: 40, points: [{ ts: NOW - H, usedPct: 20 }, { ts: NOW, usedPct: 40 }], forecast: { ratePctPerHour: 20, runsOutAt: NOW + 3 * H, beforeReset: false }, atResetPct: 80 } } };
    const { container } = render(<PaceCard r={r} now={NOW} />);
    const legend = container.querySelector('.plegend')!;
    expect(legend.textContent).toMatch(/Even pace/);
    expect(legend.textContent).toMatch(/Forecast/);
  });
  it('the autonomy charts say their unit', () => {
    const r: AutonomyReport = { weeks: [{ week: '2026-11-23', prompts: 10, medianTools: 3, maxRun: 40 }, { week: '2026-11-30', prompts: 5, medianTools: 6, maxRun: 37 }] };
    render(<AutonomyCard r={r} />);
    expect(screen.getByText('Longest run without you (tool calls)')).toBeInTheDocument();
  });
});

describe('PaceCard past weeks', () => {
  it('each past week draws a line (the chart style reaches it), not a filled black shape', async () => {
    const fs = await import('node:fs'); const path = await import('node:path');
    const css = fs.readFileSync(path.join(__dirname, '../../styles/analysis.css'), 'utf8');
    expect(css).toMatch(/\.pastw \.pline\{[^}]*stroke:var\(--a-line\)[^}]*fill:none/);
    expect(css).toMatch(/\.pastw \.even\{[^}]*stroke-dasharray[^}]*fill:none/);
  });
});

describe('paceVerdict', () => {
  it('never says "on even pace" and "runs out before the reset" without the reason', async () => {
    const { paceVerdict } = await import('./Pace');
    const H3 = 3_600_000, now = Date.UTC(2026, 11, 9, 10);
    const w = { window: 'fiveHour', start: now - 2.5 * H3, resetsAt: now + 2.5 * H3, usedPct: 50, points: [], atResetPct: 100,
      forecast: { ratePctPerHour: 40, runsOutAt: now + H3, beforeReset: true } } as never;
    expect(paceVerdict(w, now)).toMatch(/^on even pace, but faster lately · at this pace it runs out/);
  });
});

