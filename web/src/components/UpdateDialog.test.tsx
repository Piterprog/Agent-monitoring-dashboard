import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { UpdateStatus } from '@av/shared';
import { UpdateDialog } from './UpdateDialog';
import { UpdateError } from '../api';

const status: UpdateStatus = { installed: '0.1.2', enabled: true, checkedAt: 1, error: null, available: true,
  command: "cd '/Users/me/My Projects/agent-monitor' && git pull && sh start.sh",
  latest: { version: '0.2.0', notes: '### Added\n\n* x', url: 'https://github.com/Piterprog/Agent-monitoring-dashboard/releases/tag/v0.2.0', publishedAt: '2026-12-02T10:00:00Z' } };

describe('UpdateDialog', () => {
  it('names the new and the installed version, shows the notes, the exact command with Copy and the GitHub link', () => {
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} />);
    const dlg = screen.getByRole('dialog');
    expect(dlg.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText('Agent Monitor v0.2.0 is available')).toBeInTheDocument();
    expect(screen.getByText(/you have v0\.1\.2/i)).toBeInTheDocument();
    expect([...dlg.querySelectorAll('li')].map(l => l.textContent)).toContain('x');
    expect([...dlg.querySelectorAll('code')].map(c => c.textContent)).toContain(status.command);
    expect(screen.getByRole('button', { name: /Copy/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /GitHub/ }).getAttribute('href')).toBe(status.latest!.url);
  });
  it('Later puts this version off; Esc closes', () => {
    const onLater = vi.fn(), onClose = vi.fn();
    render(<UpdateDialog status={status} onLater={onLater} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(onLater).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
  it('Update now starts the update and shows the progress section; the command stays as a fallback', async () => {
    let finish!: () => void;
    const onUpdateNow = vi.fn(() => new Promise<void>(r => { finish = r; }));
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(onUpdateNow).toHaveBeenCalled();
    // at once: the progress section takes the button's place
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.getByText('Starting…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull();
    finish();
    expect([...document.querySelectorAll('code')].map(c => c.textContent)).toContain(status.command);
  });
  it('a refused update says why, and Update now can be tried again', async () => {
    const onUpdateNow = vi.fn().mockRejectedValue(new Error('you are on branch feat/x - switch to main first'));
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(await screen.findByText(/you are on branch feat\/x/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update now' })).not.toBeDisabled();
  });
  const run = (over: Record<string, unknown>) => ({ state: 'running' as const, at: 2, message: 'Building and restarting', version: '0.1.2', step: 3, total: 4, ...over });
  it('while it installs: a progress bar by step, the step name and the console output', () => {
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} progress={{ lastRun: run({}), log: ['▸ Checking', '▸ Downloading the new version', 'Building image…'], offline: false }} />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('3');
    expect(bar.getAttribute('aria-valuemax')).toBe('4');
    expect(screen.getByText('Building and restarting')).toBeInTheDocument();
    expect(screen.getByLabelText('Update console').textContent).toContain('Building image…');
    expect(screen.queryByRole('button', { name: 'Update now' })).toBeNull();
  });
  it('while the dashboard restarts it says so instead of an error', () => {
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} progress={{ lastRun: run({}), log: [], offline: true }} />);
    expect(screen.getByText(/Restarting the dashboard/)).toBeInTheDocument();
  });
  it('done: Installed with the version and a Reload button; a failure keeps the reason and the console', () => {
    const onReload = vi.fn();
    const { unmount } = render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} onReload={onReload} progress={{ lastRun: run({ state: 'ok', step: 4, message: 'Installed', version: '0.2.0' }), log: ['✓ Installed v0.2.0'], offline: false }} />);
    expect(screen.getByText(/Installed v0\.2\.0/, { selector: '.upd-done' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(onReload).toHaveBeenCalled();
    unmount();
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} progress={{ lastRun: run({ state: 'failed', step: 2, message: 'git pull failed - run it in a terminal to see why' }), log: ['✗ git pull failed'], offline: false }} />);
    expect(screen.getByText(/git pull failed - run it in a terminal/)).toBeInTheDocument();
    expect(screen.getByLabelText('Update console').textContent).toContain('✗ git pull failed');
  });
  it('after Update now: the run it started shows Installed when done, not "Starting…" for ever; an older result stays hidden', async () => {
    const onUpdateNow = vi.fn(async () => {});
    const t0 = Date.now();
    const p = (lastRun: ReturnType<typeof run> | null) => ({ lastRun, log: ['✓ Installed v0.2.0'], offline: false });
    const { rerender } = render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} onReload={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    await act(async () => {});
    // the first poll can still return an earlier run's result: that is not this one
    rerender(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} onReload={() => {}} progress={p(run({ state: 'ok', at: t0 - 3_600_000, step: 4, version: '0.1.2' }))} />);
    expect(screen.getByText('Starting…')).toBeInTheDocument();
    rerender(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} onReload={() => {}} progress={p(run({ at: t0, step: 2, message: 'Downloading the new version' }))} />);
    expect(screen.getByText('Downloading the new version')).toBeInTheDocument();
    rerender(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} onReload={() => {}} progress={p(run({ state: 'ok', at: t0 + 1000, step: 4, message: 'Installed', version: '0.2.0' }))} />);
    expect(screen.getByText(/Installed v0\.2\.0/, { selector: '.upd-done' })).toBeInTheDocument();
    expect(screen.queryByText('Starting…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
  it('takes keyboard focus on open: Update now when it is offered', () => {
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Update now' }));
  });
  it('takes keyboard focus on open: the dialog itself without Update now', () => {
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });
  it('gives focus back to the element that opened it on close', () => {
    const opener = document.createElement('button');
    opener.textContent = 'Update to v0.2.0';
    document.body.appendChild(opener);
    opener.focus();
    const { unmount } = render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} />);
    expect(document.activeElement).not.toBe(opener);
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
  it('after a failed run, Try again starts a new one', () => {
    const onUpdateNow = vi.fn(async () => {});
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} progress={{ lastRun: run({ state: 'failed', step: 2, message: 'could not download from GitHub - check the network' }), log: [], offline: false }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onUpdateNow).toHaveBeenCalled();
  });
  it('an update with no result after a long time says so instead of spinning for ever', () => {
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={async () => {}} progress={{ lastRun: run({}), log: ['▸ Downloading the new version'], offline: false, stalled: true }} />);
    expect(screen.getByText(/Taking longer than expected/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
  it('links only to github.com', () => {
    render(<UpdateDialog status={{ ...status, latest: { ...status.latest!, url: 'javascript:alert(1)' } }} onLater={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull();
  });
  it('Update now refused with a fix (Linux firewall): the reason and the exact command with Copy', async () => {
    const rule = 'sudo ufw allow from 172.18.0.0/16 to 172.17.0.1 port 7421 proto tcp';
    const onUpdateNow = vi.fn().mockRejectedValue(new UpdateError('The dashboard cannot reach the chat helper: it does not answer.', rule));
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Update now' })); });
    expect(screen.getByRole('alert')).toHaveTextContent(/does not answer/);
    expect(screen.getByText(rule)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy the fix' })).toBeInTheDocument();
  });
});
