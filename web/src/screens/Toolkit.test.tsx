import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Toolkit, forgetToolkitScan } from './Toolkit';
import { planDisplay } from '../plan';
import type { PlanId } from '@av/shared';

const tk = { mcp: [
  { name: 'jenkins', source: 'user', type: 'http', status: 'connected', calls: 10, errors: 1, p50ms: 700, sessions: 3, lastUsed: Date.now(), statusAt: Date.now(), tools: [{ name: 'getJob', calls: 7 }, { name: 'getBuildLog', calls: 3 }], instructions: 'Inspect Jenkins builds and logs.' },
  { name: 'plugin_design_asana', source: 'plugin', type: null, status: 'failed', calls: 0, errors: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: Date.now(), tools: [] },
  { name: 'plugin_engineering_datadog', source: 'plugin', type: null, status: 'needs auth', calls: 0, errors: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: null, tools: [] },
  { name: 'claude_ai_Gmail', source: 'claude.ai connector', type: 'http', status: 'available', calls: 0, errors: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: Date.now(), tools: [] },
  { name: 'claude_ai_Box', source: 'claude.ai connector', type: 'http', status: 'available', calls: 0, errors: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: Date.now(), tools: [] }],
  skillsUsed: [{ name: 'dataviz', n: 2, sessions: 1, last: 1 }], skillsAvailable: ['dataviz', 'pdf'], plugins: [{ name: 'superpowers@official', version: '7.0.2' }],
  hooks: [{ name: 'SessionStart:startup', n: 4, fail: 0, avgMs: 120 }], agentTypes: ['Explore'], effort: [['medium', 9]], speed: [['standard', 9]], skillInfo: { dataviz: 'Use this skill whenever you create a chart.' } };
const acct = { plan: { tier: 'default_claude_max_5x', seat: 'team_tier_1', since: '2026-04-15T00:00:00Z' }, models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', description: 'default', access: 'standard', inUse: true, requests: 7, costUsd: 5, share: 1, lastUsed: Date.now(), prices: { input: 4, output: 20, cacheRead: 0.2 }, fast: { input: 8, output: 40 } }], lifetime: { totalSessions: 56, totalMessages: 100, firstSession: '2026-08-10', byModel: {} }, hourCounts: { 9: 3 } };

describe('Toolkit', () => {
  it('each list links to where you change it: Claude Code → MCP servers, Agents & skills, Plugins', async () => {
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    expect(await screen.findByRole('link', { name: 'Add or remove servers →' })).toHaveAttribute('href', '#/claude-code/mcp');
    expect(screen.getByRole('link', { name: 'Create or edit skills →' })).toHaveAttribute('href', '#/claude-code/defs/skill');
    expect(screen.getByRole('link', { name: 'Install or manage →' })).toHaveAttribute('href', '#/claude-code/plugins');
    expect(screen.getByRole('link', { name: 'Create agents →' })).toHaveAttribute('href', '#/claude-code/defs/agent');
  });

  it('shows plan, models, MCP table with a Problems filter, skills', async () => {
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    expect(await screen.findByText('Team', { selector: '.big' })).toBeInTheDocument();
    expect(screen.getByText('Opus 5.5')).toBeInTheDocument();
    expect(screen.getByText('jenkins')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Problems/ }));
    expect(screen.queryByText('jenkins')).toBeNull();
    expect(screen.getByText(/asana/)).toBeInTheDocument();
    expect(screen.getByText(/datadog/)).toBeInTheDocument();
    expect(screen.getAllByText('dataviz').length).toBeGreaterThan(0);
  });

  it('never-connected servers are "Available" (neutral), not problems; Needs sign-in counts only real needs auth', async () => {
    forgetToolkitScan();
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    await screen.findByText('Team', { selector: '.big' });
    const kpi = (label: string) => screen.getByRole('heading', { name: label }).nextElementSibling as HTMLElement;
    expect(screen.queryByRole('heading', { name: 'Needs auth' })).toBeNull();
    // every MCP tile says MCP ("Available" alone was ambiguous next to skills and models)
    expect(kpi('MCP needs sign-in').textContent).toBe('1');
    expect(kpi('MCP available').textContent).toBe('2');
    expect(kpi('MCP available').style.color).toBe('');
    expect(screen.getByRole('radio', { name: /Problems/ }).textContent).toMatch(/Problems\s*2$/);
    fireEvent.click(screen.getByRole('radio', { name: /Problems/ }));
    expect(screen.queryByText(/Gmail/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Available/ }));
    expect(screen.getByRole('radio', { name: /Available/ }).textContent).toMatch(/Available\s*2$/);
    expect(screen.queryByText(/datadog/)).toBeNull();
    expect(screen.queryByText('jenkins')).toBeNull();
    const row = screen.getByRole('button', { name: /Gmail/ });
    const pill = row.querySelector('.pill')!;
    expect(pill.textContent).toBe('available');
    expect(pill.className).toContain('st-configured');
    fireEvent.click(row);
    expect(screen.getByText(/Not connected\. Connect it in claude\.ai → Settings → Connectors, or remove it if you don't use it\./)).toBeInTheDocument();
  });

  it('clicking a server shows its tools, instructions and how to use it; clicking a skill shows its description', async () => {
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    fireEvent.click(await screen.findByRole('button', { name: /jenkins/ }));
    expect(screen.getByText('Inspect Jenkins builds and logs.')).toBeInTheDocument();
    expect(screen.getByText('Get job')).toBeInTheDocument();
    expect(screen.getByText(/mcp__jenkins__getJob/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /datadog/ }));
    expect(screen.getByText(/\/mcp/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'dataviz' })[0]);
    expect(screen.getByText('Use this skill whenever you create a chart.')).toBeInTheDocument();
  });
  it('while scanning it shows the page frame, not a blank screen; a second visit shows the last data at once', async () => {
    forgetToolkitScan();
    const pending = () => new Promise<never>(() => {});
    const { unmount } = render(<Toolkit loadToolkit={pending} loadAccount={pending} />);
    expect(screen.getByRole('heading', { name: 'Extensions' })).toBeInTheDocument();
    expect(document.querySelectorAll('.skel').length).toBeGreaterThan(3);
    unmount();
    const first = render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    await screen.findByText('Team', { selector: '.big' }); first.unmount();
    render(<Toolkit loadToolkit={pending} loadAccount={pending} />);
    expect(screen.getByText('Team', { selector: '.big' })).toBeInTheDocument();
  });
  it('the plan box shows the plan you chose; what the account reports is the second line', async () => {
    forgetToolkitScan();
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} plan={planDisplay({ plan: 'ultra', planPriceUsd: null }, null)} />);
    expect(await screen.findByText('Ultra')).toBeInTheDocument();
    expect(screen.getByText(/account reports Team \(Team tier 1 seat · Max 5× limits\)/)).toBeInTheDocument();
  });
  it('the hour chart is labelled for what it counts (sessions started)', async () => {
    forgetToolkitScan();
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    expect(await screen.findByText(/sessions started by hour of day/)).toBeInTheDocument();
  });
  it('a failed scan says so and can be retried — never an endless "Scanning…"', async () => {
    forgetToolkitScan();
    const loadToolkit = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(tk);
    render(<Toolkit loadToolkit={loadToolkit} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('jenkins')).toBeInTheDocument();
  });

  it('plugin skills show the same name as the cards (frontend-design:frontend-design → frontend-design)', async () => {
    const t = { ...tk, skillsUsed: [{ name: 'frontend-design:frontend-design', n: 3, sessions: 1, last: 1 }], skillsAvailable: ['frontend-design:frontend-design', 'superpowers:brainstorming'] };
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(t)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    expect(await screen.findByRole('button', { name: 'frontend-design' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'superpowers · brainstorming' })).toBeInTheDocument();
    expect(screen.queryByText('frontend-design:frontend-design')).toBeNull();
  });
  it('QA3: denials are not errors; failed servers show their start-up error; stale failures are "not loaded"', async () => {
    forgetToolkitScan();
    const t = { ...tk, mcp: [
      { ...tk.mcp[0], calls: 30, errors: 2, denied: 10 },
      { ...tk.mcp[1], statusError: 'Incompatible auth server: does not support dynamic client registration' },
      { name: 'gh', source: 'plugin', type: null, status: 'configured', calls: 0, errors: 0, denied: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: Date.now() - 8 * 86_400_000, tools: [], statusError: 'ENOTFOUND: getaddrinfo ENOTFOUND gh' }] };
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(t)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    await screen.findByText('jenkins');
    const kpi = (label: string) => screen.getByRole('heading', { name: label }).parentElement as HTMLElement;
    expect(kpi('MCP calls').textContent).toMatch(/2 errors · 10 denied/);
    // the rate is over calls that ran (30 − 10 denied)
    expect(screen.getByRole('button', { name: /jenkins/ }).textContent).toMatch(/2 \(10\.0%\)/);
    fireEvent.click(screen.getByRole('button', { name: /asana/ }));
    expect(screen.getByText(/Incompatible auth server/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /gh/ }));
    expect(screen.getByText(/later sessions did not load it/)).toBeInTheDocument();
    expect(screen.getByText(/ENOTFOUND: getaddrinfo ENOTFOUND gh/)).toBeInTheDocument();
  });

  it('a plugin row: its marketplace on a line of its own (whole name in the tooltip), the version cut to its semver', async () => {
    forgetToolkitScan();
    const t = { ...tk, plugins: [{ name: 'claude-md-management@anthropic-plugin-directory', version: '1.4.0-beta.20261201+sha.abcdef0', enabled: true }] };
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(t)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    const v = await screen.findByText('1.4.0');
    expect(v).toHaveAttribute('title', '1.4.0-beta.20261201+sha.abcdef0');
    const mk = screen.getByText('@anthropic-plugin-directory');
    expect(mk).toHaveClass('tk-mk');
    expect(mk).toHaveAttribute('title', 'claude-md-management@anthropic-plugin-directory');
  });
  it('QA3: plugins show enabled vs installed; hooks say only SessionStart runs are recorded', async () => {
    forgetToolkitScan();
    const t = { ...tk, plugins: [{ name: 'superpowers@official', version: '7.0.2', enabled: true }, { name: 'design@synced', version: '1.2.0', enabled: true }, { name: 'code-review@official', version: '1.0.1', enabled: false }],
      hooksConfigured: ['PreToolUse', 'SessionStart', 'Stop'] };
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(t)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    await screen.findByText('jenkins');
    const kpi = screen.getByRole('heading', { name: 'Plugins' }).parentElement as HTMLElement;
    expect(kpi.textContent).toMatch(/2.*of 3 installed/);
    expect(screen.getByText('off')).toBeInTheDocument();
    expect(screen.getByText(/Claude Code records only SessionStart hook runs in transcripts/)).toBeInTheDocument();
    expect(screen.getByText(/PreToolUse, Stop/)).toBeInTheDocument();
  });

  it('QA3: models cost follows retention; fast column hidden when no model has fast prices; plan price and matching account', async () => {
    forgetToolkitScan();
    const a = { ...acct, models: acct.models.map(m => ({ ...m, fast: null })), lifetime: { ...acct.lifetime, asOf: '2026-11-29' } };
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(a)} plan={planDisplay({ plan: 'team', planPriceUsd: 200, showCost: true }, null)} retentionDays={7} />);
    expect(await screen.findByText('Team', { selector: '.big' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Cost 7d' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Fast/ })).toBeNull();
    expect(screen.getByText(/\$200 \/ seat \/ month/)).toBeInTheDocument();
    expect(screen.getByText(/matches your account/)).toBeInTheDocument();
    expect(screen.queryByText(/account reports/)).toBeNull();
    expect(screen.getAllByText(/as of Nov 29( 2026)?\b/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/2026-11-29/)).toBeNull();
  });

  it('$ hidden (a plan without showCost): no cost or $/MTok columns in the models table; share of usage and the plan price stay', async () => {
    forgetToolkitScan();
    const { container } = render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} plan={planDisplay({ plan: 'team', planPriceUsd: 200 }, null)} retentionDays={7} />);
    expect(await screen.findByText('Team', { selector: '.big' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /^Cost/ })).toBeNull();
    const models = [...container.querySelectorAll<HTMLElement>('table.tbl')].find(t => t.textContent!.includes('Requests'))!;
    expect(models.textContent).not.toContain('$');
    expect(within(models).getByRole('columnheader', { name: /Share/ }).getAttribute('title')).toMatch(/share of usage/i);
    expect(screen.getByText(/\$200 \/ seat \/ month/)).toBeInTheDocument();
  });
  it('"updated … ago" in the subtitle never breaks inside', async () => {
    const { container } = render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    await screen.findByText(/updated (just now|.* ago)/);
    const meta = [...container.querySelectorAll('.psub span')].find(e => /^updated (just now|.* ago)$/.test(e.textContent!))!;
    expect(meta.classList.contains('nowrap')).toBe(true);
  });
  it('QA3: skills used counts only skills in the list; speed chips say speed; a failed refresh is visible', async () => {
    forgetToolkitScan();
    const t = { ...tk, skillsUsed: [...tk.skillsUsed, { name: 'gone-skill', n: 1, sessions: 1, last: 1 }] };
    const loadToolkit = vi.fn().mockResolvedValueOnce(t).mockRejectedValue(new Error('down'));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<Toolkit loadToolkit={loadToolkit} loadAccount={vi.fn().mockResolvedValue(acct)} />);
      await screen.findByText('jenkins');
      const kpi = screen.getByRole('heading', { name: 'Skills used' }).parentElement as HTMLElement;
      expect(kpi.textContent).toMatch(/^Skills used1\s*\/ 2/);
      expect(screen.getByText(/1 available skill not used in 30 days/)).toBeInTheDocument();
      expect(screen.getByText(/speed standard · 9/)).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await screen.findByText(/refresh failed/)).toBeInTheDocument();
      expect(screen.getByText('jenkins')).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
});

describe('Toolkit follows the plan', () => {
  const pd = (p: PlanId, price: number | null = null) => planDisplay({ plan: p, planPriceUsd: price }, null);
  const acct2 = { ...acct, models: [...acct.models, { id: 'claude-opus-5-5[1m]', label: 'Opus 5.5 (1M)', description: 'long context', access: 'plan', inUse: false, requests: 0, costUsd: 0, share: 0, lastUsed: null, prices: null, fast: null }] };
  const show = (plan: ReturnType<typeof pd>) => { forgetToolkitScan(); return render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct2)} plan={plan} />); };
  const sub = (c: HTMLElement) => [...c.querySelectorAll('.card')].find(x => x.querySelector('h3')?.textContent === 'Plan')?.querySelector('.big + .sub')?.textContent ?? '';

  it.each([
    ['free', null, 'Free', null],
    ['pro', null, 'Pro', '$20 / month'],
    ['proAnnual', null, 'Pro (annual)', '$17 / month · billed yearly'],
    ['max', null, 'Max', '$100 / month'],
    ['ultra', null, 'Ultra', '$200 / month'],
    ['team', 200, 'Team', '$200 / seat / month'],
    ['team', null, 'Team', null],
    ['enterprise', 60, 'Enterprise', '$60 / seat / month'],
  ] as [PlanId, number | null, string, string | null][])('%s (seat %s): the plan box and "your plan" models', async (id, price, label, priceText) => {
    const { container } = show(pd(id, price));
    expect(await screen.findByText(label, { selector: '.big' })).toBeInTheDocument();
    if (priceText) expect(sub(container)).toContain(priceText); else expect(sub(container)).not.toMatch(/\$/);
    expect(screen.getByText('your plan')).toBeInTheDocument();
  });
  it('API key: billed per token, no price, models are on "your account" — never "your plan"', async () => {
    const { container } = show(pd('api'));
    expect(await screen.findByText('API key', { selector: '.big' })).toBeInTheDocument();
    expect(sub(container)).toContain('billed per token');
    expect(sub(container)).not.toMatch(/\/ month/);
    expect(screen.queryByText('your plan')).toBeNull();
    expect(screen.getByText('your account')).toBeInTheDocument();
  });
});

describe('Toolkit model access follows the plan (planAccess from /api/account)', () => {
  const m = (id: string, label: string, planAccess: string, inUse = false) => ({ id, label, description: '', access: 'standard', planAccess, inUse, requests: inUse ? 3 : 0, costUsd: inUse ? 1 : 0, share: inUse ? 1 : 0, lastUsed: inUse ? Date.now() : null, prices: null, fast: null });
  const show = (models: unknown[], plan: PlanId) => { forgetToolkitScan(); return render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue({ ...acct, models })} plan={planDisplay({ plan, planPriceUsd: null }, null)} />); };
  const row = (label: string) => screen.getByText(label, { selector: 'td b' }).closest('tr')!;

  it('Free: Opus and Fable are not on the plan; Sonnet is', async () => {
    show([m('claude-opus-5-5', 'Opus 5.5', 'none'), m('claude-sonnet-5-5', 'Sonnet 5.5', 'included'), m('claude-fable-5', 'Fable 5', 'none')], 'free');
    await screen.findByText('Opus 5.5', { selector: 'td b' });
    expect(row('Opus 5.5').textContent).toContain('not on your plan');
    expect(row('Opus 5.5').textContent).not.toContain('available');
    expect(row('Fable 5').textContent).toContain('not on your plan');
    expect(row('Sonnet 5.5').textContent).toContain('your plan');
    expect(screen.queryByText('standard')).toBeNull();
  });
  it('Pro: Fable only with usage credits', async () => {
    show([m('claude-fable-5', 'Fable 5', 'credits')], 'pro');
    expect((await screen.findByText('Fable 5', { selector: 'td b' })).closest('tr')!.textContent).toContain('usage credits');
  });
  it('Team: Fable only on a premium seat', async () => {
    show([m('claude-fable-5', 'Fable 5', 'premiumSeat')], 'team');
    expect((await screen.findByText('Fable 5', { selector: 'td b' })).closest('tr')!.textContent).toContain('premium seat only');
  });
  it('restricted and unknown models say so', async () => {
    show([m('claude-mythos-1', 'Mythos 1', 'restricted'), { ...m('claude-x-9', 'x-9', 'unknown', true), access: 'used' }], 'max');
    await screen.findByText('Mythos 1', { selector: 'td b' });
    expect(row('Mythos 1').textContent).toContain('verified organisations only');
    expect(row('x-9').textContent).toContain('in use');
  });
  it('API key: models are paid per token — never "your plan"', async () => {
    show([m('claude-opus-5-5', 'Opus 5.5', 'included')], 'api');
    await screen.findByText('Opus 5.5', { selector: 'td b' });
    expect(row('Opus 5.5').textContent).toContain('per token');
    expect(row('Opus 5.5').textContent).not.toContain('your plan');
  });
  it('a model used before but not on the plan now: still "in use", and says it is not on the plan', async () => {
    show([m('claude-opus-5-5', 'Opus 5.5', 'none', true)], 'free');
    await screen.findByText('Opus 5.5', { selector: 'td b' });
    expect(row('Opus 5.5').textContent).toContain('in use');
    expect(row('Opus 5.5').textContent).toContain('not on your plan');
  });
});

describe('Toolkit QA round 4', () => {
  const row = (name: string, status: string, extra: object = {}) => ({ name, source: 'user', type: 'http', status, calls: 0, errors: 0, denied: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: Date.now(), tools: [], ...extra });
  const show = (t: object, a: object = acct, props: object = {}) => { forgetToolkitScan(); return render(<Toolkit loadToolkit={vi.fn().mockResolvedValue({ ...tk, ...t })} loadAccount={vi.fn().mockResolvedValue(a)} {...props} />); };

  it('no MCP at all: the table says so instead of an empty grid; empty skills and agents say so', async () => {
    show({ mcp: [], skillsUsed: [], agentTypes: [], effort: [], speed: [] });
    expect(await screen.findByText(/No MCP servers seen in the last 30 days/)).toBeInTheDocument();
    expect(screen.getByText(/No skills used in 30 days/)).toBeInTheDocument();
    expect(screen.getByText(/No agent types recorded/)).toBeInTheDocument();
  });
  it('no skill list found: the tile counts the skills used (no "0 / 0"), and no "0 available skills not used" line', async () => {
    show({ skillsAvailable: [], skillsUsed: [{ name: 'a', n: 1, sessions: 1, last: 1 }, { name: 'b', n: 2, sessions: 1, last: 1 }] });
    await screen.findByText('jenkins');
    const kpi = screen.getByRole('heading', { name: 'Skills used' }).parentElement as HTMLElement;
    expect(kpi.textContent).toBe('Skills used2');
    expect(screen.queryByText(/available skills? not used/)).toBeNull();
  });
  it('no effort or speed settings: says that, not "no requests" next to a table of requests', async () => {
    show({ effort: [], speed: [] });
    expect(await screen.findByText('No effort or fast-mode settings recorded in 30 days')).toBeInTheDocument();
    expect(screen.queryByText(/No requests recorded/)).toBeNull();
  });
  it('an unknown MCP source is a muted dash, not a pill that looks like a value', async () => {
    const { container } = show({ mcp: [{ name: 'x', source: 'unknown', type: null, status: 'connected', calls: 0, errors: 0, denied: 0, p50ms: null, sessions: 0, lastUsed: null, statusAt: Date.now(), tools: [] }] });
    await screen.findByText('x');
    void container;
    const cell = screen.getByRole('button', { name: /^x — / }).querySelectorAll('td')[2];
    expect(cell.querySelector('.src')).toBeNull();
    expect(cell.textContent).toBe('—');
  });
  it('an empty skill list and no plugins say so instead of a blank card', async () => {
    show({ skillsAvailable: [], plugins: [] });
    expect(await screen.findByText(/No skills found in ~\/\.claude\/skills or in plugins/)).toBeInTheDocument();
    expect(screen.queryByText('highlighted = used')).toBeNull();
    expect(screen.getByText(/No plugins installed/)).toBeInTheDocument();
  });
  it('a filter with nothing in it says so', async () => {
    show({ mcp: [row('jenkins', 'connected')] });
    await screen.findByText('jenkins');
    fireEvent.click(screen.getByRole('radio', { name: /Problems/ }));
    expect(screen.getByText(/Nothing here/)).toBeInTheDocument();
  });

  it('60 MCP servers: every one is listed and counted', async () => {
    const many = Array.from({ length: 60 }, (_, i) => row(`srv${String(i).padStart(2, '0')}`, i < 50 ? 'connected' : 'available'));
    show({ mcp: many });
    await screen.findByText('srv00');
    expect(screen.getByRole('radio', { name: /^All/ }).textContent).toMatch(/60$/);
    expect(document.querySelectorAll('tr.r[aria-expanded]').length).toBe(60);
    expect((screen.getByRole('heading', { name: 'MCP connected' }).nextElementSibling as HTMLElement).textContent).toBe('50');
  });

  it('a failing server lists the sessions where it failed, with a resume command and an Open link', async () => {
    const onOpenSession = vi.fn();
    const failures = [{ sessionId: 'abcdef12-3456-7890-abcd-ef1234567890', project: 'repo-a', at: Date.now() - 3600_000, error: 'Connection closed' }];
    show({ mcp: [row('gh', 'failed', { statusError: 'Connection closed', failures })] }, acct, { onOpenSession });
    fireEvent.click(await screen.findByRole('button', { name: /^gh/ }));
    expect(screen.getByText(/Where it failed/)).toBeInTheDocument();
    expect(screen.getByText('repo-a')).toBeInTheDocument();
    expect(screen.getByText(/claude --resume abcdef12-3456-7890-abcd-ef1234567890/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open session abcdef12/ }));
    expect(onOpenSession).toHaveBeenCalledWith('abcdef12-3456-7890-abcd-ef1234567890');
  });

  it('a server that failed and then recovered says it is connected now, and still lists the earlier failures', async () => {
    const failures = [{ sessionId: 's1', project: 'repo-a', at: Date.now() - 86_400_000, error: 'timeout' }];
    show({ mcp: [row('jenkins', 'connected', { failures, tools: [{ name: 'getJob', calls: 1 }] })] });
    fireEvent.click(await screen.findByRole('button', { name: /jenkins/ }));
    expect(screen.getByText(/Failed to start in 1 session in 30 days — connected since/)).toBeInTheDocument();
    // no Open button without a way to open sessions
    expect(screen.queryByRole('button', { name: /Open session/ })).toBeNull();
  });

  it('the same start-up error in several sessions is shown once', async () => {
    const failures = ['s1', 's2', 's3'].map((id, i) => ({ sessionId: id, project: 'repo-a', at: Date.now() - (i + 1) * 3600_000, error: 'AUTH_HEADER_REJECTED: bad token' }));
    const { container } = show({ mcp: [row('acme-logs', 'connected', { failures, tools: [{ name: 'lb_overview', calls: 1 }] })] });
    fireEvent.click(await screen.findByRole('button', { name: /acme-logs/ }));
    expect(container.querySelectorAll('.tk-err').length).toBe(1);
    expect(screen.getAllByText('same error as above').length).toBe(2);
  });

  // design review: a row of status pills beside the filter looked like a second set of filters that did nothing
  it('what each status means: on each filter button and each row pill (no look-alike legend row)', async () => {
    const { container } = show({});
    await screen.findByText('jenkins');
    expect(screen.getByRole('button', { name: /jenkins/ }).querySelector('.pill')!.getAttribute('title')).toMatch(/started and offered its tools/);
    expect(container.querySelector('.tk-legend-row')).toBeNull();
    expect(screen.getByRole('radio', { name: /Available/ }).getAttribute('title')).toMatch(/never been connected/);
    expect(screen.getByRole('radio', { name: /Problems/ }).getAttribute('title')).toMatch(/failed to start/);
  });
  it('all available skills fill their card (no small scroll box with empty space under it)', async () => {
    const { container } = show({});
    await screen.findByText('jenkins');
    const cloud = [...container.querySelectorAll('.card h3')].find(h => h.textContent!.startsWith('All available skills'))!.parentElement!.querySelector('.chips') as HTMLElement;
    expect(cloud.style.maxHeight).toBe('');
    expect(cloud.classList.contains('skillcloud')).toBe(true);
  });

  it('pending and disconnected servers are under Not loaded, not lost in All', async () => {
    show({ mcp: [row('a', 'pending'), row('b', 'disconnected'), row('c', 'configured'), row('d', 'connected')] });
    await screen.findByText('d');
    expect(screen.getByRole('radio', { name: /Not loaded/ }).textContent).toMatch(/3$/);
  });

  it('row pills use the same words as the legend and filters (Claude Code /mcp wording)', async () => {
    show({ mcp: [row('c', 'configured'), row('n', 'needs auth'), row('d', 'connected')] });
    await screen.findByText('d');
    const pill = (n: string) => screen.getByRole('button', { name: new RegExp(`^${n} —`) }).querySelector('.pill')!.textContent;
    expect(pill('c')).toBe('not loaded');
    expect(pill('n')).toBe('needs authentication');
    expect(pill('d')).toBe('connected');
  });

  it('an available plugin server is not sent to claude.ai Connectors', async () => {
    show({ mcp: [row('plugin_engineering_slack', 'available', { source: 'plugin', type: null })] });
    fireEvent.click(await screen.findByRole('button', { name: /slack/ }));
    const det = document.querySelector('.mcpdet')!;
    expect(det.textContent).not.toMatch(/claude\.ai → Settings → Connectors/);
    expect(det.textContent).toMatch(/\/mcp/);
  });

  it('empty stats-cache: no lifetime line and no fake bars; an unknown model says so (never "used")', async () => {
    const models = [{ id: 'claude-x-9', label: 'x-9', description: 'used recently', access: 'used', planAccess: 'unknown', inUse: true, requests: 3, costUsd: 1, share: 1, lastUsed: Date.now(), prices: null, fast: null }];
    show({}, { ...acct, models, lifetime: null, hourCounts: {} });
    await screen.findByText('x-9', { selector: 'td b' });
    expect(screen.queryByText(/Lifetime in Claude Code/)).toBeNull();
    expect(screen.getByText(/No hour data yet/)).toBeInTheDocument();
    const tr = screen.getByText('x-9', { selector: 'td b' }).closest('tr')!;
    expect(tr.textContent).toContain('unknown model');
    expect(tr.textContent).not.toMatch(/in use used/);
  });

  it('on a plan with costs shown, the cost column says it is API-equivalent, not a bill', async () => {
    show({}, acct, { plan: planDisplay({ plan: 'team', planPriceUsd: 200, showCost: true }, null) });
    await screen.findByText('Opus 5.5');
    expect(screen.getByRole('columnheader', { name: /Cost/ }).getAttribute('title')).toMatch(/API-equivalent/);
  });
  it('hooks: durations read like time (909 ms, 24m), in columns that line up', async () => {
    const t2 = { ...tk, hooks: [{ name: 'PreToolUse', n: 100, fail: 0, avgMs: 909 }, { name: 'SessionEnd', n: 1, fail: 1, avgMs: 1_447_469 }] };
    const { container } = render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(t2)} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    await screen.findByText('PreToolUse');
    const rows = [...container.querySelectorAll('.tk-hook')].map(r => [...r.querySelectorAll('span')].map(x => x.textContent));
    expect(rows).toEqual([['PreToolUse', '100', '0', '909 ms'], ['SessionEnd', '1', '1', '24m']]);
    expect(container.textContent).not.toMatch(/1447469ms/);
  });
});


describe('Extensions → Recommended for your work', () => {
  const t = (key: string, o: object) => ({ key, level: 'tip', topic: 'plugins', subject: key, why: 'w', docUrl: 'https://code.claude.com/docs/en/x', firedAt: 1, ...o });
  const plug = (n: string) => t(`plugin-match:${n}:0`, { rule: 'plugin-match', title: 'A plugin that fits your work', why: `Claude edited 140 files for ${n}`, action: { kind: 'command', text: `/plugin install ${n}@claude-plugins-official` }, plugin: { name: n, description: `${n} does things` } });
  const h = { act: vi.fn(), mute: vi.fn(), ask: vi.fn(), askDisabled: () => undefined, claim: vi.fn() };
  it('at most 3 plugin cards with their install command; unused ones under Getting more', async () => {
    const tips = [plug('typescript-lsp'), plug('frontend-design'), plug('commit-commands'), plug('playwright'),
      t('skill-adopt:superpowers:0', { rule: 'skill-adopt', level: 'idea', title: 'Try the plugin you installed', action: { kind: 'command', text: '/plugin' } })];
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} tips={tips as never} tipHandlers={h} />);
    await screen.findAllByText(/MCP/);
    const rec = await screen.findByRole('region', { name: 'Recommended for your work' });
    expect(within(rec).getAllByRole('article')).toHaveLength(3);
    expect(within(rec).getByText((_, el) => el?.tagName === 'CODE' && el.textContent === '/plugin install typescript-lsp@claude-plugins-official')).toBeInTheDocument();
    const more = screen.getByRole('region', { name: 'Getting more from what you have' });
    expect(within(more).getByText('Try the plugin you installed')).toBeInTheDocument();
  });
  it('both blocks share one row on a wide screen: each is as wide as its cards', async () => {
    const tips = [plug('typescript-lsp'), plug('playwright'), t('skill-adopt:superpowers:0', { rule: 'skill-adopt', level: 'idea', title: 'Try the plugin you installed', action: { kind: 'command', text: '/plugin' } })];
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} tips={tips as never} tipHandlers={h} />);
    const rec = await screen.findByRole('region', { name: 'Recommended for your work' });
    expect(rec.style.getPropertyValue('--n')).toBe('2');
    expect(screen.getByRole('region', { name: 'Getting more from what you have' }).style.getPropertyValue('--n')).toBe('1');
  });
  it('each plugin card is titled by its plugin (not the same "A plugin that fits your work" three times)', async () => {
    const tips = [plug('feature-dev'), plug('playwright')];
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} tips={tips as never} tipHandlers={h} />);
    const rec = await screen.findByRole('region', { name: 'Recommended for your work' });
    expect(within(rec).getAllByRole('heading', { level: 3 }).map(e => e.textContent)).toEqual(['Plugin: feature-dev', 'Plugin: playwright']);
    expect(within(rec).queryByText('A plugin that fits your work')).toBeNull();
    expect(within(rec).getByText('feature-dev does things')).toBeInTheDocument();
  });
  it('Getting more shows 3 cards, the rest behind "Show N more" (8 unused plugins do not push the stats off screen)', async () => {
    const adopt = (n: string) => t(`skill-adopt:${n}:0`, { rule: 'skill-adopt', level: 'idea', title: 'Try the plugin you installed', why: `${n} is installed`, action: { kind: 'command', text: '/skills' } });
    const tips = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map(adopt);
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} tips={tips as never} tipHandlers={h} />);
    const more = await screen.findByRole('region', { name: 'Getting more from what you have' });
    expect(within(more).getAllByRole('article')).toHaveLength(3);
    fireEvent.click(within(more).getByRole('button', { name: 'Show 2 more' }));
    expect(within(more).getAllByRole('article')).toHaveLength(5);
    fireEvent.click(within(more).getByRole('button', { name: 'Show fewer' }));
    expect(within(more).getAllByRole('article')).toHaveLength(3);
  });
  it('no recommendations: no block', async () => {
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue(acct)} tips={[]} tipHandlers={h} />);
    await screen.findAllByText(/MCP/);
    expect(screen.queryByRole('region', { name: 'Recommended for your work' })).toBeNull();
  });
});

describe('All available skills', () => {
  it('no scroll inside the page: the used ones and the first 40, then "Show all N"', async () => {
    forgetToolkitScan();
    const names = Array.from({ length: 70 }, (_, i) => `skill-${String(i).padStart(2, '0')}`);
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue({ ...tk, skillsAvailable: names, skillsUsed: [{ name: 'skill-65', n: 1, sessions: 1, last: 1 }] })} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    const more = await screen.findByRole('button', { name: 'Show all 70' });
    const cloud = more.closest('.card')!.querySelector('.skillcloud')!;
    expect(cloud.querySelectorAll('.chip')).toHaveLength(40);
    expect(within(cloud as HTMLElement).getByText(/skill-65/)).toBeInTheDocument();
    fireEvent.click(more);
    expect(cloud.querySelectorAll('.chip')).toHaveLength(70);
  });
});

describe('Extensions times', () => {
  it('say minutes, not seconds (the page does not redraw every second)', async () => {
    forgetToolkitScan();
    const t0 = Date.now() - (42 * 60 + 47) * 1000;
    const row = { ...tk.mcp[0], name: 'jenkins', status: 'connected', calls: 3, lastUsed: t0, statusAt: t0 };
    render(<Toolkit loadToolkit={vi.fn().mockResolvedValue({ ...tk, mcp: [row] })} loadAccount={vi.fn().mockResolvedValue(acct)} />);
    const cell = (await screen.findAllByText('42m ago'))[0];
    expect(cell).toBeInTheDocument();
    expect(screen.queryByText(/42m 47s/)).toBeNull();
  });
});

describe('Extensions reads well', () => {
  it('the subtitle starts with a capital; the hours chart has one name screen readers can read', async () => {
    const { container } = render(<Toolkit loadToolkit={vi.fn().mockResolvedValue(tk)} loadAccount={vi.fn().mockResolvedValue({ ...acct, hourCounts: { 9: 3, 14: 5 } })} />);
    await screen.findByText(/MCP connected/);
    expect(container.querySelector('.hf .psub')!.textContent).toMatch(/^Plan, models/);
    expect(screen.getByRole('img', { name: /Sessions started by hour.*busiest 14:00 \(5\)/ })).toBeInTheDocument();
  });
});
