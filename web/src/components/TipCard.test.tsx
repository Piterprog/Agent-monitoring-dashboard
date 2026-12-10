import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { Tip } from '@av/shared';
import { TipCard } from './TipCard';

const tip = (o: Partial<Tip> = {}): Tip => ({ key: 'ctx-churn:S:2', rule: 'ctx-churn', level: 'tip', topic: 'context', sessionId: 'S', subject: 'S', title: 'Save progress to a file, then start fresh', why: 'Compacted 2 times', action: { kind: 'prompt', text: 'Write the plan to PROGRESS.md' }, docUrl: 'https://code.claude.com/docs/en/commands', firedAt: 1, ...o });

describe('TipCard', () => {
  it('a docs link opens only an https page on Claude\'s own docs hosts; anything else is not a link at all', () => {
    const docs = (docUrl: string) => { const r = render(<TipCard tip={tip({ docUrl })} onAct={() => {}} onMute={() => {}} />); const l = screen.queryByRole('link', { name: /Docs/ }); const h = l?.getAttribute('href') ?? null; r.unmount(); return h; };
    expect(docs('https://code.claude.com/docs/en/skills')).toBe('https://code.claude.com/docs/en/skills');
    expect(docs('javascript:alert(1)')).toBeNull();
    expect(docs('https://evil.example/docs')).toBeNull();
    expect(docs('http://code.claude.com/docs')).toBeNull();
    expect(docs('//code.claude.com.evil.example/x')).toBeNull();
  });
  it('an open action goes only to a dashboard route (#/…)', () => {
    const go = (route: string) => { const r = render(<TipCard tip={tip({ action: { kind: 'open', text: 'Open it', route } })} onAct={() => {}} onMute={() => {}} />); const h = screen.queryByRole('link', { name: 'Open it' })?.getAttribute('href') ?? null; r.unmount(); return h; };
    expect(go('#/scheduled')).toBe('#/scheduled');
    expect(go('javascript:alert(1)')).toBeNull();
    expect(go('https://evil.example/#/x')).toBeNull();
  });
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
  it('an allow-rule tip: Add rule shows the exact change first, then writes it once and counts as acted', async () => {
    const addRule = vi.fn().mockResolvedValue({ added: true });
    const onAct = vi.fn();
    const t = tip({ key: 'allow-rule:npm test:npm test', rule: 'allow-rule', action: { kind: 'command', text: 'Bash(npm test *)' } });
    render(<TipCard tip={t} onAct={onAct} onMute={() => {}} addRule={addRule} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    const d = screen.getByRole('group', { name: 'Add this allow rule?' });
    expect(d).toHaveTextContent('~/.claude/settings.json');
    expect(d).toHaveTextContent(/every project/);
    expect(addRule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add it' }));
    expect(addRule).toHaveBeenCalledWith('Bash(npm test *)');
    await act(async () => {});
    expect(screen.getByRole('status')).toHaveTextContent(/Added/);
    expect(onAct).toHaveBeenCalledWith('allow-rule:npm test:npm test', 'acted');
  });
  it('Add rule: Cancel writes nothing; a refusal is shown in words; other tips have no Add rule', async () => {
    const addRule = vi.fn().mockRejectedValue(new Error('chat helper is not running'));
    const t = tip({ rule: 'allow-rule', action: { kind: 'command', text: 'Bash(npm test *)' } });
    const { unmount } = render(<TipCard tip={t} onAct={() => {}} onMute={() => {}} addRule={addRule} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(addRule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add it' }));
    await act(async () => {});
    expect(screen.getByRole('alert')).toHaveTextContent(/not running/);
    unmount();
    render(<TipCard tip={tip({ action: { kind: 'command', text: '/compact' } })} onAct={() => {}} onMute={() => {}} addRule={addRule} />);
    expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull();
  });
});
