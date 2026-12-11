import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { DelegationReport, WeekSplitReport, ModelMixReport } from '@av/shared';
import { WeekSplitCard } from './WeekSplit';
import { DelegationCard } from './Delegation';
import { ModelMixCard } from './ModelMix';
import { HBars } from '../Usage';

// seen in the design review: every list scaled its bars to its own largest row, so 3% drew as long as 26%
const widths = (root: ParentNode, sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].map(e => e.style.width);
const NOW = Date.now(), DAY = 86_400_000;

describe('share bars are drawn against the whole (100%), not against the largest row', () => {
  it('Analysis → Where did this week go', () => {
    const r: WeekSplitReport = { windows: [], window: null, from: NOW - 7 * DAY, to: NOW, usedPct: null, covered: true,
      byProject: [{ key: 'a', label: 'a', share: 0.08, pts: null }, { key: 'b', label: 'b', share: 0.04, pts: null }], byModel: [], bySession: [] };
    const { container } = render(<WeekSplitCard r={r} pick={null} onPick={() => {}} />);
    expect(widths(container, '.abar .b>div').slice(0, 2)).toEqual(['8%', '4%']);
  });
  it('Analysis → Top sessions: "Background runs" is plain text, real sessions open', () => {
    const r: WeekSplitReport = { windows: [], window: null, from: NOW - 7 * DAY, to: NOW, usedPct: null, covered: true, byProject: [], byModel: [],
      bySession: [{ key: 'S1', label: 'Fix login', share: 0.6, pts: null }, { key: 'background', label: 'Background runs', share: 0.4, pts: null }] };
    render(<WeekSplitCard r={r} pick={null} onPick={() => {}} onOpenSession={() => {}} />);
    expect(screen.getByRole('button', { name: 'Fix login' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Background runs' })).toBeNull();
  });
  it('Analysis → which agents do the work (share of usage)', () => {
    const r: DelegationReport = { agents: [{ name: 'Explore', runs: 3, activeMs: 1, share: 0.004 }, { name: 'gp', runs: 2, activeMs: 1, share: 0.002 }], skills: [], mcp: [] };
    const { container } = render(<DelegationCard r={r} />);
    expect(widths(container, '.drow .b>div')).toEqual(['0.4%', '0.2%']);
  });
  it('Analysis → Opus work, by agent', () => {
    const r: ModelMixReport = { days: [{ day: '2026-11-30', byFamily: { opus: 0.6, sonnet: 0, haiku: 0, fable: 0, other: 0 }, burnPct: null }], total: { opus: 0.6, sonnet: 0.4, haiku: 0, fable: 0, other: 0 }, burnKnown: false,
      opusWork: [{ type: 'main', share: 0.5, runs: 1, light: false }, { type: 'Explore', share: 0.1, runs: 4, light: true }] };
    const { container } = render(<ModelMixCard r={r} />);
    expect(widths(container, '.fopus')).toEqual(['50%', '10%']);
  });
  it('Usage → a share list against 100%, a count list against its largest row', () => {
    const { container } = render(<HBars rows={[['a', 3], ['b', 1]]} fmt={String} full={100} />);
    expect(widths(container, '.hb .b>div')).toEqual(['3%', '1%']);
    const { container: c2 } = render(<HBars rows={[['a', 30], ['b', 10]]} fmt={String} />);
    expect(widths(c2, '.hb .b>div')).toEqual(['100%', '33.3333%']);
  });
});
