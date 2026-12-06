# Smart tips — PR 1 (core) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A server-side tip engine that turns the user's own Claude Code data into a few well-timed, verified tips, shown on cards, in the panel, on a Tips screen, in Extensions and (rarely) as a toast, each with Copy / Ask Claude.

**Architecture:** Pure rule functions (`server/src/tips/rules/*.ts`) over a `TipContext` (live sessions, limits, toolkit scan, DB aggregates, local plugin catalog). `TipEngine` applies user state (`tip_state`, `tip_rest`) and caps, and returns `Tip[]` that `LiveState.snapshot` adds as `tips`. The web reads `snapshot.tips`; actions POST to `/api/tips/*`.

**Tech Stack:** Fastify 5, node:sqlite, React 19, vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-smart-tips-design.md` (sections up to "Decisions after the builder check"; PR 1 scope is decision 6).

## Global Constraints

- No outbound requests. `docUrl` is only an `<a target="_blank" rel="noopener noreferrer">` the user clicks.
- Never suggest `bypassPermissions`, `--dangerously-skip-permissions` or `dontAsk`. Permission rules use the space form `Bash(<prefix> *)`.
- No $ in tip text. Tips speak of models, tokens and limit %, so `costVisible` needs no check.
- The plugin catalog read takes only `name`, `description`, `category`, `author`.
- User text in a tip is redacted DB text, ≤ 200 chars. It is never written to `tip_state` / `tip_rest`.
- No tip on a card whose status is `waiting` (Approval needed / Needs you), and none on ended sessions.
- Caps: 1 tip per card (highest level), toast ≥ 30 min apart and ≤ 3 per day, ≤ 5 new non-urgent tips per day.
- Rests: acted = 7 days, adopted = 30 days, snooze = 24 h, per `(rule, subject)`. Urgent ignores rests and the daily cap, but not dismiss, mute or the 30-minute spacing.
- English UI copy: imperative titles, no exclamation marks.
- Migration v5 is appended at the end of `MIGRATIONS`.
- TDD; both suites and both `tsc` pass before each commit; Conventional Commits.

## Review Focus

1. **Empty data.** No toolkit scan yet, no limits file, no plugin catalog, a fresh DB. The engine returns `[]` and the screens show their empty states. Pinned in Task 5 (`engine with empty context`) and Task 9 (Tips empty state).
2. **The same tip in two tabs.** The toast pops in only one tab: the server marks it `shown` and the next snapshot carries `popup: false`. Pinned in Task 5 (`popup only until shown`).
3. **A session that ends while its tip shows.** The card line goes, and the tip leaves "For you now" on the next snapshot. Pinned in Task 5 (`ended sessions drop tips`).
4. **Retention of 1 day.** History rules scale their windows and thresholds and do not crash on empty queries. Pinned in Task 4 (`scaled window`).
5. **Ask Claude on a session that cannot chat** (closed and not resumable, or the bridge is down). The button falls back to Copy with a reason in its tooltip, and nothing is sent. Pinned in Task 8.

---

### Task 1: Shared types and settings

**Files:**
- Create: `shared/src/tips.ts`
- Modify: `shared/src/index.ts` (export), `shared/src/types.ts` (`LiveSnapshot.tips?: Tip[]`, `Settings.tips: 'on' | 'quiet' | 'off'`), `server/src/db/repo.ts` (`DEFAULT_SETTINGS.tips = 'on'`), the `validSettings` in `server/src/api/http.ts`
- Test: `server/test/settings*.test.ts` (existing pattern)

**Interfaces — Produces:**
```ts
export type TipLevel = 'urgent' | 'tip' | 'idea';
export type TipTopic = 'context' | 'models' | 'agents' | 'skills' | 'workflow' | 'permissions' | 'plugins';
export interface TipAction { kind: 'prompt' | 'command' | 'open'; text: string; route?: string }
export interface Tip { key: string; rule: string; level: TipLevel; topic: TipTopic; sessionId?: string; subject: string;
  title: string; why: string; action: TipAction; docUrl: string; firedAt: number; popup?: boolean; isNew?: boolean;
  /** Extensions "Recommended for your work" card */ plugin?: { name: string; description: string; category?: string } }
export interface LibraryEntry { id: string; topic: TipTopic; title: string; body: string; action?: TipAction; docUrl: string; verified: string }
export const TIP_LEVEL_RANK: Record<TipLevel, number> = { idea: 0, tip: 1, urgent: 2 };
```

- [ ] Test: `PUT /api/settings {tips:'quiet'}` is stored; `{tips:'loud'}` is rejected with 400; the default is `'on'`.
- [ ] Run it, and expect it to fail. Implement. Run `npm -w shared run build`, then both `tsc`, and expect them to pass.
- [ ] Commit: `feat: tip types and the tips setting`

### Task 2: Migration v5 and the repo tip state

**Files:** Modify `server/src/db/db.ts` (migration `{version:5,name:'tips'}`), `server/src/db/repo.ts`. Test: `server/test/db.migrations.test.ts`, `server/test/repo.tips.test.ts`.

**Interfaces — Produces (Repo methods):**
```ts
tipStates(): Map<string, { rule: string; state: 'dismissed' | 'snoozed' | 'acted' | 'shown'; until: number | null; firstAt: number; shownAt: number | null; actedAt: number | null }>;
setTipState(key: string, rule: string, state: 'dismissed' | 'snoozed' | 'acted' | 'shown', now: number, until?: number | null): void; // upsert; 'shown' only sets shown_at
tipRests(): { rule: string; subject: string; until: number | null; reason: 'acted' | 'adopted' | 'muted' }[];
setTipRest(rule: string, subject: string, until: number | null, reason: 'acted' | 'adopted' | 'muted'): void;
clearTipRest(rule: string, subject: string): void;
pruneTipState(now: number): void; // drops rows older than 90 days whose until is not in the future
```
Tables exactly as the spec. `purgeBefore` does not touch them; `purgeExpired` calls `pruneTipState`.

- [ ] Tests:
  - a v4 DB upgrades to v5, and both tables exist;
  - set → read round-trip;
  - mute (`until null`) survives `pruneTipState`;
  - a 100-day-old dismissed row is pruned;
  - `purgeBefore` leaves tip rows alone.
- [ ] Fail → implement → pass → commit `feat: store tip choices (schema v5)`

### Task 3: Local plugin catalog and the bundled catalog

**Files:**
- Create: `server/src/ingest/pluginCatalog.ts`, `server/src/tips/catalog.ts`, `server/src/tips/pluginMap.ts`
- Test: `server/test/pluginCatalog.test.ts`, `server/test/tips.catalog.test.ts`

**Interfaces — Produces:**
```ts
// pluginCatalog.ts — reads <claudeDir>/plugins/marketplaces/claude-plugins-official/.claude-plugin/marketplace.json; cached by mtime
export interface CatalogPlugin { name: string; description: string; category?: string; author?: string }
export function readPluginCatalog(claudeDir: string): CatalogPlugin[] | null; // null = file missing or unreadable
// catalog.ts
export interface RuleCopy { rule: string; level: TipLevel; topic: TipTopic; title: string; action: TipAction; docUrl: string; verified: string }
export const RULES: Record<string, RuleCopy>;   // the 16 PR-1 rules of the spec table
export const LIBRARY: LibraryEntry[];            // the spec's library-only entries + one entry per rule
// pluginMap.ts
export interface PluginSignal { plugin: string; signal: 'commits' | 'prs' | 'ts' | 'py' | 'go' | 'rs' | 'frontend' | 'browserTests' | 'securityPaths' | 'featureSessions' | 'newUser'; min: number; why: (n: number) => string; note?: string }
export const PLUGIN_MAP: PluginSignal[];
```
Use the commands and URLs exactly as verified in the spec (for example `/compact keep the plan, decisions and open TODOs`, `/model opusplan`, `/permissions`, `Bash(<prefix> *)`, `/plugin install <name>@claude-plugins-official`).

- [ ] Tests:
  - `readPluginCatalog` on a fixture keeps only the 4 fields (an extra `source` / `homepage` is absent from the result); a missing file → `null`; bad JSON → `null`;
  - every `RULES` and `LIBRARY` entry has an `https://code.claude.com/docs/` or `https://platform.claude.com/docs/` `docUrl` and a `verified` date;
  - no entry's text matches `/bypassPermissions|dangerously-skip|dontAsk|:\*\)/`;
  - every `PLUGIN_MAP` plugin is a name in the spec map.
- [ ] Fail → implement → pass → commit `feat: verified tip catalog and the local plugin catalog`

### Task 4: Rules

**Files:** Create `server/src/tips/context.ts`, `server/src/tips/rules/live.ts`, `server/src/tips/rules/history.ts`, `server/src/tips/rules/toolkit.ts`, `server/src/tips/rules/plugins.ts`. Tests: one `server/test/tips.rules.*.test.ts` per file.

**Interfaces — Produces:**
```ts
export interface TipHit { rule: string; subject: string; sessionId?: string; episode: string; why: string; action?: TipAction; urgent?: boolean; plugin?: Tip['plugin'] }
export interface HistoryFacts { /** filled by Repo queries every ≤10 min */
  compactions: Map<string, number>;                       // sessionId → auto compactions (events kind 'compact', trigger auto)
  searchBursts: Map<string, number>;                      // sessionId → max Read/Grep/Glob calls by main in one prompt, when no sub-agents
  friction: Map<string, { interrupts: number; denied: number; edits: number }>;
  toolErrors: Map<string, { tool: string; n: number }>;   // worst tool per session
  opusShare7d: number; shortSessions7d: number;
  work: Record<PluginSignal['signal'], number>;           // counts over min(14d, retention)
  windowDays: number;                                     // the window actually available
}
export interface TipContext { now: number; sessions: LiveSession[]; limits: Limits | null; toolkit: ToolkitReport | null; history: HistoryFacts | null;
  catalog: CatalogPlugin[] | null; asks: Map<string, number> /* Bash prefix → asks in 7d */; sessionCount: number }
export function liveRules(c: TipContext): TipHit[];    // ctx-high, agents-cheap-search, model-limit-pressure
export function historyRules(c: TipContext): TipHit[]; // ctx-churn, agents-parallel, plan-mode, tool-errors, model-mix, allow-rule
export function toolkitRules(c: TipContext): TipHit[]; // ctx-mcp-weight, mcp-failing, hook-failing, skills-none, skills-unused, skill-adopt
export function pluginRules(c: TipContext): TipHit[];  // plugin-match (installed / missing from catalog → none)
export function historyFacts(repo: Repo, now: number, retentionDays: number): HistoryFacts; // in context.ts
```
Thresholds come from the spec table. The window is `min(window, retention)`, and the threshold is `max(2, ceil(t × window / full))`.

The episode makes a fresh key:
- `ctx-high`: `<compactions>`;
- daily rules: the local day;
- `allow-rule`: the prefix.

`ctx-high` is urgent when `contextLeftPct ≤ 10` and the main agent is not running (the turn just finished).

- [ ] Tests (one per rule, named after it), each with a firing case and a quiet case. Also:
  - `ctx-high` is not reported for a `waiting` session or an ended one;
  - `agents-cheap-search` fires for 3 Explore agents on `claude-opus-*` and not for Explore on Haiku;
  - `allow-rule` action text is `Bash(npm test *)` for the prefix `npm test`;
  - `plugin-match` does not fire for an installed plugin, or for one missing from the catalog;
  - `scaled window`: with retention 1, a 7-day rule needs `max(2, ceil(t/7))`;
  - `historyFacts` on an empty DB returns zeros.
- [ ] Fail → implement → pass → commit `feat: tip rules`

### Task 5: Engine and snapshot

**Files:**
- Create: `server/src/tips/engine.ts`
- Modify: `server/src/live/liveState.ts` (an optional `tipsFor?: (sessions, limits, now) => Tip[]`, used in `snapshot()`); `server/src/index.ts` (build the engine, refresh the history every 10 min, feed asks from `hookFiles.poll()` and the toolkit from the warmed `swrCache`)
- Test: `server/test/tips.engine.test.ts`

**Interfaces — Produces:**
```ts
export class TipEngine {
  constructor(o: { repo: Repo; claudeDir: string; toolkit: () => ToolkitReport | null; settings: () => Settings });
  refreshHistory(now: number): void;               // historyFacts + catalog re-read
  noteAsk(tool: string, target: string | null, now: number): void; // Bash prefix = first 2 words of target
  evaluate(sessions: LiveSession[], limits: Limits | null, now: number): Tip[];
  act(key: string, action: 'dismiss' | 'snooze' | 'acted' | 'shown', now: number): boolean;
  mute(rule: string): void; unmute(rule: string): void;
}
```
`evaluate` does the following:
- runs all rule groups and maps hits through `RULES` into `Tip`, with `key = rule:subject:episode`;
- drops tips that are dismissed, snoozed (`until > now`), resting for `(rule, subject)` or `(rule, '*')` (urgent tips skip the acted/adopted rests), muted, or on waiting / ended sessions;
- `isNew` = first seen in the last 24 h and within the day's first 5;
- `popup` = urgent, `settings.tips === 'on'`, not shown, last toast ≥ 30 min ago, < 3 today;
- `settings.tips === 'off'` → `[]`;
- sorts urgent first, then newest.

`act('acted')` also writes a rest `(rule, subject, now + 7d, 'acted')`.

**Adopted:** when a rule's `adopted(ctx)` holds, rest it 30 days for that subject. In PR 1 this applies to:
- `ctx-high`: a manual compaction in that session;
- `plugin-match`: the plugin is now installed;
- `agents-cheap-search`: the session's Explore agents now run on Haiku or Sonnet.

- [ ] Tests:
  - `engine with empty context` → `[]`;
  - dismissed key gone;
  - snooze returns after 24 h;
  - mute hides all keys of a rule, unmute restores;
  - acted rests that subject only;
  - urgent ignores acted rest but not dismiss;
  - `popup only until shown`;
  - toast spacing 30 min and 3/day;
  - `off` → `[]` and `quiet` → no popup;
  - `ended sessions drop tips`;
  - snapshot includes `tips` when `tipsFor` is set.
- [ ] Fail → implement → pass → commit `feat: tip engine in the live snapshot`

### Task 6: API

**Files:** Create `server/src/api/tips.ts` (registered from `http.ts`). Test: `server/test/api.tips.test.ts`.

**Produces:**
- `GET /api/tips/library` → `{ entries: LibraryEntry[] }`
- `POST /api/tips/:key/:action` with `action ∈ dismiss|snooze|acted|shown` → `{ ok: true }` and `onChange()`; any other action → 400
- `POST /api/tips/rules/:rule/:op` with `op ∈ mute|unmute` (unknown rule → 404)
- `GET /api/tips/muted` → `{ rules: { rule: string; title: string }[] }`

- [ ] Tests:
  - every route works with an empty body (the Fastify empty-JSON gotcha);
  - the Host guard still applies (a foreign `Host` gets 403);
  - an unknown action gets 400.
- [ ] Fail → implement → pass → commit `feat: tips API`

### Task 7: Web data and the card line

**Files:**
- Create: `web/src/tips.ts`, `web/src/components/TipLine.tsx`
- Modify: `web/src/api.ts`, `web/src/views/GraphView.tsx` (under the `.rnow` row), `web/src/styles.css`
- Test: `web/src/tips.test.ts`, `web/src/views/GraphView.tips.test.tsx`

**Produces:** `cardTip(tips: Tip[] | undefined, sessionId: string): Tip | null` (only `tip`/`urgent` levels; the highest level, then the newest); `api.tipAct(key, action)`, `api.tipMute(rule)`, `api.tipLibrary()`, `api.tipsMuted()`.

The card line is `<button class="tipline">`: `💡` (aria-hidden) and the title. Its tooltip is `why`. A click opens the side panel on Details with the tip block focused. Styling:
- `--dim` for the mark, `--brand-ink` for the title;
- one line, ellipsis;
- hidden on collapsed cards.

- [ ] Tests:
  - `cardTip` picks the urgent tip over an older one;
  - ideas never appear on cards;
  - the GraphView card renders `.tipline` with the title and the `why` title-attribute;
  - no `.tipline` when the session is `waiting`.
- [ ] Fail → implement → pass → commit `feat: tip line on session cards`

### Task 8: Tip block, Ask Claude and the toast

**Files:**
- Create: `web/src/components/TipCard.tsx` (shared by the panel, the Tips screen and the toast), `web/src/components/TipToast.tsx`, `web/src/components/SessionPicker.tsx`
- Modify: `web/src/components/AgentDrawer.tsx` (Details tab, block at the top; accepts `chatDraft?: string` and opens Chat with it), `web/src/components/ChatBox.tsx` (an `initialText?: string` prop that wins over `suggestedReply`), `web/src/App.tsx` (a `askClaude(sessionId, text)` state that opens the panel on Chat with the draft; toast host; a desktop notification when hidden, tag `av-tip-<key>`)
- Test: `TipCard.test.tsx`, `TipToast.test.tsx`, `AgentDrawer.tips.test.tsx`, `ChatBox.test.tsx` (an added case)

**Produces:** `<TipCard tip onAct onMute onAsk compact? />`.

- The actions are Copy (prompt or command) and, for `kind:'prompt'`, **Ask Claude**. The links are Docs · Not now · Got it, plus a `⋯` menu with "Don't show tips like this".
- **Ask Claude** on a session tip calls `onAsk(tip.sessionId, tip.action.text)`. On an account tip it opens `SessionPicker` (open sessions first, newest first, folder shown), then calls `onAsk`.
- The chat opens with the text in the box, **not sent**. Sending it calls `api.tipAct(key, 'acted')`.
- When chat is unavailable (`canChat(session)` false, or the bridge is down per `/api/health`), Ask Claude is disabled with a tooltip giving the reason.
- The toast:
  - shows the newest `popup` tip and POSTs `shown`;
  - Esc closes it (through `useEscape`); it has `role="status"` and `aria-live="polite"`;
  - uses the `m-pop` entrance;
  - is not shown while an `aria-modal` dialog is open.

- [ ] Tests:
  - Copy writes `action.text`;
  - Ask Claude fills the ChatBox textarea with the text and sends nothing (no fetch to `/api/chat`);
  - an account tip opens the picker;
  - a disabled Ask Claude has a reason tooltip;
  - Got it → `tipAct(key,'dismiss')`;
  - the toast posts `shown` once and closes on Esc.
- [ ] Fail → implement → pass → commit `feat: tip block, Ask Claude and the urgent toast`

### Task 9: Tips screen, Extensions block, Settings

**Files:**
- Create: `web/src/screens/Tips.tsx`, `web/src/styles/tips.css`
- Modify:
  - `Header.tsx`: `Tab` adds `'tips'`; `TABS` gets `['tips','Tips','tips']` after Scheduled tasks; badge = count of `isNew`;
  - `route.ts`: `#/tips`;
  - the number-key handler and `ShortcutHelp`: keys 1–7;
  - `Views.tsx`;
  - `icons.tsx` (a bulb icon);
  - `screens/Toolkit.tsx`: "Recommended for your work" = `plugin`-carrying tips, max 3, above the stats, plus "Getting more from what you have" = `skills-unused` / `skill-adopt` tips;
  - `screens/Settings.tsx`: a Tips section with the radio on / no pop-ups / off and the muted-rules list with Unmute;
  - `CommandPalette`: the "Tips" tab entry.
- Test: `Tips.test.tsx`, `Toolkit.test.tsx` (added cases), `Settings.test.tsx` (added case), `Header.test.tsx` (tab + badge)

**Tips screen:**
- **For you now:** groups by session (session name as a link that opens it) and an "Across your sessions" group; `TipCard` each; urgent first.
- **Library:**
  - topic chips;
  - a search input, which filters by title or body;
  - each entry shows its body, its action with Copy (and Ask Claude for prompts) and its Docs link.
- **Empty state:** the spec's sentence, verbatim.

- [ ] Tests:
  - the empty state text;
  - grouping by session;
  - the Library search narrows the entries;
  - the topic chip filters;
  - Extensions shows at most 3 recommended cards with an install command;
  - the Settings radio PUTs `tips`, and Unmute calls the API;
  - `#/tips` routes, and key `7` opens Tips.
- [ ] Fail → implement → pass → commit `feat: Tips screen, recommendations in Extensions, Tips settings`

### Task 10: Demo data, browser QA, local preview

**Files:** Modify `scripts/demo/make-demo.mjs`:
- a session at 12% context left, finished turn;
- 3 Explore sub-agents on Opus;
- 60+ `.tsx` edits, with no `typescript-lsp` installed;
- a demo `plugins/marketplaces/claude-plugins-official/.claude-plugin/marketplace.json` with the map's plugins and made-up others;
- a failing MCP.

- [ ] Run both suites and both `tsc`, and expect them to pass.
- [ ] Build the web, start the preview on :7432 against the demo home. In Chrome, check:
  - the card line;
  - the panel block;
  - Ask Claude prefill (with the bridge off, the reason tooltip);
  - the Tips screen and the Library search;
  - the Extensions block;
  - the toast once across two tabs;
  - Settings off / quiet;
  - light and dim AA contrast, 416 px width, keyboard and Esc.
- [ ] Commit `chore(demo): tips in the demo home`, push the branch, open the PR. **Show the user locally before merging** (the preview URL and what to look at).
