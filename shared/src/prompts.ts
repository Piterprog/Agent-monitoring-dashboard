/** Shared by server and web, so the two can never drift apart again. */

/** User-role text Claude Code wrote itself (command and hook wrappers in <tags>, a compaction summary, the interrupt
 *  marker), not a prompt someone typed. */
export function isSyntheticPrompt(text: string): boolean {
  const t = text.trim();
  return t.startsWith('<') || t.startsWith('This session is being continued from a previous conversation') || /^\[Request interrupted by user[^\]]*\]$/.test(t);
}

/** The tools that change a file (and so have a diff): Changes, the chat's "⏺ Update(path)" lines, the Edits filter. */
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
