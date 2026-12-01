const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Shell command that reopens a Claude Code session in its project folder. */
export function resumeCommand(cwd: string, sessionId: string): string {
  if (!/^[A-Za-z0-9-]+$/.test(sessionId)) throw new Error('unsafe session id');
  return `cd ${q(cwd)} && claude --resume ${sessionId}`;
}

/** A background session (claude agents) is opened with `claude attach <short id>` — resuming it would fork it. */
export function attachCommand(sessionId: string): string {
  if (!/^[A-Za-z0-9-]+$/.test(sessionId)) throw new Error('unsafe session id');
  return `claude attach ${sessionId.slice(0, 8)}`;
}
