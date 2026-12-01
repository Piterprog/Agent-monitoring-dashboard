# Third-party notices

Agent Monitor is licensed under the Apache License 2.0 (see LICENSE). It bundles or depends on the following
third-party work, each under its own license.

## Fonts (bundled into the web UI and the Docker image)

| Font | Copyright | License |
|---|---|---|
| Inter | © 2016 The Inter Project Authors (https://github.com/rsms/inter) | SIL Open Font License 1.1 |
| JetBrains Mono | © 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) | SIL Open Font License 1.1 |
| Press Start 2P | © 2012 The Press Start 2P Project Authors (cody@zone38.net) | SIL Open Font License 1.1 |

They are installed from npm via Fontsource (`@fontsource-variable/inter`, `@fontsource-variable/jetbrains-mono`,
`@fontsource/press-start-2p`); each package ships the full license text (`LICENSE` in `node_modules/<package>/`).
The SIL Open Font License 1.1 is available at https://openfontlicense.org.

## npm packages

All other runtime and build dependencies are listed in `package.json` / `package-lock.json` with their licenses
(`npx license-checker --summary` prints them). They are permissive licenses (MIT, ISC, BSD, Apache-2.0).

## Trademarks

"Claude", "Claude Code" and "Anthropic" are trademarks of Anthropic, PBC. Agent Monitor is an independent project and
is not made, endorsed or supported by Anthropic. The GitHub mark is a trademark of GitHub, Inc., used here only to
link to this project's repository.
