/** Where a piece of Claude Code's config applies — Claude Code's own words (User / Project / Local), the same in every
 *  section of the Claude Code screen. */
export type CCScopeName = 'user' | 'project' | 'local';
export const SCOPE_LABEL: Record<CCScopeName, string> = { user: 'User · every project', project: 'Project · shared', local: 'Local · only you' };
export const SCOPE_SHORT: Record<CCScopeName, string> = { user: 'User', project: 'Project', local: 'Local' };
