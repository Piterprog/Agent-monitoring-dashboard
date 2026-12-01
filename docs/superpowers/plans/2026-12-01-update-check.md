# Installed Version and Opt-in Update Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the installed version in Settings → About and, only when the user opts in, check GitHub daily for a newer release and offer it through a header button and a release-notes dialog with a copyable update command.

**Architecture:** The server reads its version from the root `package.json`, and an `updateCheck` module fetches `releases/latest` from GitHub when the `checkUpdates` setting is on. The result is served at `GET /api/update`. The web polls that endpoint (`useUpdate` hook), which drives the header button, the dialog and the About section.

**Tech Stack:** Fastify 5 + node:sqlite (server), React 19 + Vite 8 (web), vitest 5, shared types in `shared/src/types.ts`.

**Spec:** `docs/superpowers/specs/2026-12-01-update-check-design.md`

## Global Constraints

- The check is OFF by default (`checkUpdates: false` in `DEFAULT_SETTINGS`). No request leaves the machine while it is off.
- One GET to `https://api.github.com/repos/Piterprog/Agent-monitoring-dashboard/releases/latest`, `User-Agent: agent-monitor`, `Accept: application/vnd.github+json`, 10 s timeout, no other headers and no user or session data. It runs at start-up when the setting is on, every 24 h, when the user turns the setting on, and on "Check now".
- Release notes are capped at 8000 chars. A version string must match `^v?\d+\.\d+\.\d+$` or it is ignored.
- Update command: `cd '<AV_HOST_REPO>' && git pull && sh start.sh`, with the path quoted the same way `installCmd` quotes it. Without `AV_HOST_REPO`: `git pull && sh start.sh`.
- UI copy is English. After `shared/src/types.ts` changes, run `npm -w shared run build`.

## Review Focus

- The GitHub API is down, rate-limited (403/429) or offline → no button, About shows "Last check failed", and nothing throws.
- An installed version newer than GitHub's latest (a dev build) → no button.
- A pre-release or odd tag (`v0.2.0-rc.1`, `latest`) → ignored, no button.
- The user turns the check off after an update was found → the button disappears and no more requests are made.
- "Later" for 0.2.0, and then 0.2.1 is released → the button comes back.

---

### Task 1: Server — version, semver compare, checker, routes

**Files:**
- Create: `server/src/update/updateCheck.ts`
- Modify: `shared/src/types.ts` (`Settings.checkUpdates`, `UpdateStatus`), `server/src/db/repo.ts` (default), `server/src/api/http.ts` (validate the setting, `version` in `/api/health`, routes), `server/src/index.ts` (start the timer)
- Test: `server/test/updateCheck.test.ts`

**Interfaces:**
- Produces (shared): `interface UpdateStatus { installed: string; enabled: boolean; checkedAt: number | null; error: string | null; latest: { version: string; notes: string; url: string; publishedAt: string } | null; available: boolean; command: string }`
- Produces (server): `appVersion(): string`; `newerThan(a: string, b: string): boolean` (strict semver x.y.z, optional leading `v`, false for anything else); `createUpdateChecker(o: { fetch: typeof fetch; now: () => number; installed: string; command: string; enabled: () => boolean }): { status(): UpdateStatus; check(): Promise<UpdateStatus>; start(): void; stop(): void }`
- Routes: `GET /api/update` → `UpdateStatus`; `POST /api/update/check` → runs `check()` if enabled, returns `UpdateStatus` (409 `{error:'update check is off'}` when disabled).

- [ ] **Step 1: Write the failing tests** in `server/test/updateCheck.test.ts`:
  - `newerThan('0.2.0','0.1.2')` true; `newerThan('v0.1.10','0.1.9')` true; `newerThan('0.1.2','0.1.2')` false; `newerThan('0.1.1','0.1.2')` false; `newerThan('0.2.0-rc.1','0.1.2')` false; `newerThan('latest','0.1.2')` false.
  - With `enabled: () => false`: `check()` never calls the stub `fetch`, and `status().enabled === false && status().latest === null`.
  - Enabled, stub returns `{ tag_name:'v0.2.0', body:'## Added\n* x', html_url:'https://github.com/…/v0.2.0', published_at:'2026-12-02T10:00:00Z' }` → `available: true`, `latest.version === '0.2.0'`, `checkedAt === now()`; the stub was called once with the exact URL and the headers `User-Agent: agent-monitor`, `Accept: application/vnd.github+json` and nothing else.
  - Stub with a 403 response → `available: false`, `error` matches `/403/`, `latest` keeps the previous value; a rejecting stub (offline) → `error` set, no throw.
  - A body longer than 8000 chars is cut to 8000; `tag_name: 'v0.2.0-rc.1'` → `latest: null`, `available: false`.
  - Installed `0.3.0`, latest `0.2.0` → `available: false`.
  - `appVersion()` equals the root `package.json` version; with `process.env.AV_VERSION_OVERRIDE='0.0.1'` it returns `0.0.1`; with `'banana'` it ignores the override.
- [ ] **Step 2: Run** `cd server && npx vitest run test/updateCheck.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `updateCheck.ts`. `appVersion` reads `new URL('../../../package.json', import.meta.url)` once and caches it (this resolves to the repo root from both `src/update` and `dist/update`). Use `AbortSignal.timeout(10_000)` for the timeout. `start()` sets a 24 h `setInterval` that calls `check()` only while `enabled()` is true and also runs one check right away. Add `checkUpdates: boolean` to `Settings` (doc comment: opt-in GitHub release check), default `false`; validate it in http.ts like `showCost`, and when it changes to `true`, fire `checker.check()`. Add `version: appVersion()` to the `/api/health` response and add both routes. `command` is built from `cfg.hostRepo` using the same quoting helper as `installCmd` (extract that helper into a function `shellQuotePath(p: string): string` in http.ts and reuse it). In `index.ts`, create the checker with the real `fetch` and `enabled: () => repo.getSettings().checkUpdates`, call `start()`, and pass it to `buildHttp` via `HttpDeps.update?`. Tests that omit it get a disabled stub.
- [ ] **Step 4: Run** `npm -w shared run build && cd server && npx vitest run && npx tsc --noEmit -p .`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(server): installed version and an opt-in GitHub release check`.

### Task 2: Web — `useUpdate`, Settings → About

**Files:**
- Create: `web/src/update.ts`
- Modify: `web/src/screens/Settings.tsx` (new section `['set-about','About']`, last in `SECTIONS`)
- Test: `web/src/update.test.ts`, `web/src/screens/Settings.test.tsx`

**Interfaces:**
- Consumes: `GET /api/update`, `POST /api/update/check`, `UpdateStatus`.
- Produces: `useUpdate(api: Pick<Api,'get'|'post'>): { status: UpdateStatus | null; checkNow(): Promise<void>; refresh(): void }` (fetches on mount, every 30 min and on window focus); `skippedVersion(): string | null`; `skipVersion(v: string): void` (localStorage key `av-update-skip`, wrapped in try/catch); `showUpdateButton(s: UpdateStatus | null, skipped: string | null): boolean` = `!!s?.enabled && !!s.available && !!s.latest && s.latest.version !== skipped`.

- [ ] **Step 1: Write the failing tests:**
  - `showUpdateButton`: true for an enabled + available status with nothing skipped; false when `enabled` is false; false when `skipped === latest.version`; true when skipped is `'0.2.0'` and latest is `'0.2.1'`; false for `null`.
  - Settings → About shows `Agent Monitor v0.1.2` (from a stubbed status); the switch "Check GitHub for new versions" is unchecked when `checkUpdates` is false and calls `updateSettings({ checkUpdates: true })` when clicked; "Check now" is disabled while the switch is off; with `checkedAt` set it shows `Last checked`; with `error` set it shows `Last check failed`; the note under the switch says `one request a day to api.github.com` and `nothing about you or your sessions`.
- [ ] **Step 2: Run** `cd web && npx vitest run src/update.test.ts src/screens/Settings.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** `update.ts` and the About section (reuse the existing `setcard` section markup and the switch style used by "Show API-equivalent cost"). Add a "Changelog" link to `https://github.com/Piterprog/Agent-monitoring-dashboard/blob/main/CHANGELOG.md`.
- [ ] **Step 4: Run** the same command plus `npx tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Settings → About with the installed version and the update check switch`.

### Task 3: Web — header button and update dialog

**Files:**
- Create: `web/src/components/UpdateDialog.tsx`
- Modify: `web/src/components/Header.tsx` (button before the theme button), `web/src/App.tsx` (`useUpdate`, dialog state), `web/src/styles.css`
- Test: `web/src/components/UpdateDialog.test.tsx`, `web/src/components/Header.test.tsx`

**Interfaces:**
- Consumes: `useUpdate`, `showUpdateButton`, `skipVersion` from Task 2; the existing `Markdown` and `CopyButton` components; `useEscape`.
- Produces: `UpdateDialog({ status, onLater, onClose }: { status: UpdateStatus; onLater: () => void; onClose: () => void })`; `Header` prop `update?: { version: string; onOpen: () => void }`.

- [ ] **Step 1: Write the failing tests:**
  - Header with `update={{ version:'0.2.0', onOpen }}` renders a button with accessible name `Update to v0.2.0` that calls `onOpen`; without the prop, no such button is rendered.
  - The dialog has `role="dialog"` and `aria-modal="true"`, a title `Agent Monitor v0.2.0 is available`, the text `you have v0.1.2`, the release notes rendered (`x` from `* x` appears in an `li`), the exact `status.command` in a `code` element, a Copy button, and a link to `latest.url`. `Later` calls `onLater`. Esc calls `onClose`.
- [ ] **Step 2: Run** `cd web && npx vitest run src/components/UpdateDialog.test.tsx src/components/Header.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** The button style is a small brand-coloured pill (`.updbtn`) using the same tokens in both themes. In App: `const skipped` state comes from `skippedVersion()`; `onLater` calls `skipVersion(v)`, updates the state and closes the dialog.
- [ ] **Step 4: Run** the full web suite and `npx tsc --noEmit -p .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): an Update button and dialog when a newer release is out`.

### Task 4: Onboarding checkbox, docs, browser check

**Files:**
- Modify: `web/src/screens/Onboarding.tsx` (checkbox on the name step; saved with the retention in `updateSettings`), `README.md` (Privacy + Features), `CLAUDE.md` (Data sources / hard rules: the one optional outbound request)
- Test: `web/src/screens/Onboarding.test.tsx`

- [ ] **Step 1: Write the failing test:** on the name step a checkbox `Check GitHub for new versions` is unchecked by default; finishing with it ticked calls `updateSettings` with `checkUpdates: true`; finishing without ticking it sends `checkUpdates: false`.
- [ ] **Step 2: Run** `cd web && npx vitest run src/screens/Onboarding.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the checkbox (with a one-line note: one request a day to GitHub, nothing about you). Add to the README Privacy section: `**Optional, off by default:** the update check (Settings → About) asks api.github.com once a day for the latest release — no data about you or your sessions.`, and reword "Nothing is sent anywhere" to "Nothing is sent anywhere unless you turn on the update check". Add a CLAUDE.md line under Hard rules: the only outbound request is the opt-in release check.
- [ ] **Step 4: Run** both suites and type-checks, rebuild Docker (`docker compose up -d --build`) and check in Chrome:
  - About shows the installed version.
  - With the switch on, the real GitHub latest equals the installed version, so no button appears and About shows "Last checked".
  - To see the button and dialog live, temporarily run the container with `AV_VERSION_OVERRIDE=0.0.1`. `appVersion()` honours this env var only for this check, and it is never set in `docker-compose.yml`.
  - Toggling the switch off makes the button disappear.
  - Check the light and dim themes, then restore the setting you changed.

  (Task 1 adds `AV_VERSION_OVERRIDE` support to `appVersion()` along with a test for it: a valid x.y.z override wins, an invalid one is ignored.)
- [ ] **Step 5: Commit** `feat(web): ask about the update check during onboarding; document it`.
