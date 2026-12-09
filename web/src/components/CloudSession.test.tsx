import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { CloudSession as C } from '@av/shared';
import { CloudSession, teleportCmd } from './CloudSession';

const S: C = { id: 'session_01TestCloudSession000', url: 'https://claude.ai/code/session_01TestCloudSession000', title: 'Fix the login test', cwd: '/Users/u/my app', task: 'Fix the login test', createdAt: Date.now() - 60_000 };

describe('CloudSession', () => {
  it('its link (with a QR code) and where its conversation is', () => {
    render(<CloudSession session={S} send={vi.fn()} remove={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Fix the login test' })).toBeInTheDocument();
    const open = screen.getByRole('link', { name: /Open at claude.ai/ });
    expect(open).toHaveAttribute('href', S.url);
    expect(open).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('img', { name: /QR code/ })).toBeInTheDocument();
    expect(screen.getByText(/runs in Anthropic’s cloud/)).toBeInTheDocument();
    expect(document.querySelector('.cloud-sub')!.textContent).toMatch(/started 1m ago$/);
  });
  it('a link that is not Claude Code\'s own is never shown', () => {
    render(<CloudSession session={{ ...S, url: 'https://evil.example/x' }} send={vi.fn()} remove={vi.fn()} />);
    expect(screen.queryByRole('link', { name: /Open at claude.ai/ })).toBeNull();
  });
  it('teleport: the command to pull it into a terminal, the folder quoted', () => {
    expect(teleportCmd(S)).toBe(`cd '/Users/u/my app' && claude --teleport ${S.id}`);
    expect(teleportCmd({ ...S, cwd: "/Users/u/it's" })).toBe(`cd '/Users/u/it'\\''s' && claude --teleport ${S.id}`);
    expect(teleportCmd({ ...S, cwd: '/Users/u/app' })).toBe(`cd /Users/u/app && claude --teleport ${S.id}`);
    render(<CloudSession session={S} send={vi.fn()} remove={vi.fn()} />);
    expect(screen.getByText(teleportCmd(S))).toBeInTheDocument();
  });
  it('a follow-up: sent, the box emptied, says where the reply is; an error stays with the text', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('session archived')).mockResolvedValue(undefined);
    render(<CloudSession session={S} send={send} remove={vi.fn()} />);
    const box = screen.getByLabelText('Follow-up message');
    fireEvent.change(box, { target: { value: 'also the docs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('session archived');
    expect(box).toHaveValue('also the docs');
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenLastCalledWith(S.id, 'also the docs');
    await waitFor(() => expect(box).toHaveValue(''));
    expect(screen.getByRole('status')).toHaveTextContent(/Sent/);
  });
  it('Remove from list: asked first; the cloud session itself stays', async () => {
    const remove = vi.fn(async () => {});
    render(<CloudSession session={S} send={vi.fn()} remove={remove} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from list…' }));
    expect(screen.getByText(/stays at claude.ai/)).toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(S.id));
  });
});
