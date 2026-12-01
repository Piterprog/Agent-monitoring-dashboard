import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { ShortcutHelp } from './ShortcutHelp';

describe('ShortcutHelp', () => {
  it('each key is its own key cap ("⌘K" or "Ctrl K"), never one cap broken over two lines', () => {
    const { container } = render(<ShortcutHelp onClose={() => {}} />);
    const first = container.querySelector('tbody tr td.keys')!;
    expect([...first.querySelectorAll('kbd')].map(k => k.textContent)).toEqual(['⌘K', 'Ctrl K']);
    expect(first.textContent).toContain('or');
    const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
    expect(css).toMatch(/\.modal \.tbl td\.keys\{[^}]*white-space:nowrap/);
  });
});
