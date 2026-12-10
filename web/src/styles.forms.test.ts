import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('forms and tables read as what they are (design review)', () => {
  it('a field switched off looks switched off (the day summary time under an off toggle looked active)', () => {
    expect(css).toMatch(/\.setwin \.srow input:disabled\{[^}]*opacity:\.5[^}]*cursor:not-allowed/);
  });
  it('the Sessions table headers stay on one line ("Last active", "Sub-agents" wrapped and doubled the row)', () => {
    expect(css).toMatch(/\.htbl th\{[^}]*white-space:nowrap/);
  });
  it('times in the Sessions table use tabular sans digits, not monospace words', () => {
    expect(css).toMatch(/\.htbl td\.tnum\{[^}]*font-variant-numeric:tabular-nums/);
  });
});

describe('tables inside edge-to-edge cards line up with the card title', () => {
  it('the first and last columns get the card padding (16px), like the title', () => {
    expect(css).toMatch(/\.card\.flush \.tbl :is\(th,td\):first-child\{padding-left:16px\}/);
    expect(css).toMatch(/\.card\.flush \.tbl :is\(th,td\):last-child\{padding-right:16px\}/);
  });
});

describe('Settings cards are not darker than their dialog in the light theme', () => {
  it('a settings card uses the raised-card surface (the dialog colour in light, a step up in dim)', () => {
    expect(css).toMatch(/\.setcard\{[^}]*background:var\(--rootbg\)/);
  });
  it('a disabled button looks disabled everywhere, not only in New session (QA: Send, Add server, Add rule looked live)', () => {
    expect(css).toMatch(/\.btn:disabled[^{]*\{[^}]*opacity:\.45[^}]*cursor:not-allowed/);
    expect(css).toMatch(/\.btn:disabled:hover\{[^}]*border-color:var\(--line\)/);
  });
});


describe('New session dialog', () => {
  const ns = fs.readFileSync(path.join(__dirname, 'styles/newsession.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('Start / Cancel stick to the bottom while the dialog scrolls', () => {
    expect(ns).toMatch(/\.ns \.modal-f\{[^}]*position:sticky[^}]*bottom:/);
  });
});

describe('Extensions → MCP servers table', () => {
  const tk = fs.readFileSync(path.join(__dirname, 'styles/toolkit.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('drops its less used columns on a narrow card instead of cutting the last ones', () => {
    expect(tk).toMatch(/\.tk-mcpcard\{container-type:inline-size\}/);
    expect(tk).toMatch(/@container \(max-width:\d+px\)\{\.tk-mcp [^{]*nth-child\(4\)[^{]*\{display:none\}/);
  });
});

describe('small controls', () => {
  const shell = fs.readFileSync(path.join(__dirname, 'styles/shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('the info marks, + New session in a folder and "Write into this session" have a 24 px hit area', () => {
    expect(shell).toMatch(/:is\(\.ainfo,\.lb-info,\.sl-new,\.chat-take\)::after\{content:"";position:absolute;inset:-4px\}/);
  });
  it('the graph\'s Hide N / +N fold button has a 24 px hit area too (it stays absolutely placed)', () => {
    expect(shell).toMatch(/\.collapse::after\{content:"";position:absolute;inset:-3px\}/);
  });
  it('+ New session in a folder shows the same focus ring as every other control (it had a 1px border only)', () => {
    const ns = fs.readFileSync(path.join(__dirname, 'styles/newsession.css'), 'utf8');
    expect(ns).not.toMatch(/\.sl-new:focus-visible\{[^}]*outline:none/);
    expect(ns).not.toMatch(/\.sl-new:hover,\.sl-new:focus-visible\{[^}]*outline:none/);
  });
});

describe('graph cards', () => {
  it('a session name that does not fit beside its badges keeps one line: the badges wrap together to a line of their own', () => {
    const c = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
    expect(c).toMatch(/\.node\.root \.t\{flex-wrap:wrap/);
    expect(c).toMatch(/\.node\.root \.t \.tbadges\{[^}]*flex:none/);
  });
  it('on a small sub-agent tile the Hide N button sits above the arrow that leaves its middle (it covered the line)', () => {
    const g = fs.readFileSync(path.join(__dirname, 'styles/graph.css'), 'utf8');
    expect(g).toMatch(/\.canvas \.node\.agtile \.collapse\{top:-4px\}/);
  });
});

describe('header', () => {
  it('the app name is in the text colour: the orange mark is the one accent (blue name and orange mark competed)', () => {
    expect(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8')).toMatch(/\.logo span\{color:var\(--txt\)\}/);
  });
});
