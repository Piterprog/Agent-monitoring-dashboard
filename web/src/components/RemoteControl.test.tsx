import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { RemoteControl, remoteLinkOk } from './RemoteControl';

const URL = 'https://claude.ai/code/session_01TestRemoteSession0000';
const S = { id: 'abcdef12-3456-4789-8abc-def012345678', name: 'Fix login', kind: 'bg', status: 'idle' };
const ST = { available: true } as never;

describe('Remote Control', () => {
  it('connected: the link, a QR code drawn here, Copy and Open; how to turn it off', () => {
    render(<RemoteControl session={{ ...S, remoteUrl: URL }} status={ST} connect={vi.fn()} onClose={() => {}} />);
    expect(screen.getByText(/Connected/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: `QR code for ${URL}` }).querySelector('path')!.getAttribute('d')).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(screen.getByText(URL)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    const open = screen.getByRole('link', { name: 'Open' });
    expect(open).toHaveAttribute('href', URL);
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText(/claude attach abcdef12/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
  });
  it('only Claude Code\'s own link form is shown', () => {
    expect(remoteLinkOk(URL)).toBe(true);
    for (const u of ['https://evil.example/code/session_01TestRemote', 'javascript:alert(1)', 'https://claude.ai/code/session_x', undefined]) expect(remoteLinkOk(u)).toBe(false);
    render(<RemoteControl session={{ ...S, remoteUrl: 'https://evil.example/session_01TestRemoteSess' }} status={ST} connect={vi.fn()} onClose={() => {}} />);
    expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();
  });
  it('not connected: what it means first, then Connect; the link shows once the session has it', async () => {
    const connect = vi.fn().mockResolvedValue({ sessionId: S.id });
    const { rerender } = render(<RemoteControl session={S} status={ST} connect={connect} onClose={() => {}} />);
    expect(screen.getByText(/goes through Anthropic’s servers/)).toBeInTheDocument();
    expect(screen.getByText(/must stay on/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
    expect(connect).toHaveBeenCalledWith(S.id, {});
    expect(screen.getByRole('status').textContent).toMatch(/Connecting/);
    rerender(<RemoteControl session={{ ...S, remoteUrl: URL }} status={ST} connect={connect} onClose={() => {}} />);
    expect(screen.getByText(URL)).toBeInTheDocument();
  });
  it('no link after the wait: says why it may not work', async () => {
    vi.useFakeTimers();
    try {
      render(<RemoteControl session={S} status={ST} connect={vi.fn().mockResolvedValue({ sessionId: S.id })} onClose={() => {}} waitMs={1000} />);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
      await act(async () => { vi.advanceTimersByTime(1100); });
      expect(screen.getByRole('alert').textContent).toMatch(/claude\.ai login.*owner must allow it/);
    } finally { vi.useRealTimers(); }
  });
  it('open in a terminal: type /remote-control there, or close that terminal and connect here (takeOver)', async () => {
    const connect = vi.fn().mockResolvedValueOnce({ error: 'it is open in a terminal - type /remote-control there', terminal: true }).mockResolvedValueOnce({ sessionId: S.id });
    render(<RemoteControl session={{ ...S, kind: 'interactive' }} status={ST} connect={connect} onClose={() => {}} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect' })); });
    expect(screen.getByRole('button', { name: 'Copy /remote-control' })).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close the terminal and connect' })); });
    expect(connect).toHaveBeenLastCalledWith(S.id, { takeOver: true });
  });
  it('Connect waits while Claude works, and while the chat helper is off', () => {
    const { rerender } = render(<RemoteControl session={{ ...S, status: 'running' }} status={ST} connect={vi.fn()} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    rerender(<RemoteControl session={S} status={{ available: false } as never} connect={vi.fn()} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    expect(screen.getByText(/Start the chat helper first/)).toBeInTheDocument();
  });
});
