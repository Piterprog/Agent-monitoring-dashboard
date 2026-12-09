import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('journal chat', () => {
  it('no scroll of its own (the panel scrolls; a scroll inside a scroll caught the wheel), lined up with the journal bar', () => {
    const rule = css.match(/\.chatlog\{[^}]*\}/)![0];
    expect(rule).toMatch(/padding:12px 18px 16px/);
    expect(rule).not.toMatch(/max-height|overflow/);
  });
  it('"Newest" floats at the bottom of the panel while the chat is in view', () => {
    expect(css).toMatch(/\.cnew\{[^}]*position:sticky[^}]*bottom:/);
  });
  it('a group sits on its side and is never wider than a readable line', () => {
    expect(css).toMatch(/\.cg\.me\{[^}]*align-self:flex-end[^}]*max-width:min\(80%,60ch\)/);
    expect(css).toMatch(/\.cg\.ai\{[^}]*align-self:flex-start[^}]*max-width:min\(88%,72ch\)/);
  });
  it('Claude\'s bubble stands off the panel in both themes (its own --bubble token); yours is tinted blue', () => {
    expect(css).toMatch(/:root,\[data-theme=light\]\{[^}]*--bubble:#/);
    expect(css).toMatch(/\[data-theme=dim\]\{[^}]*--bubble:#/);
    expect(css).toMatch(/\.cg\.ai \.cb-b\{[^}]*background:var\(--bubble\)/);
    expect(css).toMatch(/\.cg\.me \.cb-b\{[^}]*background:color-mix\(in srgb,var\(--run\)/);
  });
  it('a prompt keeps its line breaks; long words never widen a bubble', () => {
    expect(css).toMatch(/\.cg\.me \.cb-c\{[^}]*white-space:pre-wrap/);
    expect(css).toMatch(/\.cb-b\{[^}]*overflow-wrap:anywhere/);
  });
  it('a folded message fades out (the text, not the bubble) above its Show more button', () => {
    expect(css).toMatch(/\.cb-b\.fold \.cb-c\{[^}]*max-height:[^;}]+;[^}]*overflow:hidden[^}]*mask-image:linear-gradient/);
  });
  it('group names and day lines are muted (readable), never dim', () => {
    expect(css).toMatch(/\.cg-h\{[^}]*color:var\(--mut\)/);
    expect(css).toMatch(/\.cday\{[^}]*color:var\(--mut\)/);
  });
  it('the journal filter labels never wrap under their counts', () => {
    expect(css).toMatch(/\.jbar \.seg button\{[^}]*white-space:nowrap/);
    expect(css).toMatch(/\.jbar>\.btn\{[^}]*white-space:nowrap[^}]*flex:none/); // "⬇ .md" stays one line
  });
});

describe('side panel tabs', () => {
  it('a hidden pane is gone even though .dscroll is a flex box; the header never scrolls away', () => {
    expect(css).toMatch(/\.drawer \.dpane\[hidden\]\{display:none!important\}/);
    expect(css).toMatch(/\.drawer \.dhead\{[^}]*flex:none/);
  });
  it('tabs read as tabs: the selected one underlined in the accent, the count quieter', () => {
    expect(css).toMatch(/\.dtabs button\[aria-selected="true"\]\{[^}]*border-bottom-color:var\(--run\)/);
    expect(css).toMatch(/\.dtabs \.n\{[^}]*color:var\(--dim\)/);
  });
});

describe('writing from the Chat tab', () => {
  it('the Chat tab is a column: the conversation scrolls, the box stays under it', () => {
    expect(css).toMatch(/\.drawer \.dchat\{[^}]*display:flex[^}]*flex-direction:column/);
    expect(css).toMatch(/\.drawer \.dcompose\{[^}]*flex:none/);
  });
  it('live turns read like the history bubbles: yours on the right, Claude on the left', () => {
    expect(css).toMatch(/\.dchat \.turn \.me\{[^}]*align-self:flex-end/);
    expect(css).toMatch(/\.dchat \.turn \.bot\{[^}]*align-self:flex-start/);
  });
});

describe('the folded steps list does not style the token-mix labels (both use .cs-l)', () => {
  it('the list rule is scoped to the ul, and a token label stays on one line', () => {
    const chats = fs.readFileSync(path.join(__dirname, 'styles', 'chats.css'), 'utf8');
    expect(chats).not.toMatch(/(^|[},\s])\.cs-l\{/m);
    expect(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8')).toMatch(/\.cs-row \.cs-l\{[^}]*white-space:nowrap/);
  });
});

describe('the chat page header badges', () => {
  const chats = fs.readFileSync(path.join(__dirname, 'styles/chats.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('a badge that does not fit drops whole (one row, the next row hidden), never cut mid-word', () => {
    expect(chats).toMatch(/\.drawer\.page \.hd \.sub\{[^}]*flex-wrap:wrap[^}]*max-height:18px[^}]*overflow:hidden/);
    expect(chats).toMatch(/\.drawer\.page \.hd \.sub \.slbit\{[^}]*text-overflow:ellipsis/);
  });
});

describe('chat rows, steps and files read whole (QA)', () => {
  const chats = fs.readFileSync(path.join(__dirname, 'styles/chats.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const files = fs.readFileSync(path.join(__dirname, 'styles/files.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('every ⋯ item with a hint stacks name over hint (Rename… / Fork… ran into theirs)', () => {
    expect(chats).toMatch(/\.ch-menu \[role=menuitem\]>span\{[^}]*flex-direction:column/);
  });
  it('the step count and failures of a "∴ Thought" line never wrap', () => {
    expect(chats).toMatch(/\.cs-h>span:not\(\.cs-n\)\{[^}]*white-space:nowrap[^}]*flex:none/);
  });
  it('a changed file keeps its base name in sight: the folder gives way', () => {
    expect(files).toMatch(/\.fchanges \.fc-path\{[^}]*display:flex/);
    expect(files).toMatch(/\.fchanges \.fc-dir\{[^}]*text-overflow:ellipsis/);
  });
});

describe('the chat list header', () => {
  const chats = fs.readFileSync(path.join(__dirname, 'styles/chats.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('on a narrow list the search takes a row of its own', () => {
    expect(chats).toMatch(/\.ch-list\{container-type:inline-size\}/);
    expect(chats).toMatch(/@container \(max-width:300px\)\{[^@]*\.ch-q\{order:3;flex:1 1 100%\}/);
  });
});
