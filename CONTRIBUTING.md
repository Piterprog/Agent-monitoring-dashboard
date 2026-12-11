# Contributing

Thanks for helping! Agent Monitor is a small project with a few firm rules.

## Ground rules

- **Local only.** Your data never leaves the computer. The server keeps its Host / Origin guard; no telemetry. The only
  external calls are the version checks (`server/src/update/`: Agent Monitor's latest release and Claude Code's
  changelog), behind one setting the user can turn off; do not add others.
- **Read-only on Claude Code's files.** The container never writes to `~/.claude`. New data from Claude files is read
  through a whitelist, redacted before it is stored, and listed in README → Privacy. Claude Code's files change only
  through a narrow chat-helper command (`helper/claudeconfig.mjs`) for one change the user confirmed in the UI, with a
  backup and a check that the file did not change since it was read.
- **Match Claude Code.** Names, colours and numbers follow what Claude Code itself shows (`/usage`, `/stats`, status
  words).
- UI, code and comments are in English.

## Develop

```sh
npm ci
npm -w shared run build            # after changing shared/src/types.ts
npm -w server run dev              # http://127.0.0.1:7420
npm -w web run dev                 # optional: Vite with hot reload
```

Node 24 (`.nvmrc`; 22.5+ only if its `node:sqlite` has FTS5). Or just `sh start.sh` / `docker compose up -d --build`.

## Before you open a pull request

```sh
npx tsc --noEmit -p server && npx tsc --noEmit -p web
cd server && npx vitest run
cd ../web && npx vitest run
cd .. && node --test helper/test/*.mjs
node scripts/privacy-check.mjs
```

- The repo is public: no personal or work data (real names, emails, home folders, hosts, ticket ids, session titles from your own work) in code, tests, commit messages or the PR text. `scripts/privacy-check.mjs` checks this in CI; `git config core.hooksPath .githooks` runs it before every commit too. Test data is made up (`/Users/alex`, `ABC-615`, `me@example.com`).

- Write the test first and watch it fail.
- Check UI changes in a real browser, in both themes, at 1440px and 1024px.
- Database changes: add a new migration at the end of `MIGRATIONS` in `server/src/db/db.ts`; never edit a released one.
- Parser changes: bump `PARSER_VERSION` in `server/src/ingest/ingester.ts` so old transcripts are read again.
- When testing chat or archiving, use throw-away sessions, never your real work.
- Commit messages (and the pull request title, used when squash-merging) follow
  [Conventional Commits](https://www.conventionalcommits.org/): `feat: …` (a new feature → minor version),
  `fix: …` (a bug fix → patch version), `feat!: …` or a `BREAKING CHANGE:` footer for a breaking change. Others
  (`docs:`, `test:`, `ci:`, `build:`, `refactor:`, `chore:`) do not start a release and stay out of the changelog.
  A scope is welcome: `fix(web): …`. Pull requests are squash-merged, so the **PR title** becomes the commit on
  `main`; a check (`PR title`) fails until it has this form.

More background for contributors: `CLAUDE.md`. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Releasing (maintainers)

Releases are made by [release-please](https://github.com/googleapis/release-please); nothing is tagged by hand.

1. Every push to `main` updates an open pull request **`chore: release X.Y.Z`** with the next version (from the
   `feat:` / `fix:` commits since the last release), the bumped `package.json` files and the new `CHANGELOG.md`
   section. CI runs on it like on any pull request.
2. Merge it when you want to ship. That push tags `vX.Y.Z`, creates the GitHub Release with the changelog section
   and publishes `ghcr.io/<owner>/<repo>:X.Y.Z`, `:X.Y` and `:latest` (amd64 + arm64).

Every push to `main` also publishes `:edge` and `:sha-<short>`. While the version is below 1.0, `feat:` raises the
minor version and `fix:` the patch version. To force a version, add a `Release-As: 1.0.0` footer to a commit.

By contributing you agree that your contribution is licensed under the Apache License 2.0.
