import { TIP_LEVEL_RANK, type HabitState, type LibraryReport, type Limits, type LiveSession, type Tip } from '@av/shared';
import type { Repo, TipRestRow, TipStateRow } from '../db/repo.js';
import type { ToolkitReport } from '../ingest/toolkit.js';
import { readPluginCatalog, type CatalogPlugin } from '../ingest/pluginCatalog.js';
import { bgJobsSince } from '../ingest/jobs.js';
import path from 'node:path';
import { LIBRARY, RULES } from './catalog.js';
import { habits, nextForYou, nextSignals, ownSkills } from './habits.js';
import { historyFacts, isOpen, type HistoryFacts, type TipContext, type TipHit } from './context.js';
import { liveRules } from './rules/live.js';
import { historyRules } from './rules/history.js';
import { toolkitRules } from './rules/toolkit.js';
import { claudeCodeRules } from './rules/claudeCode.js';
import { skillScore } from './skill.js';
import type { ClaudeCodeNews, SkillReport } from '@av/shared';
import { pluginRules } from './rules/plugins.js';

const MIN = 60_000, DAY = 86_400_000;
/** how often index.ts refreshes the DB aggregates (outside the snapshot path) */
export const TIPS_REFRESH_MS = 10 * MIN;
const ACTED_REST = 7 * DAY, ADOPTED_REST = 30 * DAY, SNOOZE = DAY;
const TOAST_GAP = 30 * MIN, TOASTS_PER_DAY = 3, NEW_PER_DAY = 5;
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const cheap = (m?: string) => !!m && /haiku|sonnet/i.test(m);

/** never suggested as an allow rule: shells, interpreters, runners, privilege, deletion, network, pushes, cd */
const RISKY = /^(bash|sh|zsh|fish|dash|ksh|python\d*(\.\d+)?|node|deno|bun|ruby|perl|php|npx|bunx|pnpx|env|eval|exec|xargs|source|\.|sudo|doas|su|rm|rmdir|dd|mkfs|chmod|chown|curl|wget|ssh|scp|nc|cd|kill|pkill)$/;
const CHAINED = /&&|\|\||[;|`]|\$\(/;

/** "npm test -- --run x" → "npm test"; a flag second word keeps one word ("ls -la" → "ls"); '' for a command never worth allowing */
export function commandPrefix(cmd: string): string {
  if (CHAINED.test(cmd)) return '';
  const w = cmd.trim().split(/\s+/).filter(Boolean);
  if (!w.length || RISKY.test(w[0]!) || (w[0] === 'git' && w[1] === 'push')) return '';
  return w.length > 1 && !w[1]!.startsWith('-') && /^[\w.:@/-]+$/.test(w[1]!) ? `${w[0]} ${w[1]}` : w[0]!;
}

/**
 * Turns the rules' hits into the tips the snapshot carries: the catalog's wording, the user's choices (dismiss,
 * snooze, acted / adopted rests, mutes) and the caps (toast spacing and count, new tips a day).
 */
export class TipEngine {
  private toolkit: () => ToolkitReport | null = () => null;
  private refreshToolkit: () => Promise<unknown> | void = () => {};
  private history: HistoryFacts | null = null;
  private catalog: CatalogPlugin[] | null = null;
  private slow: TipHit[] = [];
  private sessionCount = 0;
  private openIds: string[] = [];
  private asks = new Map<string, { prefix: string; ts: number }>();
  private seen = new Map<string, number>();
  private badged = new Set<string>();
  private badgedDay = { day: 0, n: 0 };
  private subjects = new Map<string, { rule: string; subject: string }>();
  /** key → when it last fired: keys quiet for a day are forgotten */
  private fired = new Map<string, number>();
  private live: string[] = [];
  private habitState: Record<string, HabitState> = {};
  private skill: SkillReport | undefined;
  private next: LibraryReport['next'] = [];

  constructor(private o: { repo: Repo; claudeDir: string }) {}

  private claudeCode: () => ClaudeCodeNews | null = () => null;
  /** what is new in Claude Code (the update checker's last answer) */
  setClaudeCode(get: () => ClaudeCodeNews | null): void { this.claudeCode = get; }

  setToolkit(get: () => ToolkitReport | null, refresh?: () => Promise<unknown> | void): void { this.toolkit = get; if (refresh) this.refreshToolkit = refresh; }

  /** DB aggregates, the plugin catalog and the toolkit-based hits: at most every 10 minutes */
  refreshHistory(now: number): void {
    const retention = this.o.repo.getSettings().retentionDays;
    try { this.history = historyFacts(this.o.repo, now, retention, this.openIds); } catch (e) { console.error('[tips]', e); this.history = null; }
    this.catalog = readPluginCatalog(this.o.claudeDir);
    this.sessionCount = Number((this.o.repo.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n) || 0;
    // the first scan may still run (at start-up): count again the moment it ends, not on the next 10-minute refresh
    const had = this.toolkit() !== null;
    const scan = this.refreshToolkit();
    if (!had && scan) scan.then(() => { if (this.toolkit()) this.refreshHistory(Date.now()); }, () => { /* the next refresh tries again */ });
    const c = this.ctx([], null, now);
    this.slow = [...toolkitRules(c), ...pluginRules(c), ...claudeCodeRules(c)];
    try {
      this.habitState = habits(this.o.repo, now, retention, c.toolkit, bgJobsSince(path.join(this.o.claudeDir, 'jobs'), now - retention * DAY));
      this.next = nextForYou(LIBRARY, this.habitState, nextSignals(this.o.repo, now, retention));
      // your level: today's sample (one a day, the latest wins) and the last 30 days
      const { doing, total, ...lvl } = skillScore(LIBRARY, this.habitState, this.next.map(n => n.id));
      const day = (t: number) => new Date(t).toISOString().slice(0, 10);
      if (total) this.o.repo.recordSkill(day(now), lvl.score, doing, total);
      this.skill = { ...lvl, history: this.o.repo.skillHistory(day(now - 29 * DAY)) };
    } catch (e) { console.error('[tips]', e); }
  }

  /** the Library with the user's habits and what is next for them (computed on the refresh timer, not per request) */
  library(): LibraryReport {
    const skills = ownSkills(this.toolkit());
    return { entries: LIBRARY, habits: this.habitState, next: this.next, ...(skills ? { skills } : {}), ...(this.skill ? { skill: this.skill } : {}) };
  }

  /** a permission prompt the hook saw (Bash only: the rule is per command prefix) */
  noteAsk(tool: string, target: string | null, ts: number): void {
    if (tool !== 'Bash' || !target) return;
    const prefix = commandPrefix(target);
    if (prefix) this.asks.set(`${ts}|${target}`, { prefix, ts });
  }

  private ctx(sessions: LiveSession[], limits: Limits | null, now: number): TipContext {
    const counts = new Map<string, number>();
    for (const [k, a] of this.asks) { if (now - a.ts > 7 * DAY) { this.asks.delete(k); continue; } counts.set(a.prefix, (counts.get(a.prefix) ?? 0) + 1); }
    return { now, sessions, limits, toolkit: this.toolkit(), history: this.history, catalog: this.catalog, asks: counts, sessionCount: this.sessionCount, claudeCode: this.claudeCode() };
  }

  evaluate(sessions: LiveSession[], limits: Limits | null, now: number): Tip[] {
    const settings = this.o.repo.getSettings();
    if (settings.tips === 'off') return [];
    this.openIds = sessions.filter(isOpen).map(s => s.id);
    const c = this.ctx(sessions, limits, now);
    let restRows = this.o.repo.tipRests();
    if (this.adopt(c, restRows)) restRows = this.o.repo.tipRests();
    const hits = [...liveRules(c), ...historyRules(c), ...this.slow];
    const states = this.o.repo.tipStates();
    const rests = new Map(restRows.map(r => [`${r.rule}|${r.subject}`, r]));
    const byId = new Map(sessions.map(s => [s.id, s]));
    const tips: Tip[] = [];
    for (const h of hits) {
      const copy = RULES[h.rule];
      if (!copy) continue;
      if (h.sessionId) { const s = byId.get(h.sessionId); if (!s || !isOpen(s) || s.status === 'waiting') continue; }
      const urgent = !!h.urgent || copy.level === 'urgent';
      if (rests.get(`${h.rule}|*`)?.reason === 'muted') continue;
      const rest = rests.get(`${h.rule}|${h.subject}`) ?? rests.get(`${h.rule}|*`);
      if (rest && !urgent && (rest.until === null || rest.until > now)) continue;
      const key = `${h.rule}:${h.subject}:${h.episode}`;
      const st = states.get(key);
      if (st?.state === 'dismissed') continue;
      if (st?.state === 'snoozed' && (st.until ?? 0) > now) continue;
      if (!this.seen.has(key)) this.firstSeen(key, urgent, now);
      this.subjects.set(key, { rule: h.rule, subject: h.subject });
      const first = this.seen.get(key)!;
      tips.push({ key, rule: h.rule, level: urgent ? 'urgent' : copy.level, topic: copy.topic, subject: h.subject,
        ...(h.sessionId ? { sessionId: h.sessionId } : {}), title: copy.title, why: h.why, action: h.action ?? copy.action, docUrl: copy.docUrl,
        firedAt: first, ...(now - first < DAY && (urgent || this.badged.has(key)) ? { isNew: true } : {}), ...(h.plugin ? { plugin: h.plugin } : {}), ...(copy.learn ? { learn: copy.learn } : {}) });
    }
    tips.sort((a, b) => TIP_LEVEL_RANK[b.level] - TIP_LEVEL_RANK[a.level] || b.firedAt - a.firedAt || a.key.localeCompare(b.key));
    this.live = tips.map(t => t.key);
    for (const k of this.live) this.fired.set(k, now);
    for (const [k, t] of this.fired) if (now - t > DAY) { this.fired.delete(k); this.seen.delete(k); this.subjects.delete(k); this.badged.delete(k); }
    if (settings.tips === 'on') this.markPopup(tips, states, limits, now);
    return tips;
  }

  private firstSeen(key: string, urgent: boolean, now: number): void {
    this.seen.set(key, now);
    if (urgent) return;
    const day = startOfDay(now);
    if (this.badgedDay.day !== day) this.badgedDay = { day, n: 0 };
    if (this.badgedDay.n < NEW_PER_DAY) { this.badgedDay.n++; this.badged.add(key); }
  }

  /** one urgent tip may pop up: never shown before, 30 min after the last toast (or limit warning), at most 3 a day */
  private markPopup(tips: Tip[], states: Map<string, TipStateRow>, limits: Limits | null, now: number): void {
    const shown = [...states.values()].map(s => s.shownAt).filter((t): t is number => t !== null);
    for (const w of limits?.warnings ?? []) if (w.shownAt) shown.push(w.shownAt);
    if (shown.some(t => now - t < TOAST_GAP)) return;
    if (shown.filter(t => t >= startOfDay(now)).length >= TOASTS_PER_DAY) return;
    const t = tips.find(x => x.level === 'urgent' && !states.get(x.key)?.shownAt);
    if (t) t.popup = true;
  }

  /** habits that stuck: the rule rests 30 days for that subject, and the Tips screen notes it once */
  /** true when it rested something (the caller re-reads the rests) */
  private adopt(c: TipContext, rows: TipRestRow[]): boolean {
    let wrote = false;
    const seenSubject = (rule: string, subject: string) => [...this.subjects.values()].some(x => x.rule === rule && x.subject === subject);
    const rested = new Set(rows.map(r => `${r.rule}|${r.subject}`));
    const rest = (rule: string, subject: string) => { if (!rested.has(`${rule}|${subject}`)) { this.o.repo.setTipRest(rule, subject, c.now + ADOPTED_REST, 'adopted'); rested.add(`${rule}|${subject}`); wrote = true; } };
    for (const s of c.sessions) {
      if (s.compaction?.trigger === 'manual' && seenSubject('ctx-high', s.id)) rest('ctx-high', s.id);
      const first = Math.min(...[...this.seen].filter(([k]) => k.startsWith(`agents-cheap-search:${s.id}:`)).map(([, t]) => t));
      if (Number.isFinite(first) && s.agents.some(a => /explore|search/i.test(a.type) && cheap(a.model) && a.startedAt > first)) rest('agents-cheap-search', s.id);
    }
    for (const p of c.toolkit?.plugins ?? []) { const name = p.name.split('@')[0]!; if (seenSubject('plugin-match', name)) rest('plugin-match', name); }
    return wrote;
  }

  /** the pop-up goes to the first tab that claims it: true once per key, false for every later tab */
  claim(key: string, now: number): boolean {
    if (this.o.repo.tipStates().get(key)?.shownAt) return false;
    this.act(key, 'shown', now);
    return true;
  }

  act(key: string, action: 'dismiss' | 'snooze' | 'acted' | 'shown', now: number): void {
    const known = this.subjects.get(key);
    const rule = known?.rule ?? key.split(':')[0]!;
    // rule:subject:episode — a subject may hold ':' (an MCP server, a plugin), an episode does not
    const subject = known?.subject ?? (key.split(':').length >= 3 ? key.slice(rule.length + 1, key.lastIndexOf(':')) : '*');
    if (action === 'shown') return this.o.repo.setTipState(key, rule, 'shown', now);
    if (action === 'dismiss') return this.o.repo.setTipState(key, rule, 'dismissed', now);
    if (action === 'snooze') return this.o.repo.setTipState(key, rule, 'snoozed', now, now + SNOOZE);
    this.o.repo.setTipState(key, rule, 'acted', now);
    this.o.repo.setTipRest(rule, subject, now + ACTED_REST, 'acted');
  }

  /** keys of the tips the last evaluation returned (the retention prune keeps their rows) */
  liveKeys(): string[] { return [...this.live]; }
  /** keys held in memory (first seen, subject): bounded by what fired in the last day */
  trackedKeys(): number { return this.seen.size; }

  mute(rule: string): void { this.o.repo.setTipRest(rule, '*', null, 'muted'); }
  unmute(rule: string): void { this.o.repo.clearTipRest(rule, '*'); }
  muted(): string[] { return this.o.repo.tipRests().filter(r => r.reason === 'muted').map(r => r.rule); }
  /** habits picked up in the last 30 days */
  picked(now: number): { rule: string; subject: string; at: number }[] {
    return this.o.repo.tipRests().filter(r => r.reason === 'adopted' && r.until !== null && r.until > now).map(r => ({ rule: r.rule, subject: r.subject, at: r.until! - ADOPTED_REST }));
  }
}
