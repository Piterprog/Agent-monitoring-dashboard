import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const motion = read('styles/motion.css');
const all = read('styles.css') + motion;

describe('entrances: nothing pops in from nowhere', () => {
  it('dialogs, the command palette and the search results rise in (not only their backdrop)', () => {
    expect(motion).toMatch(/@keyframes m-pop\{from\{opacity:0;transform:translateY\(8px\) scale\(\.98\)\}/);
    expect(motion).toMatch(/\.modal,\.cmdk,\.sr\{animation:m-pop 220ms var\(--m-ease\) both\}/);
  });
  it('menus and notes rise in; folded content and warnings fade in', () => {
    expect(motion).toMatch(/\.cw-menu\{animation:m-pop 160ms var\(--m-ease\) both\}/);
    expect(motion).toMatch(/\.updnote\{animation:m-pop 300ms var\(--m-ease\) both\}/);
    expect(motion).toMatch(/\.st-p,\.limwarn,\.dc-win\{animation:fadein 220ms var\(--m-ease\) both\}/);
  });
  it('switching a side panel tab or a Settings section fades the new pane in', () => {
    expect(motion).toMatch(/\.dpane:not\(\[hidden\]\),\.setpane\.on\{animation:m-fade 180ms var\(--m-ease\)\}/);
  });
  it('no "transition: all" (it animates layout by accident)', () => {
    expect(all).not.toMatch(/transition:all\b/);
  });
});
