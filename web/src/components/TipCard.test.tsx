import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Tip } from '@av/shared';
import { TipCard } from './TipCard';

const tip = (o: Partial<Tip> = {}): Tip => ({ key: 'ctx-churn:S:2', rule: 'ctx-churn', level: 'tip', topic: 'context', sessionId: 'S', subject: 'S', title: 'Save progress to a file, then start fresh', why: 'Compacted 2 times', action: { kind: 'prompt', text: 'Write the plan to PROGRESS.md' }, docUrl: 'https://code.claude.com/docs/en/commands', firedAt: 1, ...o });

describe('TipCard', () => {
  it('shows the habit, the reason from your data and a docs link that opens a new tab', () => {
    render(<TipCard tip={tip()} onAct={() => {}} onMute={() => {}} />);
    expect(screen.getByText('Save progress to a file, then start fresh')).toBeInTheDocument();
    expect(screen.getByText('Compacted 2 times')).toBeInTheDocument();
    const docs = screen.getByRole('link', { name: /Docs/ });
    expect(docs.getAttribute('href')).toBe('https://code.claude.com/docs/en/commands');
    expect(docs.getAttribute('target')).toBe('_blank');
    expect(docs.getAttribute('rel')).toContain('noopener');
  });
  it('Copy writes the action text and counts as acted', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const onAct = vi.fn();
    render(<TipCard tip={tip()} onAct={onAct} onMute={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Copy prompt/ }));
    expect(writeText).toHaveBeenCalledWith('Write the plan to PROGRESS.md');
    await vi.waitFor(() => expect(onAct).toHaveBeenCalledWith('ctx-churn:S:2', 'acted'));
  });
  it('Ask Claude hands the prompt over; disabled with a reason when chat cannot run', () => {
    const onAsk = vi.fn();
    const { unmount } = render(<TipCard tip={tip()} onAct={() => {}} onMute={() => {}} onAsk={onAsk} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude' }));
    expect(onAsk).toHaveBeenCalledWith(tip());
    unmount();
    render(<TipCard tip={tip()} onAct={() => {}} onMute={() => {}} onAsk={onAsk} askDisabled="The chat bridge is not running" />);
    const b = screen.getByRole('button', { name: 'Ask Claude' });
    expect(b).toBeDisabled();
    expect(b.getAttribute('title')).toBe('The chat bridge is not running');
  });
  it('a command has Copy but no Ask Claude', () => {
    render(<TipCard tip={tip({ action: { kind: 'command', text: '/compact' } })} onAct={() => {}} onMute={() => {}} onAsk={() => {}} />);
    expect(screen.getByRole('button', { name: /Copy command/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask Claude' })).toBeNull();
    expect(screen.getByText('/compact')).toBeInTheDocument();
  });
  it('Got it, Not now and Don’t show tips like this', () => {
    const onAct = vi.fn(), onMute = vi.fn();
    render(<TipCard tip={tip()} onAct={onAct} onMute={onMute} />);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(onAct).toHaveBeenCalledWith('ctx-churn:S:2', 'dismiss');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onAct).toHaveBeenCalledWith('ctx-churn:S:2', 'snooze');
    fireEvent.click(screen.getByRole('button', { name: /Don.t show tips like this/ }));
    expect(onMute).toHaveBeenCalledWith('ctx-churn');
  });
  it('a plugin tip names the plugin with its own description', () => {
    render(<TipCard tip={tip({ rule: 'plugin-match', plugin: { name: 'typescript-lsp', description: 'TypeScript language server' }, action: { kind: 'command', text: '/plugin install typescript-lsp@claude-plugins-official' } })} onAct={() => {}} onMute={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Plugin: typescript-lsp' })).toBeInTheDocument();
    expect(screen.getByText('TypeScript language server')).toBeInTheDocument();
  });
  it('a tip that a Library entry teaches links to it: Learn how', () => {
    render(<TipCard tip={tip({ learn: 'compact' })} onAct={() => {}} onMute={() => {}} />);
    expect(screen.getByRole('link', { name: /Learn how/ }).getAttribute('href')).toBe('#/tips/compact');
  });
});
