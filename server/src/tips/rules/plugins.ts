import { scaled, type TipContext, type TipHit } from '../context.js';
import { PLUGIN_MAP } from '../pluginMap.js';

const MARKET = 'claude-plugins-official';

/** plugin-match: official plugins that fit the work the user actually does. */
export function pluginRules(c: TipContext): TipHit[] {
  const tk = c.toolkit, h = c.history;
  if (!tk || !h) return [];
  const installed = new Set(tk.plugins.map(p => p.name.split('@')[0]!));
  const out: TipHit[] = [];
  let wantsCatalog = false;
  for (const m of PLUGIN_MAP) {
    if (installed.has(m.plugin)) continue;
    let n: number;
    if (m.signal === 'newUser') { if (c.sessionCount < 1 || c.sessionCount >= 10 || tk.plugins.length) continue; n = c.sessionCount; }
    else { n = h.work[m.signal]; if (n < scaled(m.min, 14, h.windowDays)) continue; }
    if (!c.catalog) { wantsCatalog = true; continue; }
    const cat = c.catalog.find(p => p.name === m.plugin);
    if (!cat) continue;
    out.push({ rule: 'plugin-match', subject: m.plugin, episode: '0', why: m.why(n) + (m.note ? `. ${m.note}` : ''),
      action: { kind: 'command', text: `/plugin install ${m.plugin}@${MARKET}` },
      plugin: { name: m.plugin, description: cat.description, ...(cat.category ? { category: cat.category } : {}) } });
  }
  if (wantsCatalog) out.push({ rule: 'plugin-match', subject: 'marketplace', episode: '0',
    action: { kind: 'command', text: 'claude plugin marketplace add anthropics/claude-plugins-official' },
    why: 'Plugins fit the work in your sessions, but the official marketplace is not on this computer yet. Add it once, then browse with /plugin' });
  return out;
}
