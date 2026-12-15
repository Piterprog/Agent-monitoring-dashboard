# Changelog

All notable changes to Agent Monitor. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [Semantic Versioning](https://semver.org/). New entries are written by release-please from the
conventional commits (`feat:`, `fix:`) when a release pull request is merged.

## [0.20.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.20.0...v0.20.1) (2026-12-15)


### Fixed

* UX audit fixes — rate-limit message, early limit tip, Extensions tip wall ([#146](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/146)) ([e1a70b0](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/e1a70b08ff5d8c964d12df690c4e2f75937bd55a))

## [0.20.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.19.0...v0.20.0) (2026-12-11)


### Added

* New session is task-first and closes on Enter ([#144](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/144)) ([c2e3851](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/c2e3851d01e612e128587579756ff14d6d377aed))

## [0.19.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.18.0...v0.19.0) (2026-12-11)


### Added

* on Chats, Claude's prompt or question stands in the chat, not over it ([#140](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/140)) ([6853683](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/685368363c2a7e27ba3dc17575548037b09682b6))

## [0.18.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.17.4...v0.18.0) (2026-12-11)


### Added

* answer a background session's long or late prompts from the dashboard ([#138](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/138)) ([92598a3](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/92598a3a82caa96bf0e0a6cfffba98af488de49a))


### Fixed

* a background session asking for permission is Approval needed, not Working ([#137](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/137)) ([5059464](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/50594648fbe86644fdfa14d33020c344c13e81fd))
* Update now after the project's history was rewritten upstream ([#135](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/135)) ([aab2e85](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/aab2e857274b7909ecf83e51ce61ba8ec8ab38df))

## [0.17.4](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.17.3...v0.17.4) (2026-12-11)


### Fixed

* UI QA pass — Sessions table, graph width, focus, small copy ([#134](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/134)) ([52ea22e](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/52ea22eab1e13eed602972dd19ae5939d422c840))

## [0.17.3](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.17.2...v0.17.3) (2026-12-11)


### Fixed

* an agent or skill stays open while it is read again after a save ([#130](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/130)) ([b70a349](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/b70a34985d2b11860f0e6a58458042e75762d117))
* deep pass — context window race, background runs, tiles, light hover, /remote-control; privacy check in CI ([#131](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/131)) ([561ce15](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/561ce15f10c3848e4a181e51fd861fa1b7a3134c))
* intro keys and budget box race; no flaky test waits ([#132](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/132)) ([5bbc54b](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/5bbc54b3d84db61bbdbc64f5da0432a6c7b9a043))

## [0.17.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.17.1...v0.17.2) (2026-12-10)


### Fixed

* context left follows Claude Code's own statusline ([#128](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/128)) ([bed99cc](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/bed99cc145958b0299b0abf01e543bb3ecb13365))

## [0.17.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.17.0...v0.17.1) (2026-12-10)


### Fixed

* tiles name what a search looks for ([#125](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/125)) ([505bb93](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/505bb934e510c8421272afac3f2b17591ce1a197))

## [0.17.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.16.2...v0.17.0) (2026-12-10)


### Added

* background runs stay out of the way ([#122](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/122)) ([5faa1ad](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/5faa1ad18dd72d1852d02cbcc6a0cc30db4cb928))

## [0.16.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.16.1...v0.16.2) (2026-12-10)


### Fixed

* card titles beside badges, safe tip links ([#120](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/120)) ([ea9b247](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ea9b2470127944a4b08c3c55c2510e998b8b6221))

## [0.16.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.16.0...v0.16.1) (2026-12-10)


### Fixed

* design review — nudges, contrast, accessible names, skip link ([#118](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/118)) ([d85c2c7](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/d85c2c7eda43bba77aa1f31ce1e1b85f98c86b43))

## [0.16.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.15.0...v0.16.0) (2026-12-09)


### Added

* update Claude Code from the dashboard ([#115](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/115)) ([e6b818f](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/e6b818fa577995fcc5e5154da4aba79f08562d5c))

## [0.15.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.14.0...v0.15.0) (2026-12-09)


### Added

* cloud sessions from the dashboard ([#111](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/111)) ([b399403](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/b39940345cff68177e0af82488c868be5be04c62))
* Remote Control from the dashboard ([#110](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/110)) ([b587f87](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/b587f8758cac3793d39dfcd6fc4674bd4f1ae57f))

## [0.14.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.13.0...v0.14.0) (2026-12-09)


### Added

* /context drawn like Claude Code, and a QA pass across every screen ([#107](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/107)) ([567d158](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/567d158ee678bb7a7a07940e19c4993a0403e8de))

## [0.13.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.12.0...v0.13.0) (2026-12-08)


### Added

* Claude Code screen, fork, write into a session, and a QA pass ([#103](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/103)) ([01d9216](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/01d921631bac7ffd69bdec472edc4ec48f4e4a4b))

## [0.12.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.11.3...v0.12.0) (2026-12-07)


### Added

* archived sessions can be restored; screen fixes (budget, palette, Analysis, Tips) ([#102](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/102)) ([de843aa](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/de843aa9fad71dfdbc9494a99ce36e33e8ff85bd))


### Fixed

* live state — recaps, background chats on the Chats button, closed jobs, notifications, fold pill ([#100](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/100)) ([c218013](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/c21801356cf0098ce15ba2eb3570b0812afaead5))

## [0.11.3](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.11.2...v0.11.3) (2026-12-07)


### Fixed

* Chats and chat interactions — queue, mode, pictures, Stop, reconnects, restarts ([#98](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/98)) ([0c0fc9a](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/0c0fc9ad8937d8d6cac7dc12ebb60f4fd8c097b0))

## [0.11.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.11.1...v0.11.2) (2026-12-07)


### Fixed

* an MCP server that works in one session no longer reads failed because another session cannot start it ([#95](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/95)) ([944259d](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/944259d3e493c0fcb7284364a81791ac7454ddef))
* Workflow runs that were stopped, fork runs, PR links listed once, wider agent type ([#96](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/96)) ([91367ea](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/91367ea4b5199ddd4c05c98dd901e526be9abd09))

## [0.11.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.11.0...v0.11.1) (2026-12-07)


### Fixed

* Workflow view polish, and the README shows Workflow runs and pull requests ([#93](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/93)) ([832f3d2](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/832f3d204fec725ead44a5c759c5c3227ebf69dd))

## [0.11.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.10.1...v0.11.0) (2026-12-07)


### Added

* show Claude Code's Workflow runs (phases, agents, progress) ([#90](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/90)) ([af91a64](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/af91a64a8cfba480320029d496ab2ce75d4e7efe))


### Fixed

* a calmer Stop session button that matches the panel toggle ([#92](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/92)) ([25be976](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/25be976136d493e31ecb8606d54f075dafe61861))
* audit sweep — safety checks, honest loading/error states, header and settings fixes ([#89](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/89)) ([2fed9dd](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/2fed9ddae7e912f6938183254ae6535068712f0d))

## [0.10.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.10.0...v0.10.1) (2026-12-07)


### Fixed

* the npm package is @piterprog/agents-view, and Actions can publish it (also by hand) ([#86](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/86)) ([202b604](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/202b604b0ba3588896cb8f2dddb73eeb111b61d8))

## [0.10.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.9.2...v0.10.0) (2026-12-07)


### Added

* install with npm — npx agents-view (the same Docker dashboard, no git) ([#82](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/82)) ([70c27d5](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/70c27d5c763b18c5feefc39a4a42642b26be06e4))


### Fixed

* switching the theme no longer freezes the page for half a second ([#85](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/85)) ([a70523b](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a70523bfb900055ef93b0d1a4ec6d3f2c4b5ddba))

## [0.9.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.9.1...v0.9.2) (2026-12-07)


### Fixed

* Chats — the hover bar never covers a short message; the chat list resizes a little ([#80](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/80)) ([05f3521](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/05f3521762df00fd606b111e3fde63e5d2abd756))

## [0.9.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.9.0...v0.9.1) (2026-12-06)


### Fixed

* Linux support — chat helper behind a firewall, Stop session, Update now, system-aware hints ([#77](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/77)) ([40014e1](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/40014e1f83250934e51c0fd8f9d3b1ca95b48905))

## [0.9.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.8.1...v0.9.0) (2026-12-06)


### Added

* chat, new sessions, answers and scheduled-task stop from the dashboard; Tips ([#75](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/75)) ([d2394fe](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/d2394fe242a08590b77fd17e1ab012062e15a10d))

## [0.8.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.8.0...v0.8.1) (2026-12-03)


### Fixed

* smoother motion everywhere; no Chat button next to the Chat tab; dead CSS removed ([#72](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/72)) ([fbc713b](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/fbc713b8e1ba5839288f55a8d244f6e16d8e44dc))

## [0.8.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.7.2...v0.8.0) (2026-12-03)


### Added

* show scheduled agents (CronCreate, /loop) with their next run ([#69](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/69)) ([88e6daf](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/88e6daf37ef76d5cb3d80cf126ddd942dfff4333))
* the Agents graph says what is below the visible part ([#68](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/68)) ([3dba958](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dba958db4db02c2cee09c56ae8edd8100e95e72))
* the side panel splits into Chat, Details and Activity tabs, and you can write from Chat ([#66](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/66)) ([09d4e81](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/09d4e81261bd396f0200d5805d361e373827dc6d))


### Fixed

* scheduled tasks are a list, one row each, with the model each run uses ([#71](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/71)) ([3c0e2bb](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3c0e2bbdcf467c0307828023228f8eea9095a0d9))
* the Agents graph makes room for the side panel instead of hiding cards under it ([#67](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/67)) ([abbe7f1](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/abbe7f116315a595b960aeff550a29ee968a8585))

## [0.7.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.7.1...v0.7.2) (2026-12-02)


### Fixed

* the journal chat scrolls with the panel, with a jump to the newest message ([#63](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/63)) ([d6dc4c4](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/d6dc4c4dd2937176f0d66df5e9229c6aa56d7bd6))

## [0.7.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.7.0...v0.7.1) (2026-12-02)


### Fixed

* an update switches to main by itself and says when Docker needs sudo ([#60](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/60)) ([8bb4dda](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/8bb4ddabfca22ef2a551d2c4793ed354915125bb))
* the journal chat reads like a messenger ([#59](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/59)) ([1f6a28a](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1f6a28ad8f81fa2bd740a2da33f9fdc96d7836ba))
* the side panel opens wider, with room for the chat ([#61](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/61)) ([ae357bc](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ae357bc045ee75e6cc036389902834abe433b342))

## [0.7.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.6.1...v0.7.0) (2026-12-02)


### Added

* the session journal reads as a chat ([#58](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/58)) ([2160afe](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/2160afe1e836a65fc101bb5cb35690512ff5a320))


### Fixed

* the dashboard fits a phone ([d76522e](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/d76522e77370615c1e9f851df1669207e4f9030e))
* Usage is consumption; Analysis holds plan and limits ([d76522e](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/d76522e77370615c1e9f851df1669207e4f9030e))

## [0.6.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.6.0...v0.6.1) (2026-12-02)


### Fixed

* a session card is as tall as its own content ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* an approval card shows the command it asks about ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* Analysis draws Opus work in Opus purple and does not name Opus twice ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* Analysis names its dashed lines, units and empty cases ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* Cmd-K shows how long a state has lasted ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* every sub-agent is a tile at every level, with room for its action ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* Extensions counts skills honestly and says what is empty ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* Extensions explains MCP statuses on its filters and aligns its tables ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* light theme meets WCAG AA for buttons, PRESS START, amber lines and the welcome footer ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* one colour per meaning — Needs input is amber, model badges keep their colour ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* quieter session cards — no CLI badge, no empty sub-agent stats, "Context left" ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* Sessions shows the Source column only when sources differ ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* Settings asks for desktop notifications first ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* Settings shows switched-off fields as off; Sessions headers stay on one line ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* share bars in Usage and Analysis are drawn against the whole ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* the graph stacks sub-agents one way for the whole view in a narrow window ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* the selected card keeps its ring in the dim theme ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* the side panel copies a resume command, shows how long sub-agents run, labels token counts ([103a431](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/103a431c8407989bd089e474e217f340b0f342fb))
* token types no longer borrow model colours ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))
* Usage leads with the weekly limit on a plan and says what its % means ([ca16d89](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/ca16d89938929385d2eb0a17850fbf1ae09d9c33))

## [0.6.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.5.5...v0.6.0) (2026-12-02)


### Added

* a new release is announced inside the dashboard — a bottom nudge with See what's new / Later, once per version ([325f600](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/325f600cd8d1b69fdf5e0e1d0d3fe44305d6c2c4))
* new releases are noticed within an hour — GitHub is asked every 6 hours, and again when an open page's answer is over an hour old ([325f600](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/325f600cd8d1b69fdf5e0e1d0d3fe44305d6c2c4))
* one desktop notice per new version when notifications are allowed ([325f600](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/325f600cd8d1b69fdf5e0e1d0d3fe44305d6c2c4))
* Settings → About has an Update button when a newer version is out ([325f600](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/325f600cd8d1b69fdf5e0e1d0d3fe44305d6c2c4))

## [0.5.5](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.5.4...v0.5.5) (2026-12-02)


### Fixed

* a session card says its effort in the model badge ([#49](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/49)) ([95bb6f5](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/95bb6f5e00a638310b776308592df29d4cfacfc7))

## [0.5.4](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.5.3...v0.5.4) (2026-12-02)


### Fixed

* a sub-agent tile shows its finished sub-agents inside its first line, not in a badge cut by its edge ([2b26f3d](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/2b26f3d31dea28bf248e7773aff8efdcf7ad1cfd))
* every sub-agent tile names its model, also when it is the session's own ([2b26f3d](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/2b26f3d31dea28bf248e7773aff8efdcf7ad1cfd))

## [0.5.3](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.5.2...v0.5.3) (2026-12-02)


### Fixed

* a session card's badge row never spills past the card when the status is long ([713ddec](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/713ddecf855bf2d6bb63d25024c6dd748857fe16))
* an approval card's status pill does not repeat the permission line under it ([#43](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/43)) ([1216c2c](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1216c2c5275bd4da8688b2e4b8333ac9eb7cf135))
* the session panel counts and lists sub-agents at every level, like the card ([713ddec](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/713ddecf855bf2d6bb63d25024c6dd748857fe16))

## [0.5.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.5.1...v0.5.2) (2026-12-02)


### Fixed

* a sub-agent tile names its model with the version, like every other badge ([#40](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/40)) ([0daa214](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/0daa214619b329fa70d2f893f6a1cfc7ebb25dca))

## [0.5.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.5.0...v0.5.1) (2026-12-02)


### Fixed

* "Running" counts only sub-agents that really run; quiet ones are named apart ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* a card folded with its chat branch shows the newest model ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* a closed session continued by a dashboard chat is Closed again after 2 hours ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* light theme text on cards meets WCAG AA contrast ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* sub-agent cards — status while a child runs, current action, fewer boxes, model only when different ([#38](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/38)) ([cbca97a](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/cbca97affb4caee732b4902c5a205b5cdb2ba983))
* sub-agent tiles always show the current action (short model badge, a type tag that gives way, a tooltip with the whole line) ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* sub-agents stack under their card in narrow windows; the filter bar stays one row on phones ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* the 1M context window does not carry over to another model ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))
* titles never end in half an emoji; Bedrock and Vertex model ids read as names; Closed cards drop live statusline chips ([a42bc58](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a42bc58b49f56790b6d529e04541ac09810c260f))

## [0.5.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.4.0...v0.5.0) (2026-12-02)


### Added

* Analysis Period gets Custom… — pick a from–to range; every chart names it ([a4f248b](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a4f248bf9661d88a3cbb3de9c5be810cdf7b4936))
* each agent shows its reasoning effort next to its model when it is not medium ([a4f248b](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a4f248bf9661d88a3cbb3de9c5be810cdf7b4936))
* every sub-agent shows its own model on its tile and in the session panel ([a4f248b](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/a4f248bf9661d88a3cbb3de9c5be810cdf7b4936))


### Fixed

* session cards read better — status never cut, Tokens label back, 12px text, AA contrast ([#32](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/32)) ([23330d2](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/23330d2fad2943aabef96126ac82a2bf54d24e1c))

## [0.4.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.3.0...v0.4.0) (2026-12-02)


### Added

* Usage by day shows which model worked each day, with a Models / Token types switch and a hover summary per day ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* Usage labels today with its tokens, and By model gets a Today / 7 days / 30 days window ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))


### Fixed

* /api/health and /api/storage are rate-limited ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* a theme changed in another tab is applied when you come back ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* release notes in the update dialog decode HTML entities (no more raw entity codes in the text) ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* statusline PR links and the Settings name check accept http(s) addresses only ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* the many-names hint in Settings is for Linux (dnsmasq) ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* the update dialog shows Installed when the update finishes ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))
* Usage charts and cards fit narrow windows; the last day label is no longer cut ([1db7a51](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/1db7a51ea51ecc8733f9a44ee226e1c716b084f1))

## [0.3.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.2.0...v0.3.0) (2026-12-01)


### Added

* Analysis shows which Opus work a cheaper model could do (Opus work, by agent) ([3dc69ed](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dc69ed8946e61aad4d82e949e04904988ab6d59))


### Fixed

* Analysis → delegation shows weekly bars with their values and the trend in words ([3dc69ed](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dc69ed8946e61aad4d82e949e04904988ab6d59))
* Analysis → Shipped shows each session's active time, not how long it stayed open ([3dc69ed](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dc69ed8946e61aad4d82e949e04904988ab6d59))
* Analysis heatmaps use the card's width; the burn chart and day labels no longer show empty or crowded days ([3dc69ed](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dc69ed8946e61aad4d82e949e04904988ab6d59))
* Analysis never shows a 100% share while another model has some (&gt;99%) ([3dc69ed](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dc69ed8946e61aad4d82e949e04904988ab6d59))
* Analysis says what its numbers are — weekly-limit points, failed calls, the period each chart follows ([3dc69ed](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/3dc69ed8946e61aad4d82e949e04904988ab6d59))

## [0.2.0](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.1.2...v0.2.0) (2026-12-01)


### Added

* Settings → About shows the installed version, and an opt-in check offers new releases with their notes ([baf6d03](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/baf6d03bf320adfc8fe2d4a7c131baf20429368d))
* Update now installs the newest release with a progress bar and the live install console ([baf6d03](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/baf6d03bf320adfc8fe2d4a7c131baf20429368d))


### Fixed

* limit warning layout and Settings → About spacing ([baf6d03](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/baf6d03bf320adfc8fe2d4a7c131baf20429368d))
* the Agents button in the rail always opens the Working filter ([baf6d03](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/baf6d03bf320adfc8fe2d4a7c131baf20429368d))
* the chosen skill chip's ring is no longer clipped in Extensions ([baf6d03](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/baf6d03bf320adfc8fe2d4a7c131baf20429368d))

## [0.1.2](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.1.1...v0.1.2) (2026-12-01)


### Fixed

* limit warnings and the plan's change link look like part of the app ([#18](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/18)) ([1523689](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/15236890fd8a3b4e841e012918da2a4c7c24e10a))
* the side panel's resize no longer gets stuck with a resize cursor on the page ([#17](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/17)) ([f87cd7d](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/f87cd7d54c900cc73cb6cd0155fda74df34a1ac2))

## [0.1.1](https://github.com/Piterprog/Agent-monitoring-dashboard/compare/v0.1.0...v0.1.1) (2026-12-01)


### Fixed

* Extensions no longer waits seconds for the toolkit scan ([#9](https://github.com/Piterprog/Agent-monitoring-dashboard/issues/9)) ([9175117](https://github.com/Piterprog/Agent-monitoring-dashboard/commit/917511725fd61b93860a174c1d9c6c8c0fbeb8b8))

## [0.1.0] — first public release

### Added
- **Agents:** every Claude Code session as a live card (status in Claude Code's own words, permission mode, model,
  branch, what it is doing now, context left) with its sub-agents as tiles, each joined by its own line; several busy
  sessions side by side; compaction, permission prompts and failed turns shown live (optional hook).
- **Usage:** tokens by day, project, session, agent type and model; plan limits exactly like `/usage`
  (optional statusline helper); API-equivalent $ only when you ask for it.
- **Analysis:** run-out forecast, where the week went, model mix, rhythm, delegation, outcomes, friction and
  **Your Claude Code stats** (`/stats`).
- **Sessions:** history with filters and search, replay, archive; **Extensions:** MCP servers, skills, plugins, hooks.
- Chat with a session from the dashboard through a local, token-protected bridge (never bypass-permissions).
- Bell with what is new since you last looked, browser and optional desktop notifications, ⌘K command palette,
  light and dim themes, installable app window.
- Local only: `127.0.0.1`, Host / Origin guard, `~/.claude` read-only, secrets redacted before anything is stored.
