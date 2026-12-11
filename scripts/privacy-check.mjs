#!/usr/bin/env node
// Privacy check for this public repo: nothing personal or work-related may land in git.
//
//   node scripts/privacy-check.mjs                    every tracked text file (CI)
//   node scripts/privacy-check.mjs --staged           what is staged for the next commit (pre-commit hook)
//   node scripts/privacy-check.mjs --message <file>   a commit message (commit-msg hook)
//   node scripts/privacy-check.mjs --log <a..b>       messages and authors of these commits (CI)
//   node scripts/privacy-check.mjs --text             stdin (a PR title / body in CI)
//
// It fails on: Cyrillic text (the product is English only), an email outside the test / noreply domains, a home folder
// whose user name is not one of the placeholders the tests use, and words on a private list. That list holds only salted
// SHA-256 hashes, so this public file never names what it guards.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const SALT = 'agents-view/privacy-check/v1:';
/** salted sha256 of lowercase words that must never appear (employers, internal hosts and tools, a machine id); the owner's
 *  public GitHub name is fine, their home folder and work address are caught by the rules below */
const PRIVATE = new Set([
  'ea39de27df7b801566972a96c69ff086a49c8118ca4e2585a78442e7149fa8c1',
  'b7bec143d8a6c40220cf1862b94ffbe2af3430ab669fc973ebc07c6a5d00a8ee',
  '2852a60ed68b871b3b7684d2f2df89550adbbf70645947788b6e16402f07c87f',
  '64b6a9c3cbd1b0502ce4cf64e13d04e3ff365a6c806be8d1a562eaa83d983ae1',
  'bd6a7feb48f77b54844c18de4d20bc1ff325482785a3c550a57e61881a557179',
]);
const EMAIL_OK = /@(?:(?:[\w-]+\.)?example\.(?:com|org|net)|users\.noreply\.github\.com|anthropic\.com|x\.com|h\.com|github\.com|git\.example|zone38\.net)$/i;
const HOME_OK = new Set(['u', 'me', 'a', 'p', 'x', 'alex', 'you', 'someone', 'user', 'runner', 'name', 'USER', 'me2']);
const SKIP_FILE = /\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|pdf|zip|gz|tgz|db|sqlite)$/i;

export const hashWord = w => createHash('sha256').update(SALT + w.toLowerCase()).digest('hex');

/** problems in one text: [{ line, what }] */
export function scan(text, hashes = PRIVATE) {
  const out = [];
  text.split('\n').forEach((l, i) => {
    const at = i + 1;
    if (/[\u0400-\u04FF]/.test(l)) out.push({ line: at, what: 'Cyrillic text' });
    for (const m of l.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g))
      if (!EMAIL_OK.test(m[0])) out.push({ line: at, what: `an email address (${m[0].replace(/^(.).*?(@.).*$/, '$1…$2…')})` });
    for (const m of l.matchAll(/\/(?:Users|home)\/([A-Za-z0-9._-]+)/g))
      if (!HOME_OK.has(m[1]) && !m[1].startsWith('$')) out.push({ line: at, what: `a real home folder (/${m[0].split('/')[1]}/${m[1][0]}…)` });
    for (const w of l.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
      if (hashes.has(hashWord(w))) out.push({ line: at, what: 'a word on the private list' });
  });
  return out;
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

function main(argv) {
  const found = [];
  const check = (name, text) => { for (const p of scan(text)) found.push(`${name}:${p.line}: ${p.what}`); };
  const mode = argv[0];
  if (mode === '--message') check('commit message', fs.readFileSync(argv[1], 'utf8').split('\n').filter(l => !l.startsWith('#')).join('\n'));
  else if (mode === '--text') check('text', fs.readFileSync(0, 'utf8'));
  else if (mode === '--log') {
    for (const c of git('log', '--format=%H', argv[1]).split('\n').filter(Boolean))
      check(`commit ${c.slice(0, 8)}`, git('log', '-1', '--format=%an <%ae>%n%cn <%ce>%n%B', c));
  } else {
    const staged = mode === '--staged';
    const files = (staged ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z') : git('ls-files', '-z')).split('\0').filter(Boolean);
    for (const f of files) {
      if (SKIP_FILE.test(f)) continue;
      let text;
      try { text = staged ? git('show', `:${f}`) : fs.readFileSync(f, 'utf8'); } catch { continue; }
      if (text.includes('\0')) continue; // binary
      check(f, text);
      check(`${f} (path)`, f);
    }
  }
  if (found.length) {
    console.error(`privacy check: ${found.length} problem(s) — this repo is public, keep personal and work data out:\n  ${found.join('\n  ')}`);
    process.exit(1);
  }
  console.log('privacy check: clean');
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
