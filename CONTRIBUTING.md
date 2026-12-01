# Contributing

Thanks for helping! Agent Monitor is a small project with a few firm rules.

## Ground rules

- **Local only.** Nothing leaves the computer. The server keeps its Host / Origin guard; no telemetry, no external
  calls from the dashboard.
- **Read-only on Claude Code's files.** The container never writes to `~/.claude`. New data from Claude files is read
  through a whitelist, redacted before it is stored, and listed in README → Privacy.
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

Node 22.5+ (24 recommended, `.nvmrc`). Or just `sh start.sh` / `docker compose up -d --build`.

## Before you open a pull request

```sh
npx tsc --noEmit -p server && npx tsc --noEmit -p web
cd server && npx vitest run
cd ../web && npx vitest run
cd .. && node --test helper/test/*.mjs
```

- Write the test first and watch it fail.
- Check UI changes in a real browser, in both themes, at 1440px and 1024px.
- Database changes: add a new migration at the end of `MIGRATIONS` in `server/src/db/db.ts`; never edit a released one.
- Parser changes: bump `PARSER_VERSION` in `server/src/ingest/ingester.ts` so old transcripts are read again.
- When testing chat or archiving, use throw-away sessions, never your real work.

More background for contributors: `CLAUDE.md`.

## Releasing (maintainers)

1. Move the `[Unreleased]` notes in `CHANGELOG.md` under a new version heading.
2. Set the same version in `package.json` (`npm version 0.2.0 --no-git-tag-version`), commit both: `Release 0.2.0`.
3. Tag and push: `git tag v0.2.0 && git push origin main v0.2.0`.

CI then runs the tests, publishes `ghcr.io/<owner>/<repo>:0.2.0`, `:0.2` and `:latest` (amd64 + arm64) and creates
the GitHub Release with generated notes. Every push to `main` also publishes `:edge`.

By contributing you agree that your contribution is licensed under the Apache License 2.0.
