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
  Top MCP servers: claude-in-chrome 3%, acme-logs 3%, jenkins 1%`;

describe('command reports (/usage and the like) in the chat', () => {
  it('reads limits, shares and tops out of the text', () => {
    const r = parseReport(USAGE)!;
    expect(r.filter(b => b.t === 'meter')).toEqual([
      { t: 'meter', label: 'Current session', pct: 23, reset: 'Dec 6 at 1:20pm (Europe/Berlin)' },
      { t: 'meter', label: 'Current week (all models)', pct: 84, reset: 'Dec 6 at 6pm (Europe/Berlin)' },
      { t: 'meter', label: 'Current week (Sonnet)', pct: 3, reset: 'Dec 6 at 6pm (Europe/Berlin)' },
    ]);
    expect(r.find(b => b.t === 'share')).toEqual({ t: 'share', pct: 81, text: 'Start fresh when you switch tasks', hint: 'run /clear' });
    expect(r.find(b => b.t === 'tops' && b.label === 'Top MCP servers')).toEqual({ t: 'tops', label: 'Top MCP servers', items: [{ name: 'claude-in-chrome', pct: 3 }, { name: 'acme-logs', pct: 3 }, { name: 'jenkins', pct: 1 }] });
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

  it('/context: the tokens line becomes a meter, and a table whose percentages add up to the whole gets one stacked bar with a legend', () => {
    const ctx = '## Context Usage\n\n**Model:** claude-opus-5-5  \n**Tokens:** 505.8k / 1m (51%)\n\n### Estimated usage by category\n\n| Category | Tokens | Percentage |\n|---|---|---|\n| System prompt | 4.3k | 0.4% |\n| Messages | 481.7k | 48.2% |\n| Free space | 461.2k | 46.1% |\n| Autocompact buffer | 33k | 3.3% |';
    const { container } = render(<Md text={ctx} />);
    const m = screen.getByRole('meter', { name: 'Context used' });
    expect(m).toHaveAttribute('aria-valuenow', '51');
    const stack = container.querySelector('.mdstack')!;
    expect(stack.querySelectorAll('.mdseg')).toHaveLength(4);
    expect(within(stack.parentElement as HTMLElement).getByText('Messages')).toBeInTheDocument(); // in the legend
    // a table of percentages that are not parts of one whole: no stacked bar
    const { container: c2 } = render(<Md text={'| Tool | Errors |\n|---|---|\n| Bash | 12% |\n| Edit | 3% |'} />);
    expect(c2.querySelector('.mdstack')).toBeNull();
  });

  it('table headers never break inside a word; long cells (paths) may', () => {
    const { container } = render(<Md text={'| Type | Path | Tokens |\n|---|---|---|\n| AutoMem | /Users/me/.claude/projects/some-very-long-project-name/memory/MEMORY.md | 4.1k |'} />);
    const tds = container.querySelectorAll('td');
    expect(tds[1]).toHaveClass('mdlong');
    expect(tds[0]).not.toHaveClass('mdlong');
  });

  it('a table with a percentage column (/context) gets a bar in each of those cells', () => {
    const { container } = render(<Md text={'| Category | Tokens | Percentage |\n|---|---|---|\n| System prompt | 3.4k | 0.3% |\n| Messages | 120k | 12% |'} />);
    const bars = container.querySelectorAll('td .mdbar i');
    expect(bars).toHaveLength(2);
    expect((bars[1] as HTMLElement).style.width).toBe('12%');
  });
});

/** what Claude Code's /context prints in a chat, as stored (its colors stripped) */
const CONTEXT = `Context usage
⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛀ ⛁ ⛁   Opus 5.5
⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁   claude-opus-5-5
⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁   232.4k/400k tokens (58%)
⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁
⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁   Estimated tokens by category
⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛁ ⛶ ⛶ ⛶   ⛁ System prompt: 4.3k (1%)
⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶   ⛁ System tools: 13.8k (3%)
⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶   ⛁ MCP tools: 9.2k (2%)
⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶ ⛶   ⛁ MCP server instructions: 4.1k (1%)
⛶ ⛶ ⛝ ⛝ ⛝ ⛝ ⛝ ⛝ ⛝ ⛝   ⛁ Custom agents: 1.5k (0.4%)
                      ⛁ Skills: 9.9k (2%)
                      ⛁ Messages: 189.5k (47%)
                      ⛶ Free space: 134.6k (34%)
                      ⛝ Autocompact buffer: 33k (8%)

Auto-compact window:  auto (400k tokens)

280 MCP tools (loaded on-demand) · 21 agents · 107 skills
/context all to expand

 Suggestions
 ℹ Read results using 74.3k tokens (19%) → save ~22.3k
   Use offset and limit parameters to read only the sections you need. Avoid re-reading entire files when you only need a few lines.`;

describe('/context', () => {
  it('is drawn like Claude Code: a colored grid, the model and total, the categories with their colors, the suggestions', () => {
    const { container } = render(<Md text={CONTEXT} />);
    const ctx = container.querySelector('.cx')!;
    expect(ctx).not.toBeNull();
    expect(ctx.textContent).not.toMatch(/[⛁⛀⛶⛝]/); // no raw glyphs
    expect(within(ctx as HTMLElement).getByText('Opus 5.5')).toBeInTheDocument();
    expect(ctx.querySelector('.cx-total')!.textContent).toBe('232.4k / 400k tokens · 58%');
    const cells = ctx.querySelectorAll('.cx-grid i');
    expect(cells.length).toBe(100);
    expect(ctx.querySelectorAll('.cx-grid i.k-messages').length).toBe(47);
    expect(ctx.querySelectorAll('.cx-grid i.k-buffer').length).toBe(8);
    expect(ctx.querySelectorAll('.cx-grid i.k-custom-agents').length).toBe(1); // a small one still shows
    const rows = [...ctx.querySelectorAll('.cx-leg li')].map(li => li.textContent);
    expect(rows).toContain('Messages189.5k47%');
    expect(rows).toContain('Custom agents1.5k0.4%');
    expect(ctx.querySelector('.cx-leg li.k-messages .cx-sw')).not.toBeNull();
    expect(ctx.textContent).toContain('Auto-compact window: auto (400k tokens)');
    expect(ctx.querySelector('.cx-tip b')!.textContent).toBe('Read results using 74.3k tokens (19%)');
    expect(ctx.querySelector('.cx-tip')!.textContent).toContain('save ~22.3k');
  });
  it('other text is left alone', () => {
    const { container } = render(<Md text={'Context usage is fine, nothing to see'} />);
    expect(container.querySelector('.cx')).toBeNull();
  });
});
