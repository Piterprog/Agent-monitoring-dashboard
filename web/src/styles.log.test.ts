import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');

describe('no activity log', () => {
  it('the bottom Activity log is gone: no component, no tab, no space reserved for it', () => {
    expect(fs.existsSync(path.join(__dirname, 'components/ActivityLog.tsx'))).toBe(false);
    expect(read('App.tsx')).not.toContain('ActivityLog');
    const css = read('styles.css') + read('styles/shell.css') + read('styles/chat.css');
    expect(css).not.toMatch(/\.logtab|--logh|\.log \.lh|body\.nolog/);
    expect(read('styles.css')).toMatch(/main\{position:absolute;top:56px;left:0;right:0;bottom:0\}/);
    expect(read('components/ShortcutHelp.tsx')).not.toContain('activity log');
  });
});
