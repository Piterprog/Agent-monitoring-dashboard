import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { Md } from './Markdown';
import { parseReport } from './CommandReport';

/** what Claude Code's /usage prints (its own words; numbers made up) */
const USAGE = `You are currently using your subscription to power your Claude Code usage

Current session: 23% used · resets Dec 6 at 1:20pm (Europe/Berlin)
Current week (all models): 84% used · resets Dec 6 at 6pm (Europe/Berlin)
Current week (Sonnet): 3% used · resets Dec 6 at 6pm (Europe/Berlin)

What's contributing to your usage?
Approximate · sessions on this machine only · shares overlap

Last 24h · 516 requests · 5 sessions
  81%  Start fresh when you switch tasks · run /clear
  24%  See what fills your context · run /context
  14%  Check which model "general-purpose" subagents use
  Top skills: /superpowers:systematic-debugging 2%
  Top MCP servers: claude-in-chrome 3%, logview 3%, jenkins 1%`;

describe('command reports (/usage and the like) in the chat', () => {
  it('reads limits, shares and tops out of the text', () => {
    const r = parseReport(USAGE)!;
    expect(r.filter(b => b.t === 'meter')).toEqual([
      { t: 'meter', label: 'Current session', pct: 23, reset: 'Dec 6 at 1:20pm (Europe/Berlin)' },
      { t: 'meter', label: 'Current week (all models)', pct: 84, reset: 'Dec 6 at 6pm (Europe/Berlin)' },
      { t: 'meter', label: 'Current week (Sonnet)', pct: 3, reset: 'Dec 6 at 6pm (Europe/Berlin)' },
    ]);
    expect(r.find(b => b.t === 'share')).toEqual({ t: 'share', pct: 81, text: 'Start fresh when you switch tasks', hint: 'run /clear' });
    expect(r.find(b => b.t === 'tops' && b.label === 'Top MCP servers')).toEqual({ t: 'tops', label: 'Top MCP servers', items: [{ name: 'claude-in-chrome', pct: 3 }, { name: 'logview', pct: 3 }, { name: 'jenkins', pct: 1 }] });
    expect(r.find(b => b.t === 'head' && b.text === "What's contributing to your usage?")).toMatchObject({ sub: 'Approximate · sessions on this machine only · shares overlap' });
  });

  it('an ordinary answer is not a report', () => {
    expect(parseReport('I fixed the bug.\n\n- 1 file changed\n- tests pass')).toBeNull();
    expect(parseReport('Coverage went from 80% to 85% after the change.')).toBeNull();
  });

  it('draws it: a bar per limit with its % and reset, a bar per share, the command as code', () => {
    const { container } = render(<Md text={USAGE} />);
    const meters = screen.getAllByRole('meter');
    expect(meters).toHaveLength(3);
    expect(meters[1]).toHaveAttribute('aria-valuenow', '84');
    expect(meters[1]).toHaveAccessibleName('Current week (all models)');
    expect(meters[1]!.closest('.rp-meter')).toHaveClass('warn'); // 80 % and more
    expect(screen.getByText('84% used')).toBeInTheDocument();
    expect(screen.getByText(/Resets Dec 6 at 1:20pm/)).toBeInTheDocument();
    const share = screen.getByText('Start fresh when you switch tasks').closest('.rp-share')!;
    expect(within(share as HTMLElement).getByText('/clear').tagName).toBe('CODE');
    expect(container.querySelectorAll('.rp-share')).toHaveLength(3);
    expect(screen.getByText('claude-in-chrome')).toBeInTheDocument();
  });

  it('a table with a percentage column (/context) gets a bar in each of those cells', () => {
    const { container } = render(<Md text={'| Category | Tokens | Percentage |\n|---|---|---|\n| System prompt | 3.4k | 0.3% |\n| Messages | 120k | 12% |'} />);
    const bars = container.querySelectorAll('td .mdbar i');
    expect(bars).toHaveLength(2);
    expect((bars[1] as HTMLElement).style.width).toBe('12%');
  });
});
