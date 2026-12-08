import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Header } from './Header';

const settings = { theme: 'light' } as never;

describe('Header theme button', () => {
  it('switches Light ↔ Dim from the top bar', () => {
    const onTheme = vi.fn();
    const { rerender } = render(<Header tab="graph" onTab={() => {}} snap={null} settings={settings} onTheme={onTheme} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dim theme' }));
    expect(onTheme).toHaveBeenCalledWith('dim');
    rerender(<Header tab="graph" onTab={() => {}} snap={null} settings={{ theme: 'dim' } as never} onTheme={onTheme} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(onTheme).toHaveBeenLastCalledWith('light');
  });
});

describe('Header counts', () => {
  const ag = (id: string, status: string) => ({ id, parentId: id === 'main' ? null : 'main', type: 'x', description: '', task: '', status, startedAt: 0, tokens: 0, toolCalls: 0, children: 0 });
  const ses = (id: string, status: string, agents: object[]) => ({ id, name: id, cwd: '/w', branch: '', source: 'cli', status, startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents });
  it('shows working sessions out of open ones, and how many sub-agents work right now', () => {
    const snap = { kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, limits: null, serverTime: 0, sessions: [
      ses('A', 'running', [ag('main', 'running'), ag('x', 'running'), ag('y', 'running')]),
      ses('B', 'idle', [ag('main', 'idle')]),
      ses('C', 'idle', [ag('main', 'idle'), ag('z', 'done')]),
      ses('D', 'ended', [ag('main', 'ended')]),
      ses('E', 'running', [ag('main', 'stale')]), // "No response": still in the Working group and tab, so counted here too
    ] };
    const { container } = render(<Header tab="graph" onTab={() => {}} snap={snap as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    const kpis = [...container.querySelectorAll('.kpi')].map(k => k.textContent);
    expect(kpis[0]).toBe('Working2 / 4 open'); // label first in the DOM too, so a screen reader says it in the order you see
    expect(document.querySelector('.kpi-sess.on')).not.toBeNull(); // an orange dot while anything works, like the Working filter
    expect(kpis[1]).toBe('Sub-agents2');
  });
  it('the Agents tab carries a live badge with how many sessions work right now, only while one does', () => {
    const snap = (st: string) => ({ kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, limits: null, serverTime: 0, sessions: [ses('A', st, [ag('main', st)])] });
    const { container, rerender } = render(<Header tab="usage" onTab={() => {}} snap={snap('running') as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    const badge = () => container.querySelector('nav.tabs .tabbadge');
    expect(badge()!.textContent).toBe('1');
    expect(badge()!.closest('button')!.getAttribute('title')).toBe('Agents — 1 session working · key 1');
    rerender(<Header tab="usage" onTab={() => {}} snap={snap('idle') as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    expect(badge()).toBeNull();
  });
});

describe('Header limits chip', () => {
  const snap = (limits: object | null) => ({ kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, limits, serverTime: 0, sessions: [] });
  const lim = { ts: Date.now(), stale: false, fiveHour: { usedPct: 42.4, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 18, resetsAt: Date.now() + 86_400_000 } };
  const h = (s: object, perToken = false) => render(<Header tab="graph" onTab={() => {}} snap={s as never} settings={settings} onTheme={() => {}} plan={null} perToken={perToken} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
  it('shows both windows when Claude Code reports limits', () => {
    expect(h(snap(lim)).container.querySelector('.limchip')!.textContent).toBe('5h 42% · wk 18%');
  });
  it("the chip's name holds the words it shows, so voice control and screen readers match (the dot is hidden on screen)", () => {
    expect(h(snap(lim)).getByRole('button', { name: 'Plan limits: 5h 42% wk 18%' })).toBeTruthy();
  });
  it("the chip's title uses Claude Code's own window names, as in /usage", () => {
    expect(h(snap(lim)).container.querySelector('.limchip')!.getAttribute('title')).toBe('Current session: 42% used\nCurrent week (all models): 18% used\n— the same numbers as /usage');
  });
  it('the title adds the per-model weekly limits (floored, like Claude Code); the chip text stays 5h · wk', () => {
    const l = { ...lim, fiveHour: { usedPct: 42.9, resetsAt: Date.now() + 3_600_000 }, sevenDaySonnet: { usedPct: 12.7, resetsAt: Date.now() + 86_400_000 }, modelScoped: [{ name: 'Opus', usedPct: 3.2, resetsAt: Date.now() + 86_400_000 }] };
    const chip = h(snap(l)).container.querySelector('.limchip')!;
    expect(chip.textContent).toBe('5h 42% · wk 18%');
    expect(chip.getAttribute('title')).toBe('Current session: 42% used\nCurrent week (all models): 18% used\nCurrent week (Sonnet only): 12% used\nCurrent week (Opus): 3% used\n— the same numbers as /usage');
  });
  it('the limits chip opens Analysis, where Plan & limits live', () => {
    const onTab = vi.fn();
    render(<Header tab="graph" onTab={onTab} snap={snap(lim) as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    fireEvent.click(document.querySelector('.limchip')!);
    expect(onTab).toHaveBeenCalledWith('analysis');
  });
  it('no limits, or billed per token: no chip', () => {
    expect(h(snap(null)).container.querySelector('.limchip')!.textContent).toBe('Enable'); // on a plan: a way to turn them on (label: Plan limits)
    expect(h(snap(lim), true).container.querySelector('.limchip')).toBeNull();
  });
});


describe('Header on a plan vs per token', () => {
  const snap = (limits: object | null) => ({ kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 287.6 }, limits, serverTime: 0, sessions: [] });
  const lim = { ts: Date.now(), stale: false, fiveHour: { usedPct: 42, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 18, resetsAt: Date.now() + 86_400_000 } };
  const h = (s: object, perToken: boolean, onLimits = () => {}) => render(<Header tab="graph" onTab={() => {}} snap={s as never} settings={settings} onTheme={() => {}} plan={null} perToken={perToken} onLimits={onLimits} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
  it('on a plan the header shows the plan limits, not API-equivalent dollars', () => {
    const { container } = h(snap(lim), false);
    expect(container.textContent).not.toContain('$287.60');
    expect(container.querySelector('.limchip')!.textContent).toBe('5h 42% · wk 18%');
  });
  it('on a plan without limits yet: a button to turn them on', () => {
    const onLimits = vi.fn();
    const { container } = h(snap(null), false, onLimits);
    expect(container.textContent).not.toContain('$287.60');
    fireEvent.click(screen.getByRole('button', { name: /^Enable$/ }));
    expect(onLimits).toHaveBeenCalled();
  });
  it('billed per token: today\'s dollars are real spend and stay', () => {
    const { container } = h(snap(lim), true);
    expect(container.textContent).toContain('$287.60');
    expect(container.querySelector('.limchip')).toBeNull();
  });
});

describe('Header after a reset', () => {
  it('a window whose reset passed is not shown with its old percentage', () => {
    const snap = { kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, serverTime: 0, sessions: [],
      limits: { ts: Date.now() - 3 * 3_600_000, stale: true, fiveHour: { usedPct: 85, resetsAt: Date.now() - 60_000 }, sevenDay: { usedPct: 18, resetsAt: Date.now() + 86_400_000 } } };
    const { container } = render(<Header tab="graph" onTab={() => {}} snap={snap as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    expect(container.querySelector('.limchip')!.textContent).toBe('5h reset · wk 18%');
    expect(container.querySelector('.limchip')!.className).not.toContain('warn');
  });
});

describe('Header while the account loads', () => {
  it('plan not known yet: no dollars presented as spend', () => {
    const snap = { kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 287.6 }, limits: null, serverTime: 0, sessions: [] };
    const { container } = render(<Header tab="graph" onTab={() => {}} snap={snap as never} settings={settings} onTheme={() => {}} plan={null} perToken={undefined} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    expect(container.textContent).not.toContain('$287.60');
  });
});

describe('Header limit mini bars', () => {
  const snap = (limits: object | null) => ({ kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, limits, serverTime: 0, sessions: [] });
  const h = (s: object) => render(<Header tab="graph" onTab={() => {}} snap={s as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
  it('one text-free bar per window, filled to its percentage and coloured at 80% / 95%', () => {
    const lim = { ts: Date.now(), stale: false, fiveHour: { usedPct: 96.2, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 81, resetsAt: Date.now() + 86_400_000 } };
    const { container } = h(snap(lim));
    const bars = [...container.querySelectorAll<HTMLElement>('.limchip .lbm')];
    expect(bars).toHaveLength(2);
    expect(bars.map(b => b.textContent)).toEqual(['', '']);
    expect(bars.map(b => (b.firstElementChild as HTMLElement).style.width)).toEqual(['96.2%', '81%']);
    expect(bars[0].className).toContain('hot');
    expect(bars[1].className).toContain('warn');
    expect(container.querySelector('.limchip')!.textContent).toBe('5h 96% · wk 81%');
  });
  it('reads as two neat meter rows: name, bar, % (one row per window)', () => {
    const lim = { ts: Date.now(), stale: false, fiveHour: { usedPct: 67, resetsAt: Date.now() + 3_600_000 }, sevenDay: { usedPct: 43, resetsAt: Date.now() + 86_400_000 } };
    const { container } = h(snap(lim));
    const rows = [...container.querySelectorAll('.limchip .lrow')];
    expect(rows.map(r => [r.querySelector('.ln')!.textContent, !!r.querySelector('.lbm'), r.querySelector('.lv')!.textContent])).toEqual([['5h', true, '67%'], ['wk', true, '43%']]);
    expect(container.querySelector('.kpi-lim > i')).toBeNull(); // the rows say it; the tooltip has the full names
  });
  it('a reset window shows an empty bar; low use is not coloured', () => {
    const lim = { ts: Date.now(), stale: false, fiveHour: { usedPct: 85, resetsAt: Date.now() - 60_000 }, sevenDay: { usedPct: 18, resetsAt: Date.now() + 86_400_000 } };
    const bars = [...h(snap(lim)).container.querySelectorAll<HTMLElement>('.limchip .lbm')];
    expect((bars[0].firstElementChild as HTMLElement).style.width).toBe('0%');
    expect(bars[0].className).not.toMatch(/warn|hot/);
    expect((bars[1].firstElementChild as HTMLElement).style.width).toBe('18%');
  });
  it('Enable has no bars', () => {
    expect(h(snap(null)).container.querySelector('.lbm')).toBeNull();
  });
});

import fs from 'node:fs';
import path from 'node:path';
describe('Header tabs', () => {
  it('in order: Agents, Scheduled tasks, Tips, Usage, Analysis, Toolkit, History', () => {
    const onTab = vi.fn();
    render(<Header tab="graph" onTab={onTab} snap={null} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    const nav = screen.getByRole('navigation', { name: 'Views' });
    expect([...nav.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Agents', 'Chats', 'Scheduled tasks', 'Tips', 'Usage', 'Analysis', 'Extensions', 'Sessions', 'Claude Code']);
    fireEvent.click(screen.getByRole('button', { name: 'Analysis' }));
    expect(onTab).toHaveBeenCalledWith('analysis');
  });
});

describe('tab names', () => {
  it('Agents · Scheduled tasks · Tips · Usage · Analysis · Extensions · Sessions', async () => {
    const { TABS } = await import('./Header');
    expect(TABS.map(t => t[1])).toEqual(['Agents', 'Chats', 'Scheduled tasks', 'Tips', 'Usage', 'Analysis', 'Extensions', 'Sessions', 'Claude Code']);
  });
});

import { REPO_URL, NPM_URL } from '../repo';
describe('left rail: project link', () => {
  it('ends with a GitHub link that opens the project in a new tab (safe rel)', () => {
    const { container } = render(<Header tab="graph" onTab={() => {}} snap={null} settings={{ theme: 'light' } as never} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    const a = container.querySelector('nav.rail a.railgh') as HTMLAnchorElement;
    expect(a.href).toBe(REPO_URL);
    expect(a.target).toBe('_blank');
    expect(a.rel).toBe('noopener noreferrer');
    expect(a.getAttribute('aria-label')).toBe('Agent Monitor on GitHub');
    expect(a.querySelector('svg')).not.toBeNull();
  });
  it('next to it, the npm package (it is public): a box that opens on hover', () => {
    const { container } = render(<Header tab="graph" onTab={() => {}} snap={null} settings={{ theme: 'light' } as never} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    const a = container.querySelector('nav.rail a.railnpm') as HTMLAnchorElement;
    expect(NPM_URL).toBe('https://www.npmjs.com/package/@piterprog/agents-view');
    expect(a.href).toBe(NPM_URL);
    expect(a.target).toBe('_blank');
    expect(a.rel).toBe('noopener noreferrer');
    expect(a.getAttribute('aria-label')).toBe('Agent Monitor on npm');
    expect(a.querySelector('.p-lid')).not.toBeNull();
  });
  it('an Update button shows only when a newer release is offered, and opens the dialog', () => {
    const onOpen = vi.fn();
    const props = { tab: 'graph' as const, onTab: () => {}, snap: null, settings: { theme: 'light' } as never, onTheme: () => {}, plan: null, onNeedsYou: () => {}, connected: true, onSettings: () => {}, attention: [], attnOpen: false };
    const { rerender } = render(<Header {...props} />);
    expect(screen.queryByRole('button', { name: /Update to/ })).toBeNull();
    rerender(<Header {...props} update={{ version: '0.2.0', onOpen }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update to v0.2.0' }));
    expect(onOpen).toHaveBeenCalled();
  });
  it('the Agents button in the rail always opens the Working filter (also when Agents is already open)', () => {
    const onTab = vi.fn(), onAgents = vi.fn();
    const props = { tab: 'graph' as const, onTab, snap: null, settings: { theme: 'light' } as never, onTheme: () => {}, plan: null, onNeedsYou: () => {}, connected: true, onSettings: () => {}, attention: [], attnOpen: false, onAgents };
    const { container } = render(<Header {...props} />);
    fireEvent.click(container.querySelector('button[data-label="Agents"]')!);
    expect(onAgents).toHaveBeenCalledTimes(1);
    fireEvent.click(container.querySelector('button[data-label="Usage"]')!);
    expect(onTab).toHaveBeenCalledWith('usage');
    expect(onAgents).toHaveBeenCalledTimes(1);
  });
  it('Scheduled tasks sits under Agents in the rail, with how many tasks the open sessions have', () => {
    const onTab = vi.fn();
    const job = { id: 'j', via: 'cron', recurring: true, createdAt: 0, fires: 0, human: 'Every 5 minutes' };
    const snap = (n: number) => ({ kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, limits: null, serverTime: 0,
      sessions: [{ id: 'A', name: 'A', status: 'idle', agents: [], ...(n ? { schedules: Array.from({ length: n }, (_, k) => ({ ...job, id: 'j' + k })) } : {}) }] });
    const props = { tab: 'graph' as const, onTab, settings: { theme: 'light' } as never, onTheme: () => {}, plan: null, onNeedsYou: () => {}, connected: true, onSettings: () => {}, attention: [], attnOpen: false };
    const { container, rerender } = render(<Header {...props} snap={snap(2) as never} />);
    expect([...container.querySelectorAll('nav.rail button')].map(b => b.getAttribute('data-label'))).toEqual(['Agents', 'Chats', 'Scheduled tasks', 'Tips', 'Usage', 'Analysis', 'Extensions', 'Sessions', 'Claude Code']);
    const b = container.querySelector('button[data-label="Scheduled tasks"]')!;
    expect(b.querySelector('.tabbadge')!.textContent).toBe('2');
    expect(b.getAttribute('title')).toBe('Scheduled tasks — 2 scheduled · key 3');
    fireEvent.click(b);
    expect(onTab).toHaveBeenCalledWith('scheduled');
    rerender(<Header {...props} snap={snap(0) as never} />);
    expect(container.querySelector('button[data-label="Scheduled tasks"] .tabbadge')).toBeNull();
  });
});


describe('Tips tab badge', () => {
  it('counts new tips', () => {
    const tip = (key: string, isNew: boolean) => ({ key, rule: 'r', level: 'tip', topic: 'context', subject: '*', title: 't', why: 'w', action: { kind: 'command', text: '/x' }, docUrl: 'https://code.claude.com/docs/en/x', firedAt: 1, isNew });
    const snap = { sessions: [], kpis: { agentsRunning: 0, needsYou: 0, tokensPerMin: 0, tokensToday: 0, costTodayUsd: 0 }, serverTime: 0, tips: [tip('a', true), tip('b', true), tip('c', false)] };
    render(<Header tab="graph" onTab={() => {}} snap={snap as never} settings={settings} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    expect(screen.getByRole('button', { name: /Tips/ }).querySelector('.tabbadge')!.textContent).toBe('2');
    expect(screen.getByRole('button', { name: /Tips/ })).toHaveAttribute('title', 'Tips — 2 new tips · key 4'); // the number key is its place in the rail
  });

  it('the header has no New button: a new session starts in Chats (New session, N, Ctrl K)', () => {
    render(<Header tab="graph" onTab={() => {}} snap={null} settings={{ theme: 'light' } as never} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    expect(screen.queryByRole('button', { name: /New/ })).toBeNull();
  });
});

describe('Chats rail icon', () => {
  it('comes alive on hover like the others: a bubble whose three dots type', async () => {
    const fs = await import('node:fs'); const path = await import('node:path');
    const { container } = render(<Header tab="graph" onTab={() => {}} snap={null} settings={{} as never} onTheme={() => {}} plan={null} onNeedsYou={() => {}} connected onSettings={() => {}} attention={[]} attnOpen={false} />);
    const btn = container.querySelector('nav.rail button[data-label="Chats"]')!;
    expect(btn.querySelectorAll('.c-dot')).toHaveLength(3);
    const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
    expect(css).toMatch(/nav\.tabs\.rail button:hover \.c-dot\{animation:rail-type/);
    expect(css).toMatch(/@keyframes rail-type/);
  });
});

describe('Chats in the rail: what runs there shows while you are elsewhere', () => {
  const props = { onTab: () => {}, snap: null, settings: { theme: 'dim' } as never, onTheme: () => {}, plan: null, onNeedsYou: () => {}, connected: true, onSettings: () => {}, attention: [], attnOpen: false };
  const chatsBtn = (c: HTMLElement) => c.querySelector<HTMLElement>('button[data-label="Chats"]')!;
  it('running chats: a live count', () => {
    const { container } = render(<Header {...props} tab="graph" chats={{ running: 2, needs: 0, done: 0 }} />);
    const b = chatsBtn(container).querySelector('.tabbadge')!;
    expect(b.textContent).toBe('2');
    expect(b.className).toBe('tabbadge');
    expect(chatsBtn(container).title).toMatch(/2 chats working/);
  });
  it('some wait for you: a yellow badge with how many, also with no chat running and on Chats itself', () => {
    const { container, unmount } = render(<Header {...props} tab="graph" chats={{ running: 0, needs: 2, done: 0 }} />);
    const b = chatsBtn(container).querySelector('.tabbadge')!;
    expect(b.className).toMatch(/\bwait\b/);
    expect(b.textContent).toBe('2');
    expect(chatsBtn(container).title).toMatch(/2 waiting for you/);
    unmount();
    const on = render(<Header {...props} tab="chats" chats={{ running: 2, needs: 1, done: 0 }} />);
    expect(chatsBtn(on.container).querySelector('.tabbadge.wait')!.textContent).toBe('1');
    expect(chatsBtn(on.container).title).toMatch(/1 waiting for you/);
    expect(chatsBtn(on.container).getAttribute('aria-label') ?? chatsBtn(on.container).title).toMatch(/waiting for you/);
  });
  it('finished while you were away: a quiet dot', () => {
    const { container } = render(<Header {...props} tab="graph" chats={{ running: 0, needs: 0, done: 1 }} />);
    expect(chatsBtn(container).querySelector('.tabbadge.done')).not.toBeNull();
    expect(chatsBtn(container).title).toMatch(/1 finished/);
  });
  it('on Chats itself, and with nothing going on, no badge', () => {
    const a = render(<Header {...props} tab="chats" chats={{ running: 2, needs: 0, done: 1 }} />);
    expect(chatsBtn(a.container).querySelector('.tabbadge')).toBeNull();
    a.unmount();
    const b = render(<Header {...props} tab="graph" chats={{ running: 0, needs: 0, done: 0 }} />);
    expect(chatsBtn(b.container).querySelector('.tabbadge')).toBeNull();
  });
});
