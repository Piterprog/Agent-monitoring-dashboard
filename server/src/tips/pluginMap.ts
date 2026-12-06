/** Which official plugin fits which work, measured from what the dashboard already stores (paths and commands, never contents). */
export type WorkSignal = 'commits' | 'prs' | 'ts' | 'py' | 'go' | 'rs' | 'frontend' | 'browserTests' | 'securityPaths' | 'featureSessions' | 'newUser';

export interface PluginSignal {
  plugin: string;
  signal: WorkSignal;
  /** count over the full window (14 days); scaled down when retention is shorter */
  min: number;
  why: (n: number) => string;
  /** shown under the install command */
  note?: string;
}

const LSP_NOTE = 'Install the language server first; the plugin connects Claude to it.';

export const PLUGIN_MAP: PluginSignal[] = [
  { plugin: 'commit-commands', signal: 'commits', min: 20, why: n => `${n} git commit / push / PR commands in your sessions lately` },
  { plugin: 'code-review', signal: 'prs', min: 3, why: n => `${n} pull requests opened from your sessions lately` },
  { plugin: 'typescript-lsp', signal: 'ts', min: 50, why: n => `Claude edited ${n} TypeScript / JavaScript files lately`, note: LSP_NOTE },
  { plugin: 'pyright-lsp', signal: 'py', min: 50, why: n => `Claude edited ${n} Python files lately`, note: LSP_NOTE },
  { plugin: 'gopls-lsp', signal: 'go', min: 50, why: n => `Claude edited ${n} Go files lately`, note: LSP_NOTE },
  { plugin: 'rust-analyzer-lsp', signal: 'rs', min: 50, why: n => `Claude edited ${n} Rust files lately`, note: LSP_NOTE },
  { plugin: 'frontend-design', signal: 'frontend', min: 50, why: n => `Claude edited ${n} UI files (.tsx, .jsx, .css, .html) lately` },
  { plugin: 'playwright', signal: 'browserTests', min: 5, why: n => `${n} browser-test runs lately` },
  { plugin: 'security-guidance', signal: 'securityPaths', min: 10, why: n => `Claude edited ${n} auth / crypto / token files lately` },
  { plugin: 'feature-dev', signal: 'featureSessions', min: 3, why: n => `${n} long feature sessions (30+ edits across 10+ files) lately` },
  { plugin: 'claude-code-setup', signal: 'newUser', min: 1, why: n => `${n} sessions so far and no plugins yet: it looks at a repo and suggests hooks, skills and agents for it` },
];
