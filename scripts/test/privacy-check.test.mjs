import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan, hashWord } from '../privacy-check.mjs';

// a stand-in private list: the real one is hashes only, and its words must never be written here either
const FAKE = new Set([hashWord('zorblatt')]);
const whats = t => scan(t, FAKE).map(p => p.what);
// the bad examples are glued from parts, so this file itself passes the check
const at = '@', home = (n) => ['', 'Users', n].join('/');

test('a word on the private list is found in any case and inside a host name, never shown', () => {
  assert.deepEqual(whats('deploy to Zorblatt-dev-01'), ['a word on the private list']);
  assert.deepEqual(whats('ssh build.zorblatt.internal'), ['a word on the private list']);
  assert.deepEqual(whats('zorblattish is another word'), []);
});
test('emails: test and noreply domains pass, anything else fails (masked in the message)', () => {
  assert.deepEqual(whats('me@example.com 1+x@users.noreply.github.com noreply@anthropic.com'), []);
  assert.deepEqual(whats(`jane.doe${at}corp-mail.io`), ['an email address (j…@c…)']);
});
test('home folders: the placeholders the tests use pass, a real user name fails', () => {
  assert.deepEqual(whats('/Users/alex/projects /home/me/x /Users/u'), []);
  assert.deepEqual(whats(`cd ${home('jdoe')}/work`), [`a real home folder (${home('j')}…)`]);
});
test('Cyrillic text fails (the product is English only)', () => {
  assert.deepEqual(whats(String.fromCharCode(0x41f, 0x440, 0x438)), ['Cyrillic text']);
});
test('line numbers point at the problem', () => {
  assert.deepEqual(scan(`ok\nok\njdoe${at}corp.io`, FAKE).map(p => p.line), [3]);
});
