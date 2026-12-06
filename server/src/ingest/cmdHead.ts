/**
 * The command itself, for counting commits, PRs and habits: a stored Bash target is the whole command (up to 4000
 * characters), so a heredoc body or a quoted commit message could otherwise look like `gh pr create`.
 * Drops what follows a heredoc's first line, empties quoted strings, keeps the first 300 characters (as stored before).
 */
export function cmdHead(target: string): string {
  const doc = target.search(/<<-?\s*['"]?\w+['"]?/);
  const head = doc >= 0 ? target.slice(0, target.indexOf('\n', doc) >= 0 ? target.indexOf('\n', doc) : undefined) : target;
  return head.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, m => m[0] + m[0]).slice(0, 300);
}
