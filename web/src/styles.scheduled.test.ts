import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const rule = (sel: string) => { const i = css.lastIndexOf(sel + '{'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('Scheduled tasks cards keep one height', () => {
  it('the cards of a row stretch to the tallest, the title is one line, the session button sits at the bottom', () => {
    expect(rule('.stasks')).toContain('align-items:stretch');
    expect(rule('.st-t')).toContain('white-space:nowrap');
    expect(rule('.st-t')).toContain('text-overflow:ellipsis');
    expect(rule('.st-foot')).toContain('margin-top:auto');
  });
});
