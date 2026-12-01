import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { UpdateStatus } from '@av/shared';
import { UpdateDialog } from './UpdateDialog';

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
  it('Update now runs the update and says the dashboard restarts; the command stays as a fallback', async () => {
    let finish!: () => void;
    const onUpdateNow = vi.fn(() => new Promise<void>(r => { finish = r; }));
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(onUpdateNow).toHaveBeenCalled();
    finish();
    expect(await screen.findByText(/Updating… Agent Monitor rebuilds and restarts/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Updating/ })).toBeDisabled();
    expect([...document.querySelectorAll('code')].map(c => c.textContent)).toContain(status.command);
  });
  it('a refused update says why, and Update now can be tried again', async () => {
    const onUpdateNow = vi.fn().mockRejectedValue(new Error('you are on branch feat/x - switch to main first'));
    render(<UpdateDialog status={status} onLater={() => {}} onClose={() => {}} onUpdateNow={onUpdateNow} />);
    fireEvent.click(screen.getByRole('button', { name: 'Update now' }));
    expect(await screen.findByText(/you are on branch feat\/x/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update now' })).not.toBeDisabled();
  });
});

