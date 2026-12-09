import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { ClaudeCodeUpdate, olderSessions, versionLess, olderNote } from './ClaudeCodeUpdate';

const ST = { available: true } as never;
const id = (n: number) => `0000000${n}-2222-4333-8444-555555555555`;
const s = (n: number, o: object) => ({ id: id(n), name: `S${n}`, status: 'idle', kind: 'bg', ...o }) as never;
const ops = () => ({ version: vi.fn().mockResolvedValue('2.1.341'), update: vi.fn().mockResolvedValue({ ok: true, output: 'Successfully updated from 2.1.340 to version 2.1.341', version: '2.1.341' }), respawn: vi.fn().mockResolvedValue(undefined) });

describe('versions', () => {
  it('compares N.N.N as numbers', () => {
    expect(versionLess('2.1.9', '2.1.10')).toBe(true);
    expect(versionLess('2.1.341', '2.1.341')).toBe(false);
    expect(versionLess('3.0.0', '2.9.99')).toBe(false);
  });
  it('the panel note: only an open session on an older version, with how to fix it', () => {
    expect(olderNote(s(1, { ccVersion: '2.1.337' }), '2.1.341')).toEqual({ text: 'Claude Code 2.1.337', tip: expect.stringMatching(/2\.1\.341 is installed.*Settings → About/) });
    expect(olderNote(s(1, { ccVersion: '2.1.341' }), '2.1.341')).toBeNull();
    expect(olderNote(s(1, { ccVersion: '2.1.337', status: 'ended' }), '2.1.341')).toBeNull();
    expect(olderNote(s(1, { ccVersion: '2.1.337' }), null)).toBeNull();
  });
  it('older sessions: open ones on a version below the installed one; closed ones and unknown versions left out', () => {
    const list = [s(1, { ccVersion: '2.1.337' }), s(2, { ccVersion: '2.1.341' }), s(3, { ccVersion: '2.1.330', status: 'ended' }), s(4, {})];
    expect(olderSessions(list, '2.1.341').map((x: any) => x.name)).toEqual(['S1']);
    expect(olderSessions(list, null)).toEqual([]);
  });
});

describe('Update Claude Code', () => {
  it('behind: the installed and the newest version, Update runs claude update and shows what it printed', async () => {
    const o = ops();
    render(<ClaudeCodeUpdate installed="2.1.340" latest="2.1.341" sessions={[]} status={ST} ops={o} />);
    expect(screen.getByText(/2\.1\.340/)).toBeInTheDocument();
    expect(screen.getByText(/2\.1\.341 is out/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update Claude Code' })); });
    expect(o.update).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Successfully updated from 2\.1\.340/)).toBeInTheDocument();
    expect(screen.getByRole('status').textContent).toMatch(/Claude Code 2\.1\.341 is installed/);
  });
  it('the chat helper\'s version replaces the guess from the transcripts', async () => {
    const o = ops();
    await act(async () => { render(<ClaudeCodeUpdate installed="2.1.337" latest="2.1.341" sessions={[]} status={ST} ops={o} />); });
    expect(o.version).toHaveBeenCalled();
    expect(screen.getByText(/up to date/)).toBeInTheDocument();
  });
  it('a failed update says so, with Claude Code\'s words', async () => {
    const o = ops(); o.update.mockResolvedValue({ ok: false, output: 'Error: permission denied' });
    render(<ClaudeCodeUpdate installed="2.1.340" latest="2.1.341" sessions={[]} status={ST} ops={o} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update Claude Code' })); });
    expect(screen.getByRole('alert').textContent).toMatch(/did not finish/);
    expect(screen.getByText('Error: permission denied')).toBeInTheDocument();
  });
  it('quiet (Tips): nothing while up to date with every session current', async () => {
    const { container } = await act(async () => render(<ClaudeCodeUpdate installed="2.1.341" latest="2.1.341" sessions={[]} status={ST} ops={ops()} quiet />));
    expect(container.textContent).toBe('');
  });
  it('quiet with an older session: the list only (the heading above already names the version)', async () => {
    await act(async () => { render(<ClaudeCodeUpdate installed="2.1.341" latest="2.1.341" sessions={[s(1, { ccVersion: '2.1.337' })]} status={ST} ops={ops()} quiet />); });
    expect(screen.queryByRole('button', { name: 'Update Claude Code' })).toBeNull();
    expect(screen.queryByText(/up to date/)).toBeNull();
    expect(screen.getByText(/1 open session still runs/)).toBeInTheDocument();
  });
  it('without the chat helper: the command to copy, no button', () => {
    render(<ClaudeCodeUpdate installed="2.1.340" latest="2.1.341" sessions={[]} status={{ available: false } as never} ops={ops()} />);
    expect(screen.queryByRole('button', { name: 'Update Claude Code' })).toBeNull();
    expect(screen.getByText('claude update')).toBeInTheDocument();
  });
  it('older sessions: an idle background one restarts after a confirm; a busy one waits; a terminal one gets the resume command', async () => {
    const o = ops();
    const list = [s(1, { ccVersion: '2.1.337' }), s(2, { ccVersion: '2.1.337', status: 'running' }), s(3, { ccVersion: '2.1.339', kind: 'interactive' })];
    await act(async () => { render(<ClaudeCodeUpdate installed="2.1.341" latest="2.1.341" sessions={list} status={ST} ops={o} />); });
    expect(screen.getByText(/3 open sessions still run an older version/)).toBeInTheDocument();
    const row = (n: string) => screen.getByText(n).closest('li')! as HTMLElement;
    expect(within(row('S2')).getByText(/working/)).toBeInTheDocument();
    expect(within(row('S3')).getByText(`claude --resume ${id(3)}`)).toBeInTheDocument();
    fireEvent.click(within(row('S1')).getByRole('button', { name: 'Restart' }));
    expect(o.respawn).not.toHaveBeenCalled();
    expect(within(row('S1')).getByText(/same conversation/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(within(row('S1')).getByRole('button', { name: 'Restart now' })); });
    expect(o.respawn).toHaveBeenCalledWith(id(1));
    expect(within(row('S1')).getByText(/Restarting/)).toBeInTheDocument();
  });
  it('a background copy is restarted by the id of its running process', async () => {
    const o = ops();
    await act(async () => { render(<ClaudeCodeUpdate installed="2.1.341" latest={null} sessions={[s(1, { ccVersion: '2.1.337', stopId: id(9), stopKind: 'bg', kind: undefined })]} status={ST} ops={o} />); });
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Restart now' })); });
    expect(o.respawn).toHaveBeenCalledWith(id(9));
  });
});
