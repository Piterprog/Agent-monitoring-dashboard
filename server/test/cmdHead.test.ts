import { describe, it, expect } from 'vitest';
import { cmdHead } from '../src/ingest/cmdHead.js';

describe('cmdHead: the command itself, for counting (not its heredoc body or quoted text)', () => {
  it('a commit message that mentions gh pr create is not a PR', () => {
    expect(/\bgh\s+pr\s+create\b/.test(cmdHead('git commit -m "docs: how to gh pr create"'))).toBe(false);
    expect(/\bgit\s+commit\b/.test(cmdHead('git commit -m "docs: how to gh pr create"'))).toBe(true);
  });
  it('a heredoc body does not count; the line that starts it does', () => {
    const h = cmdHead("cat > notes.md <<'EOF'\nthen run gh pr create\nEOF\ngit push");
    expect(h).toContain('cat > notes.md');
    expect(h).not.toContain('gh pr create');
  });
  it('a real PR command counts', () => { expect(/\bgh\s+pr\s+create\b/.test(cmdHead('gh pr create --title "x" --body "y"'))).toBe(true); });
  it('at most 300 characters', () => { expect(cmdHead('x'.repeat(4000)).length).toBe(300); });
});
