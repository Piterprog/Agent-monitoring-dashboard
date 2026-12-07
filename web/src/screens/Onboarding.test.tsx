import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Onboarding } from './Onboarding';

describe('Onboarding', () => {
  const start = async (detected = 'team' as const) => {
    const onDone = vi.fn();
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'Alex', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={onDone} detected={detected} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    const input = await screen.findByLabelText(/what should i call you/i);
    const next = screen.getByRole('button', { name: /next/i });
    expect(next).toBeDisabled();
    fireEvent.change(input, { target: { value: 'Alex' } });
    fireEvent.click(screen.getByRole('radio', { name: /^7d/ }));
    fireEvent.click(next);
    return { onDone, api };
  };
  it('PRESS START → name + retention → your plan → saves everything', async () => {
    const { onDone, api } = await start();
    expect(await screen.findByText(/Your plan/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Seat price per month (USD)'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: /let's go/i }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.setProfile).toHaveBeenCalledWith('Alex');
    expect(api.updateSettings).toHaveBeenCalledWith({ retentionDays: 7, plan: 'team', planPriceUsd: 200, planConfirmed: true, checkUpdates: true });
  });
  it('Skip on the plan step keeps the detected plan and does not ask again', async () => {
    const { onDone, api } = await start();
    fireEvent.click(await screen.findByRole('button', { name: /skip/i }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.updateSettings).toHaveBeenCalledWith({ retentionDays: 7, planConfirmed: true, checkUpdates: true });
  });
  it('the plan detected after the form opened is the one saved (never "API key" by accident)', async () => {
    const onDone = vi.fn();
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'P', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    const { rerender } = render(<Onboarding api={api} onDone={onDone} detected={null} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.change(await screen.findByLabelText(/what should i call you/i), { target: { value: 'P' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    rerender(<Onboarding api={api} onDone={onDone} detected="max" />);
    fireEvent.click(await screen.findByRole('button', { name: /let's go/i }));
    await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalled());
    expect(api.updateSettings.mock.calls[0][0]).toMatchObject({ plan: 'max' });
  });

  it('replaying the intro starts from your current name, history and plan — finishing it changes nothing you did not touch', async () => {
    const onDone = vi.fn();
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'Alex', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={onDone} onCancel={() => {}} detected="team" initial={{ name: 'Alex', retentionDays: 30, plan: { plan: 'team', priceUsd: 200 } }} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(await screen.findByLabelText(/what should i call you/i)).toHaveValue('Alex');
    expect(screen.getByRole('radio', { name: /^30d/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByLabelText('Seat price per month (USD)')).toHaveValue(200);
    fireEvent.click(screen.getByRole('button', { name: /let's go/i }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.updateSettings).toHaveBeenCalledWith({ retentionDays: 30, plan: 'team', planPriceUsd: 200, planConfirmed: true, checkUpdates: true });
  });
  it('a replay that keeps less history asks before anything is deleted', async () => {
    const onDone = vi.fn();
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'Alex', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={onDone} onCancel={() => {}} detected="team" initial={{ name: 'Alex', retentionDays: 30, plan: { plan: 'team', priceUsd: 200 } }} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('radio', { name: /^7d/ }));
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(await screen.findByRole('button', { name: /let's go/i }));
    expect(await screen.findByText(/Delete history older than 7 days now\? This cannot be undone/)).toBeInTheDocument();
    expect(api.updateSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /delete and continue/i }));
    await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ retentionDays: 7 })));
  });
  it('a failed save is shown and can be retried (no silent dead end)', async () => {
    const onDone = vi.fn();
    const api = { setProfile: vi.fn().mockRejectedValueOnce(new Error('502')).mockResolvedValue({ name: 'P', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={onDone} detected="pro" />);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.change(await screen.findByLabelText(/what should i call you/i), { target: { value: 'P' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(await screen.findByRole('button', { name: /let's go/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't save/);
    fireEvent.click(screen.getByRole('button', { name: /let's go/i }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
  });
  it('a replayed intro can be left with Esc from any step, saving nothing; the first run cannot (there is no dashboard yet)', async () => {
    const api = { setProfile: vi.fn(), updateSettings: vi.fn() };
    const onCancel = vi.fn();
    const { unmount } = render(<Onboarding api={api} onDone={vi.fn()} onCancel={onCancel} detected="team" initial={{ name: 'Alex', retentionDays: 30, plan: { plan: 'team', priceUsd: 200 } }} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    await screen.findByLabelText(/what should i call you/i);
    fireEvent.keyDown(screen.getByLabelText(/what should i call you/i), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await screen.findByText('Your plan');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(api.setProfile).not.toHaveBeenCalled();
    unmount();
    render(<Onboarding api={api} onDone={vi.fn()} detected="team" />);
    fireEvent.keyDown(window, { key: 'Enter' });
    await screen.findByLabelText(/what should i call you/i);
    expect(() => fireEvent.keyDown(window, { key: 'Escape' })).not.toThrow();
    expect(screen.getByLabelText(/what should i call you/i)).toBeInTheDocument();
  });

  it('the plan step has a way back to the name', async () => {
    const api = { setProfile: vi.fn(), updateSettings: vi.fn() };
    render(<Onboarding api={api} onDone={() => {}} detected="pro" />);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.change(await screen.findByLabelText(/what should i call you/i), { target: { value: 'P' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(await screen.findByRole('button', { name: /back/i }));
    expect(await screen.findByLabelText(/what should i call you/i)).toHaveValue('P');
  });
  it('the account still unknown: no plan is marked "detected" (not API key by default)', async () => {
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'P', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={() => {}} detected={null} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.change(await screen.findByLabelText(/what should i call you/i), { target: { value: 'P' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await screen.findByText(/Your plan/);
    expect(screen.getAllByRole('radio').filter(r => r.textContent!.includes('detected'))).toHaveLength(0);
  });
});

describe('Onboarding promise', () => {
  it('the third pill speaks of usage and limits (no $ — on a plan dollars are hidden by default)', async () => {
    const fs = await import('node:fs'); const path = await import('node:path');
    const src = fs.readFileSync(path.join(__dirname, 'Onboarding.tsx'), 'utf8');
    expect(src).toContain('Usage &amp; limits');
    expect(src).not.toContain('Cost &amp; limits');
  });

  it('the name step shows the version check, on by default, says what it fetches, and saves an untick', async () => {
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'Alex', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={() => {}} detected="team" />);
    fireEvent.click(screen.getByText('PRESS START'));
    fireEvent.change(screen.getByLabelText('What should I call you?'), { target: { value: 'Alex' } });
    const box = screen.getByRole('checkbox', { name: /Check for new versions/ });
    expect(box).toBeChecked();
    expect(screen.getByText(/Agent Monitor and Claude Code release notes from GitHub every few hours, nothing about you/)).toBeInTheDocument();
    fireEvent.click(box);
    fireEvent.click(screen.getByText(/^Next/));
    fireEvent.click(screen.getByRole('button', { name: /let's go/i }));
    await vi.waitFor(() => expect(api.updateSettings).toHaveBeenCalled());
    expect(api.updateSettings.mock.calls[0][0]).toMatchObject({ checkUpdates: false });
  });
  it('a replayed intro starts with the update check as it is now', () => {
    const api = { setProfile: vi.fn(), updateSettings: vi.fn() };
    render(<Onboarding api={api as never} onDone={() => {}} onCancel={() => {}} detected="team" initial={{ name: 'Alex', retentionDays: 30, plan: { plan: 'team', priceUsd: 200 }, checkUpdates: false }} />);
    fireEvent.click(screen.getByText('PRESS START'));
    expect(screen.getByRole('checkbox', { name: /Check for new versions/ })).not.toBeChecked();
  });

  const toName = async (props: Partial<Parameters<typeof Onboarding>[0]> = {}) => {
    const api = { setProfile: vi.fn().mockResolvedValue({ name: 'P', createdAt: 1 }), updateSettings: vi.fn().mockResolvedValue({}) };
    render(<Onboarding api={api} onDone={() => {}} detected="pro" {...props} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    return { api, input: await screen.findByLabelText(/what should i call you/i) };
  };
  it('a retention option is named by its words, and the arrows move the choice (one tab stop)', async () => {
    await toName();
    const two = screen.getByRole('radio', { name: /^14d.*Two weeks.*recommended/ });
    expect(two).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: /^7d/ })).toHaveAttribute('tabindex', '-1');
    two.focus();
    fireEvent.keyDown(two, { key: 'ArrowRight' });
    const month = screen.getByRole('radio', { name: /^30d/ });
    expect(month).toHaveAttribute('aria-checked', 'true');
    expect(document.activeElement).toBe(month);
    fireEvent.keyDown(month, { key: 'ArrowLeft' });
    expect(screen.getByRole('radio', { name: /^14d/ })).toHaveAttribute('aria-checked', 'true');
  });
  it('two steps, the current one marked; the plan step takes the focus on its main button', async () => {
    const { input } = await toName();
    const steps = () => screen.getAllByText(/^\d · /).map(e => [e.textContent, e.getAttribute('aria-current')]);
    expect(steps()).toEqual([['1 · You', 'step'], ['2 · Plan', null]]);
    fireEvent.change(input, { target: { value: 'P' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    const go = await screen.findByRole('button', { name: /let's go/i });
    expect(document.activeElement).toBe(go);
    expect(steps()).toEqual([['1 · You', null], ['2 · Plan', 'step']]);
  });
  it('Enter on a blank name says what is missing', async () => {
    const { input } = await toName();
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('Enter a name to continue')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(input, { target: { value: 'P' } });
    expect(screen.queryByText('Enter a name to continue')).toBeNull();
  });
  it('a replay says the plan is your saved one, and the way back reads "Back to dashboard"', async () => {
    const { input } = await toName({ onCancel: () => {}, initial: { name: 'P', retentionDays: 14, plan: { plan: 'pro', priceUsd: null } } });
    expect(screen.getByRole('button', { name: 'Back to dashboard' })).toBeInTheDocument();
    expect(input).toHaveValue('P');
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(await screen.findByText(/^Your saved plan/)).toBeInTheDocument();
  });
  it('the launch line is announced', async () => {
    const { input } = await toName();
    fireEvent.change(input, { target: { value: 'P' } });
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(await screen.findByRole('button', { name: /let's go/i }));
    expect(await screen.findByRole('status')).toHaveTextContent('Loading your agents…');
  });
  it('the background is a quiet dot grid, without the decorative agent trees', () => {
    const { container } = render(<Onboarding api={{ setProfile: vi.fn(), updateSettings: vi.fn() } as never} onDone={() => {}} />);
    expect(container.querySelector('.onb-field rect')).not.toBeNull();
    expect(container.querySelector('.onb-tree, .onb-node, .onb-edge')).toBeNull();
  });
  it('the start page says T switches the theme', () => {
    render(<Onboarding api={{ setProfile: vi.fn(), updateSettings: vi.fn() } as never} onDone={() => {}} />);
    expect(screen.getByText(/theme/).textContent).toMatch(/T theme/);
  });
  it('the name field counts down near its 40-character limit', async () => {
    const { input } = await toName();
    fireEvent.change(input, { target: { value: 'x'.repeat(20) } });
    expect(screen.queryByText(/\/ 40/)).toBeNull();
    fireEvent.change(input, { target: { value: 'x'.repeat(33) } });
    expect(screen.getByText('33 / 40')).toBeInTheDocument();
  });
});
