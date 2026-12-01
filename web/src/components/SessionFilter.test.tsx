import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { SessionFilter, filterSessions } from './SessionFilter';

const now = Date.now();
const s = (id: string, status: LiveSession['status'], ago: number): LiveSession => ({ id, name: id, cwd: '/w', branch: '', source: 'cli', status, statusSince: now - ago, startedAt: 0, lastEventAt: now - ago, tokens: 0, costUsd: 0, agents: [] });
const all = [s('W', 'running', 0), s('A', 'waiting', 0), s('T', 'idle', 60_000), s('Q', 'idle', 5 * 3_600_000), s('C', 'ended', 1000)];

describe('session filter: the same three groups as the graph', () => {
  it('filters into Needs input / Working / Completed / All', () => {
    expect(filterSessions(all, 'you', now).map(x => x.id).sort()).toEqual(['A']);
    expect(filterSessions(all, 'work', now).map(x => x.id)).toEqual(['W']);
    expect(filterSessions(all, 'quiet', now).map(x => x.id).sort()).toEqual(['C', 'Q', 'T']);
    expect(filterSessions(all, 'all', now)).toHaveLength(5);
  });
  it('shows a tab per group with counts', () => {
    const on = vi.fn();
    render(<SessionFilter sessions={all} value="all" onChange={on} />);
    expect(screen.getByRole('radio', { name: /Needs input 1/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Working 1/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Completed 3/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Needs input/ }));
    expect(on).toHaveBeenCalledWith('you');
  });
  it('search narrows by name, folder, branch or id and works together with the group', () => {
    const x = [{ ...all[0], name: 'Update ArgoCD', cwd: '/w/devops' }, { ...all[2], id: '3b303fe4-aaaa', name: 'agents view', branch: 'feat/x' }, all[3]];
    expect(filterSessions(x, 'all', now, 'argo').map(s => s.name)).toEqual(['Update ArgoCD']);
    expect(filterSessions(x, 'all', now, 'DEVOPS').map(s => s.name)).toEqual(['Update ArgoCD']);
    expect(filterSessions(x, 'all', now, 'feat/x').map(s => s.name)).toEqual(['agents view']);
    expect(filterSessions(x, 'all', now, '3b303fe4').map(s => s.name)).toEqual(['agents view']);
    expect(filterSessions(x, 'work', now, 'agents')).toEqual([]);
  });
});

import { revealFilter } from './SessionFilter';
describe('revealFilter', () => {
  const s = (status: string) => ({ id: 'S', name: 'n', cwd: '/w', branch: '', source: 'cli', status, startedAt: 0, lastEventAt: Date.now(), tokens: 0, costUsd: 0, agents: [] }) as never;
  it('keeps the filter when the card is already shown, otherwise names the tab that holds it', () => {
    expect(revealFilter(s('running'), 'work')).toBeNull();
    expect(revealFilter(s('running'), 'all')).toBeNull();
    expect(revealFilter(s('running'), 'quiet')).toBe('work');
    expect(revealFilter(s('waiting'), 'work')).toBe('you');
  });
});

import { EmptyFilter } from './SessionFilter';
import { render as rtl, screen as scr, fireEvent as fe } from '@testing-library/react';
describe('EmptyFilter', () => {
  it('an empty Needs input tab says nobody is waiting and offers the tabs that have sessions', () => {
    const onPick = vi.fn();
    rtl(<EmptyFilter filter="you" counts={{ you: 0, work: 1, quiet: 13, all: 14 }} onPick={onPick} />);
    expect(scr.getByText(/Nothing needs you right now/)).toBeInTheDocument();
    fe.click(scr.getByRole('button', { name: 'Working (1)' }));
    expect(onPick).toHaveBeenCalledWith('work');
    expect(scr.queryByText(/Start/)).toBeNull();
  });
  it('an empty Working tab says nothing is working', () => {
    rtl(<EmptyFilter filter="work" counts={{ you: 0, work: 0, quiet: 13, all: 13 }} onPick={() => {}} />);
    expect(scr.getByText(/Nothing is working right now/)).toBeInTheDocument();
  });
});

describe('session filter tab order', () => {
  it('Claude Code order (claude agents): Needs input, Working, Completed, All', () => {
    render(<SessionFilter sessions={all} value="all" onChange={() => {}} />);
    expect(screen.getAllByRole('radio').map(r => r.textContent?.replace(/[\d◆●○\s]+$/, '').replace(/^[◆●○\s]+/, ''))).toEqual(['Needs input', 'Working', 'Completed', 'All']);
  });
  it('tab tooltips use Claude Code\'s own subtitles', () => {
    render(<SessionFilter sessions={all} value="all" onChange={() => {}} />);
    const tip = (k: string) => screen.getAllByRole('radio').find(r => r.className.includes(`f-${k}`))!.title;
    expect(tip('you')).toBe('Sessions that have a question or need your decision land here');
    expect(tip('work')).toBe('Sessions at work, even after you exit');
    expect(tip('quiet')).toBe('Finished sessions wait here for you to review');
  });
});

import { SessionSearch, matchesQuery } from './SessionFilter';
import { act } from '@testing-library/react';
import { useEscape } from '../escStack';
describe('QA round 4: filter tabs and search', () => {
  it('tab counts follow the search, so a count always equals the tiles shown under it', () => {
    const x = [{ ...all[0], name: 'Deploy api' }, { ...all[1], name: 'Deploy web' }, { ...all[2], name: 'Read docs' }];
    render(<SessionFilter sessions={x} value="all" onChange={() => {}} query="deploy" />);
    expect(screen.getByRole('radio', { name: /Working 1/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Needs input 1/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Completed 0/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /All 2/ })).toBeInTheDocument();
    for (const f of ['you', 'work', 'quiet', 'all'] as const) {
      const n = Number(screen.getAllByRole('radio').find(r => r.className.includes(`f-${f}`))!.querySelector('.fc')!.textContent);
      expect(n).toBe(filterSessions(x, f, now, 'deploy').length);
    }
  });
  it('search matches every word, in any order, and the folder as shown on the tile (~/…)', () => {
    const x = [{ ...all[0], name: 'Fehler 502 auf acme.example', cwd: '/Users/me/work/platform-ops' }, { ...all[2], name: 'Other', cwd: '/Users/me/x' }];
    expect(filterSessions(x, 'all', now, 'acme 502').map(s => s.name)).toEqual(['Fehler 502 auf acme.example']);
    expect(filterSessions(x, 'all', now, '502   FEHLER').map(s => s.name)).toEqual(['Fehler 502 auf acme.example']);
    expect(filterSessions(x, 'all', now, '~/work/platform').map(s => s.name)).toEqual(['Fehler 502 auf acme.example']);
    expect(filterSessions(x, 'all', now, 'acme nope')).toEqual([]);
    expect(matchesQuery(x[1], '   ')).toBe(true);
  });
  it('finished sessions are listed most recently finished first (working ones keep their stable order)', () => {
    const x = [s('old-start-recent-end', 'idle', 60_000), s('new-start-old-end', 'idle', 30 * 60_000)];
    x[0].startedAt = 1; x[1].startedAt = 2;
    expect(filterSessions(x, 'quiet', now).map(s => s.id)).toEqual(['old-start-recent-end', 'new-start-old-end']);
    const w = [{ ...s('A', 'running', 1000), startedAt: 1 }, { ...s('B', 'running', 90_000), startedAt: 2 }];
    expect(filterSessions(w, 'work', now).map(s => s.id)).toEqual(['B', 'A']);
  });
  it('the tabs are one radio group: one tab stop, arrow keys move and pick', () => {
    const on = vi.fn();
    render(<SessionFilter sessions={all} value="you" onChange={on} />);
    const radios = screen.getAllByRole('radio');
    expect(radios.map(r => r.tabIndex)).toEqual([0, -1, -1, -1]);
    fireEvent.keyDown(radios[1], { key: 'ArrowRight' });
    expect(on).toHaveBeenLastCalledWith('quiet');
    expect(document.activeElement).toBe(radios[2]);
    fireEvent.keyDown(radios[1], { key: 'ArrowLeft' });
    expect(on).toHaveBeenLastCalledWith('you');
    fireEvent.keyDown(radios[0], { key: 'ArrowLeft' });
    expect(on).toHaveBeenLastCalledWith('all');
    fireEvent.keyDown(radios[0], { key: 'End' });
    expect(on).toHaveBeenLastCalledWith('all');
    fireEvent.keyDown(radios[3], { key: 'Home' });
    expect(on).toHaveBeenLastCalledWith('you');
  });
  it('an empty Completed tab says so and offers the others; with nothing anywhere it says how to start', () => {
    const { unmount } = rtl(<EmptyFilter filter="quiet" counts={{ you: 2, work: 0, quiet: 0, all: 2 }} onPick={() => {}} />);
    expect(scr.getByText(/No finished or idle sessions/)).toBeInTheDocument();
    expect(scr.getAllByRole('button').map(b => b.textContent)).toEqual(['Needs input (2)', 'All (2)']);
    unmount();
    rtl(<EmptyFilter filter="you" counts={{ you: 0, work: 0, quiet: 0, all: 0 }} onPick={() => {}} />);
    expect(scr.queryAllByRole('button')).toHaveLength(0);
    expect(scr.getByText(/Start/)).toBeInTheDocument();
  });
  it('Esc in the search box clears the search, even while the side panel is open (it does not close the panel instead)', () => {
    const closePanel = vi.fn(), change = vi.fn();
    function Panel() { useEscape(closePanel); return null; }
    render(<><Panel /><SessionSearch value="argo" onChange={change} /></>);
    const input = screen.getByRole('searchbox');
    act(() => input.focus());
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(change).toHaveBeenCalledWith('');
    expect(closePanel).not.toHaveBeenCalled();
  });
});
