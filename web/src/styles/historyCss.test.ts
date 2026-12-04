import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'history.css'), 'utf8');

describe('Sessions table fits its card (no sideways scroll)', () => {
  it('the name, project and branch columns shrink and cut with …, instead of widening the table', () => {
    expect(css).toMatch(/\.htbl td\.sname\{[^}]*max-width:0[^}]*text-overflow:ellipsis/);
    expect(css).toMatch(/\.htbl td\.hproj,\.htbl td\.hbranch\{[^}]*max-width:0[^}]*text-overflow:ellipsis/);
  });
});
