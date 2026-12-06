import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { ShortcutHelp } from './ShortcutHelp';

describe('ShortcutHelp', () => {
  it('each key is its own key cap ("Ctrl K"), never one cap broken over two lines', () => {
    const { container } = render(<ShortcutHelp onClose={() => {}} />);
    const first = container.querySelector('tbody tr td.keys')!;
    expect([...first.querySelectorAll('kbd')].map(k => k.textContent)).toEqual(['Ctrl K']);
    const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
    expect(css).toMatch(/\.modal \.tbl td\.keys\{[^}]*white-space:nowrap/);
  });

  it('lists the chat box keys too: Enter sends (or queues while Claude works), Shift+Enter, ↑ for the last queued one', () => {
    const { container } = render(<ShortcutHelp onClose={() => {}} />);
    const t = container.textContent!;
    expect(t).toMatch(/Enter.*Send the message — while Claude works it waits in the queue/);
    expect(t).toMatch(/Shift Enter.*New line/);
    expect(t).toMatch(/↑.*empty message box: edit the last queued message/);
    expect(t).toMatch(/Tab.*use the reply Claude suggests/);
  });
});
