import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPluginCatalog } from '../src/ingest/pluginCatalog.js';
import { RULES, LIBRARY } from '../src/tips/catalog.js';
import { PLUGIN_MAP } from '../src/tips/pluginMap.js';

const FIX = fileURLToPath(new URL('./fixtures/plugcat', import.meta.url));
const PR1_RULES = ['cc-update', 'ctx-high', 'ctx-churn', 'ctx-mcp-weight', 'agents-cheap-search', 'agents-parallel', 'model-limit-pressure', 'model-mix', 'plan-mode', 'tool-errors', 'allow-rule', 'mcp-failing', 'hook-failing', 'skills-none', 'skills-unused', 'skill-adopt', 'plugin-match'];
const SPEC_PLUGINS = ['commit-commands', 'code-review', 'pr-review-toolkit', 'typescript-lsp', 'pyright-lsp', 'gopls-lsp', 'rust-analyzer-lsp', 'frontend-design', 'playwright', 'security-guidance', 'feature-dev', 'skill-creator', 'claude-md-management', 'hookify', 'claude-code-setup'];
const DOCS = /^https:\/\/(code|platform)\.claude\.com\/docs\//;
const FORBIDDEN = /bypassPermissions|dangerously-skip|dontAsk|:\*\)/;

describe('readPluginCatalog (the local copy of the official marketplace)', () => {
  it('keeps only name, description, category and author (as a name)', () => {
    const c = readPluginCatalog(FIX)!;
    expect(c).toEqual([
      { name: 'typescript-lsp', description: 'TypeScript/JavaScript language server for enhanced code intelligence', category: 'development', author: 'Anthropic' },
      { name: 'commit-commands', description: 'Commands for git commit workflows including commit, push, and PR creation', category: 'productivity', author: 'Anthropic' },
    ]);
    expect(JSON.stringify(c)).not.toMatch(/source|homepage|email|example\.com/);
  });
  it('a missing file or bad JSON reads as null', () => {
    expect(readPluginCatalog('/nowhere')).toBeNull();
    const d = mkdtempSync(join(tmpdir(), 'plugcat-'));
    const dir = join(d, 'plugins/marketplaces/claude-plugins-official/.claude-plugin');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'marketplace.json'), '{not json');
    expect(readPluginCatalog(d)).toBeNull();
  });
});

describe('the bundled tip catalog', () => {
  it('has every PR-1 rule', () => {
    expect(Object.keys(RULES).sort()).toEqual([...PR1_RULES].sort());
    for (const [id, r] of Object.entries(RULES)) expect(r.rule).toBe(id);
  });
  it('every rule and library entry links an official docs page and has a verified date', () => {
    for (const r of Object.values(RULES)) { expect(r.docUrl).toMatch(DOCS); expect(r.verified).toMatch(/^\d{4}-\d{2}-\d{2}$/); }
    expect(LIBRARY.length).toBeGreaterThanOrEqual(12);
    for (const e of LIBRARY) { expect(e.docUrl).toMatch(DOCS); expect(e.verified).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(e.body.length).toBeGreaterThan(20); }
    expect(new Set(LIBRARY.map(e => e.id)).size).toBe(LIBRARY.length);
  });
  it('never suggests bypassing permissions or the old rule syntax', () => {
    expect(JSON.stringify(RULES)).not.toMatch(FORBIDDEN);
    expect(JSON.stringify(LIBRARY)).not.toMatch(FORBIDDEN);
  });
  it('titles are imperative and calm (no exclamation marks, no $)', () => {
    for (const r of Object.values(RULES)) { expect(r.title).not.toMatch(/[!$]/); expect(r.title.length).toBeLessThanOrEqual(48); }
  });
});

describe('the plugin map', () => {
  it('lists only plugins named in the spec', () => {
    expect(PLUGIN_MAP.length).toBeGreaterThan(0);
    for (const p of PLUGIN_MAP) expect(SPEC_PLUGINS).toContain(p.plugin);
  });
  it('each entry has a threshold and a why built from the count', () => {
    for (const p of PLUGIN_MAP) { expect(p.min).toBeGreaterThan(0); expect(p.why(123)).toContain('123'); }
  });
});
