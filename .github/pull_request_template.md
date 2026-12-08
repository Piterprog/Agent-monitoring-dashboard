## What and why

<!-- One or two sentences. -->

## Checklist

- [ ] Tests first: a test that failed before this change and passes now
- [ ] `cd server && npx vitest run` and `cd web && npx vitest run` pass; `npx tsc --noEmit -p server` / `-p web` are clean
- [ ] UI changes checked in a real browser, light and dim themes
- [ ] Still local only, read-only on `~/.claude` (writes only through a confirmed chat-helper command), no new data read from Claude files beyond what README → Privacy lists
