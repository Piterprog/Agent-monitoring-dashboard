import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const shell = fs.readFileSync(path.join(__dirname, 'styles/shell.css'), 'utf8');

describe('banner animation', () => {
  it('the centred banner keeps translateX(-50%) in every frame of its entry animation, so it never jumps sideways', () => {
    const anim = /\.banner\{[^}]*animation:([a-z0-9-]+)/.exec(css)?.[1];
    expect(anim).toBeDefined();
    const frames = new RegExp(`@keyframes ${anim}\\{(.*?\\})\\}`).exec(css)?.[1] ?? '';
    expect(frames).toContain('translateX(-50%)');
    for (const t of frames.match(/transform:[^;}]+/g) ?? []) expect(t).toMatch(/translate(X)?\(-50%/);
  });
  it('a nudge in the bottom stack is not centred by itself (transform:none), so it uses an animation without the shift', () => {
    const rule = /\.nudges \.banner\.nudge\{([^}]*)\}/.exec(shell)?.[1] ?? '';
    expect(rule).toContain('transform:none');
    expect(rule).toMatch(/animation(-name)?:fadein/);
  });
  it('on Chats the nudges sit at the top, under the headers, never over the live "Thinking…" line above the message box', () => {
    const rule = /body:has\(\.chats \.dcompose\) \.nudges\{([^}]*)\}/.exec(shell)?.[1] ?? '';
    expect(rule).toMatch(/top:calc\(/);
    expect(rule).toContain('bottom:auto');
  });
  it('on Chats the nudges never cover the conversation: its header moves down by their height (the permission box stays readable)', () => {
    // only the conversation's header grows by their height: the side panel beside it keeps its full height (moving the page left a strip over it)
    expect(shell).toMatch(/body:has\(\.chats \.dcompose\) \.drawer\.page \.dhead\{padding-top:var\(--nudge-h/);
    expect(shell).not.toMatch(/\.drawer\.page\{top:var\(--nudge-h/);
    const top = /body:has\(\.chats \.dcompose\) \.nudges\{[^}]*top:calc\(([^)]*)\)/.exec(shell)?.[1] ?? '';
    expect(top).not.toContain('64px'); // right under the app header, not over the conversation's own header
  });
  it('a narrow window: the side panel that slides over the chat starts under the nudges (they hid its title and ✕)', () => {
    expect(shell).toMatch(/body:has\(\.chats \.dcompose\) \.drawer\.page\.sideover>\.dside\.sp\{top:var\(--nudge-h/);
  });
  it('the Agents graph leaves room under its last cards for the nudges too', () => {
    expect(shell).toMatch(/main>\.view\.on:is\([^)]*#vD[^)]*\)::after/);
  });
});
