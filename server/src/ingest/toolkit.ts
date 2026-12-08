import fs from 'node:fs/promises';
import fss from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { readClaudeJson } from './claudeJson.js';
import { redact } from './redact.js';

/** 'available' = only ever seen as needing auth (never connected, never called): a connector the user never set up. */
export type McpStatus = 'connected' | 'failed' | 'needs auth' | 'pending' | 'disconnected' | 'configured' | 'available';
/** errors = the server or tool failed; denied = a permission rule, auto mode or you said no (not the server's fault). statusError = the last start-up error. */
export interface McpRow { name: string; source: string; type: string | null; status: McpStatus; calls: number; errors: number; denied: number; statusError?: string; p50ms: number | null; sessions: number; lastUsed: number | null; statusAt: number | null; tools: { name: string; calls: number }[]; instructions?: string;
  /** the latest sessions where it failed to start (newest first, at most 5, one per session); project = the folder name only */
  failures?: McpFailure[] }
export interface McpFailure { sessionId: string; project: string | null; at: number; error: string | null }
/** timedOut = failed runs that hit the timeout; exitCode = the last non-zero exit; command = the last failing command (redacted, home → ~) */
export interface HookRow { name: string; n: number; fail: number; avgMs: number; timedOut?: number; timeoutMs?: number; exitCode?: number; command?: string }
/** a hook command for display: secrets redacted, the home folder as ~, at most 120 characters */
export function hookCommand(c: unknown): string | undefined {
  if (typeof c !== 'string' || !c.trim()) return undefined;
  const s = redact(c.trim().slice(0, 400)).replace(/(^|[\s'"=])\/(?:Users|home)\/[^/\s'"]+(?=\/)/g, '$1~');
  return s.length > 120 ? s.slice(0, 119) + '…' : s;
}
export interface ToolkitReport {
  mcp: McpRow[]; skillsUsed: { name: string; n: number; sessions: number; last: number }[]; skillsAvailable: string[];
  plugins: { name: string; version: string | null; enabled: boolean; /** ms, from installed_plugins.json */ installedAt?: number }[]; hooks: HookRow[];
  /** hook events set in ~/.claude/settings.json (event names only) — transcripts record only some of their runs */
  hooksConfigured: string[];
  /** hook handlers of yours in ~/.claude/settings.json: Agent Monitor's own hook and statusline helper left out */
  hooksOwn: number;
  /** skills you wrote: folders in ~/.claude/skills with a SKILL.md (synced ones are your organisation's) */
  skillsOwn: string[];
  agentTypes: string[]; effort: [string, number][]; speed: [string, number][];
  skillInfo: Record<string, string>;
}

/** Claude Code writes these lists either as JSON arrays or as python-style strings ("['a', 'b']"). */
export function parseList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? x : x?.name)).filter(Boolean);
  if (typeof v !== 'string') return [];
  const m = v.match(/'([^']*)'|"([^"]*)"/g);
  return m ? m.map(x => x.slice(1, -1)) : [];
}
/** failedMcpServers: names, or { name, errorCode, error } objects — as JSON or as a python-style string. */
export function failedList(v: unknown): { name: string; error: string | null }[] {
  const err = (code: unknown, e: unknown) => { const t = [code, e].filter(x => typeof x === 'string' && x).join(': '); return t ? redact(t).replace(/\s+/g, ' ').slice(0, 300) : null; };
  if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? { name: x, error: null } : { name: String(x?.name ?? ''), error: err(x?.errorCode, x?.error) })).filter(x => x.name);
  if (typeof v !== 'string') return [];
  if (/\{\s*['"]name['"]/.test(v)) return [...v.matchAll(/\{([^{}]*)\}/g)].map(([, body]) => {
    const f = (k: string) => new RegExp(`['"]${k}['"]\\s*:\\s*(?:'([^']*)'|"([^"]*)")`).exec(body); const g = (k: string) => { const m = f(k); return m ? m[1] ?? m[2] : undefined; };
    return { name: g('name') ?? '', error: err(g('errorCode'), g('error')) };
  }).filter(x => x.name);
  return parseList(v).map(name => ({ name, error: null }));
}
const textOf = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => (typeof x?.text === 'string' ? x.text : '')).join(' ') : '');
/** a tool call stopped by a permission rule, auto mode or by you — not a server failure */
const isDenial = (line: any, c: any) => line.permissionDecision?.decision === 'reject' || !!line.toolDenialKind
  || /^Permission to use \S+ has been denied|doesn't want to proceed with this tool use|^User rejected/.test(textOf(c.content).trim());
export const normServer = (n: string) => n.replace(/^claude\.ai /, 'claude_ai_').replace(/^plugin:/, 'plugin_').replace(/[: ]/g, '_');

const DAY = 86_400_000;
const MAX_FAILURES = 5;
const ST_ORDER: Record<McpStatus, number> = { connected: 0, failed: 1, 'needs auth': 2, pending: 3, disconnected: 4, configured: 5, available: 6 };

export async function scanToolkit(o: { claudeDir: string; claudeJson: string; days: number; now: number }): Promise<ToolkitReport> {
  const cutoff = o.now - o.days * DAY;
  const mcp = new Map<string, { calls: number; errors: number; denied: number; lat: number[]; sessions: Set<string>; last: number | null; status?: McpStatus; statusAt: number | null; everConnected?: boolean; mention: number; failDir?: string; error?: string | null; fails: Map<string, McpFailure> }>();
  const m = (k: string) => mcp.get(k) ?? mcp.set(k, { calls: 0, errors: 0, denied: 0, lat: [], sessions: new Set(), last: null, statusAt: null, mention: 0, fails: new Map() }).get(k)!;
  // the latest session start per project folder: a failure that later starts there no longer report is stale
  const startAt = new Map<string, number>();
  // each session's own latest status of each server: one session can fail (an old token) while another works
  const bySess = new Map<string, Map<string, { st: McpStatus; ts: number }>>();
  let curSid = '';
  const setStatus = (k: string, st: McpStatus, ts: number) => {
    if (curSid && (st === 'connected' || st === 'failed')) { const ss = bySess.get(k) ?? bySess.set(k, new Map()).get(k)!; const prev = ss.get(curSid); if (!prev || ts >= prev.ts) ss.set(curSid, { st, ts }); }
    // 'pending' is only a start-up state: it never replaces a status a session actually reached
    const e = m(k); e.mention = Math.max(e.mention, ts); if (st === 'connected') e.everConnected = true; if (st === 'pending' && e.status && e.status !== 'pending') return; if (e.statusAt === null || ts >= e.statusAt || e.status === 'pending') { e.status = st; e.statusAt = ts; } };
  const skills = new Map<string, { n: number; sessions: Set<string>; last: number }>();
  const avail = new Set<string>(), agents = new Set<string>();
  const hooks = new Map<string, { n: number; fail: number; ms: number; timedOut: number; timeoutMs?: number; exitCode?: number; command?: string }>();
  const effort = new Map<string, number>(), speed = new Map<string, number>(), reqSeen = new Set<string>();
  const tools = new Map<string, Map<string, number>>();
  const toolOf = (srv: string) => tools.get(srv) ?? tools.set(srv, new Map()).get(srv)!;
  const instr = new Map<string, string>();
  const skillInfo: Record<string, string> = {};
  // a resumed or forked session starts with a copy of the old lines (same uuid, same tool_use ids): count each once
  const seenTool = new Set<string>(), seenLine = new Set<string>();
  const firstTime = (id: unknown) => { if (typeof id !== 'string' || !id) return true; if (seenLine.has(id)) return false; seenLine.add(id); return true; };
  // skills you typed as /name (a <command-name> line, not a Skill tool call); only names in the skill list count
  const typed = new Map<string, { n: number; sessions: Set<string>; last: number }>();

  const files: { f: string; sid: string; dir: string; sub: boolean }[] = [];
  const projects = path.join(o.claudeDir, 'projects');
  for (const d of await fs.readdir(projects).catch(() => [] as string[])) {
    const pdir = path.join(projects, d);
    for (const e of await fs.readdir(pdir).catch(() => [] as string[])) {
      if (e.endsWith('.jsonl')) files.push({ f: path.join(pdir, e), sid: e.slice(0, -6), dir: d, sub: false });
      else for (const s of await fs.readdir(path.join(pdir, e, 'subagents')).catch(() => [] as string[])) if (s.endsWith('.jsonl')) files.push({ f: path.join(pdir, e, 'subagents', s), sid: e, dir: d, sub: true });
    }
  }
  // oldest first: when a continuation repeats an old call, the call stays with the session that made it
  const dated: (typeof files[number] & { mt: number })[] = [];
  for (const x of files) { try { const mt = (await fs.stat(x.f)).mtimeMs; if (mt >= cutoff) dated.push({ ...x, mt }); } catch { /* gone */ } }
  dated.sort((a, b) => a.mt - b.mt);
  for (const { f, sid, dir, sub } of dated) {
    let started = sub, cwd: string | null = null;
    curSid = sid;
    const pending = new Map<string, { srv: string; ts: number }>();
    const rl = readline.createInterface({ input: fss.createReadStream(f, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('"attachment"') && !line.includes('tool_use') && !line.includes('tool_result') && !line.includes('"effort"') && !line.includes('"speed"') && !line.includes('<command-name>')) continue;
      let d: any; try { d = JSON.parse(line); } catch { continue; }
      if (!d || typeof d !== 'object') continue;
      if (typeof d.cwd === 'string' && d.cwd) cwd = d.cwd;
      const ts = Date.parse(d.timestamp ?? '') || 0;
      if (ts && ts < cutoff) continue;
      const a = d.type === 'attachment' ? d.attachment ?? {} : null;
      if (a) {
        // a copied line (resume / fork) still tells the status, but its runs and failures belong to the session that wrote it first
        const fresh = firstTime(d.uuid);
        if (a.type === 'mcp_instructions_delta') for (const b of parseList(a.addedBlocks)) {
          const lines = b.split(/\\n|\n/); const h = lines[0].replace(/^#+\s*/, '').trim();
          if (h) instr.set(normServer(h), lines.slice(1).join(' ').replace(/\s+/g, ' ').trim().slice(0, 2000));
        }
        if (a.type === 'skill_listing' && typeof a.content === 'string') for (const line of a.content.split(/\\n|\n/)) {
          const m = /^-\s+(.+?):\s(.+)$/.exec(line.trim()); if (m) skillInfo[m[1].replace(/\s+\([^)]*\)$/, '')] = clipWords(m[2], 300);
        }
        if (a.type === 'mcp_instructions_delta') { parseList(a.addedNames).forEach(n => setStatus(normServer(n), 'connected', ts)); parseList(a.removedNames).forEach(n => setStatus(normServer(n), 'disconnected', ts)); }
        if (a.type === 'deferred_tools_delta' || a.type === 'deferred_tools_record') {
          const bySrv = new Map<string, Set<string>>();
          for (const n of [...parseList(a.addedNames), ...parseList(a.surfacedNames)]) if (n.startsWith('mcp__')) { const [, srv, tool] = n.split('__'); (bySrv.get(srv) ?? bySrv.set(srv, new Set()).get(srv)!).add(tool); if (tool !== 'authenticate' && tool !== 'complete_authentication' && !toolOf(srv).has(tool)) toolOf(srv).set(tool, 0); }
          for (const [srv, tools] of bySrv) setStatus(srv, [...tools].every(t => t === 'authenticate' || t === 'complete_authentication') ? 'needs auth' : 'connected', ts);
          if (a.type === 'deferred_tools_delta' && !started) { started = true; if ('failedMcpServers' in a) startAt.set(dir, Math.max(startAt.get(dir) ?? 0, ts)); }
          for (const x of failedList(a.failedMcpServers)) {
            const k = normServer(x.name); setStatus(k, 'failed', ts); const e = m(k); if (e.status === 'failed' && e.statusAt === ts) { e.failDir = dir; e.error = x.error; }
            const prev = e.fails.get(sid); if (fresh && (!prev || ts >= prev.at)) e.fails.set(sid, { sessionId: sid, project: cwd ? cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || null : null, at: ts, error: x.error });
          }
          parseList(a.pendingMcpServers).forEach(n => setStatus(normServer(n), 'pending', ts));
        }
        if (a.type === 'skill_listing') parseList(a.names).forEach(n => avail.add(n));
        if (a.type === 'agent_listing_delta') parseList(a.addedTypes).forEach(n => agents.add(n));
        // a run has an exit code or a duration (success / error / blocking / cancelled); hook_additional_context and
        // hook_system_message are what a hook said, not runs
        if (typeof a.type === 'string' && a.type.startsWith('hook_') && (a.exitCode !== undefined || a.durationMs !== undefined || /error|cancel|block/.test(a.type)) && fresh) {
          const h = hooks.get(a.hookName ?? '?') ?? { n: 0, fail: 0, ms: 0, timedOut: 0 };
          h.n++; h.ms += Number(a.durationMs ?? 0);
          if (a.type !== 'hook_success' || Number(a.exitCode ?? 0) !== 0) {
            h.fail++;
            if (a.timedOut === true) { h.timedOut++; if (Number(a.timeoutMs) > 0) h.timeoutMs = Number(a.timeoutMs); }
            else if (Number(a.exitCode ?? 0) !== 0) h.exitCode = Number(a.exitCode);
            h.command = hookCommand(a.command) ?? h.command;
          }
          hooks.set(a.hookName ?? '?', h);
        }
        continue;
      }
      if (d.type === 'assistant') {
        // one API request is written as several lines: count it once
        const rk = `${d.message?.id ?? ''}:${d.requestId ?? ''}`;
        if (rk === ':' || !reqSeen.has(rk)) {
          if (rk !== ':') reqSeen.add(rk);
          if (d.effort) effort.set(d.effort, (effort.get(d.effort) ?? 0) + 1);
          const sp = d.message?.usage?.speed; if (sp) speed.set(sp, (speed.get(sp) ?? 0) + 1);
        }
        for (const c of d.message?.content ?? []) {
          if (c?.type !== 'tool_use') continue;
          if (typeof c.id === 'string' && c.id) { if (seenTool.has(c.id)) continue; seenTool.add(c.id); }
          if (c.name === 'Skill' && c.input?.skill) { const s = skills.get(c.input.skill) ?? { n: 0, sessions: new Set(), last: 0 }; s.n++; s.sessions.add(sid); s.last = Math.max(s.last, ts); skills.set(c.input.skill, s); }
          if (typeof c.name === 'string' && c.name.startsWith('mcp__')) { const [, srv, tname] = c.name.split('__'); if (tname) toolOf(srv).set(tname, (toolOf(srv).get(tname) ?? 0) + 1); const e = m(srv); e.calls++; e.sessions.add(sid); e.last = Math.max(e.last ?? 0, ts); pending.set(c.id, { srv, ts }); }
        }
      }
      if (d.type === 'user' && line.includes('<command-name>') && firstTime(d.uuid)) {
        const cm = /<command-name>\/?([^<\s]+)<\/command-name>/.exec(textOf(d.message?.content));
        if (cm) { const s = typed.get(cm[1]) ?? { n: 0, sessions: new Set(), last: 0 }; s.n++; s.sessions.add(sid); s.last = Math.max(s.last, ts); typed.set(cm[1], s); }
      }
      if (d.type === 'user' && Array.isArray(d.message?.content)) {
        for (const c of d.message.content) {
          if (c?.type !== 'tool_result' || !pending.has(c.tool_use_id)) continue;
          const p = pending.get(c.tool_use_id)!; pending.delete(c.tool_use_id);
          const e = m(p.srv);
          if (isDenial(d, c)) { e.denied++; continue; }
          if (c.is_error) e.errors++;
          // a call that waited for you to click Allow measures you, not the server
          if (ts && p.ts && !/^user/.test(String(d.permissionDecision?.source ?? ''))) e.lat.push(ts - p.ts);
        }
      }
    }
  }

  // configured servers (names + transport only) and needs-auth notices
  const cfg = new Map<string, { source: string; type: string | null }>();
  let needsAuth: string[] = [];
  try {
    const j: any = readClaudeJson(o.claudeJson);
    if (!j) throw new Error('no claude.json');
    for (const [k, v] of Object.entries<any>(j.mcpServers ?? {})) cfg.set(k, { source: 'user', type: v?.type ?? (v?.command ? 'stdio' : null) });
    for (const [p, pv] of Object.entries<any>(j.projects ?? {})) for (const [k, v] of Object.entries<any>(pv?.mcpServers ?? {})) if (!cfg.has(k)) cfg.set(k, { source: `project:${p.replace(/\/+$/, '').split('/').pop()}`, type: v?.type ?? (v?.command ? 'stdio' : null) });
    needsAuth = parseList(j.mcpNeedsAuthNoticed).map(normServer);
  } catch { /* no claude.json */ }
  curSid = '';
  // the newest record says failed, but another session reached it within the two hours before: it works there (the failing
  // sessions stay listed under failures)
  for (const [k, e] of mcp) if (e.status === 'failed' && e.statusAt !== null) {
    for (const v of bySess.get(k)?.values() ?? []) if (v.st === 'connected' && v.ts >= e.statusAt - 2 * 3_600_000) { e.status = 'connected'; break; }
  }
  for (const n of needsAuth) { const e = m(n); if (e.status !== 'connected') { e.status = 'needs auth'; } }
  for (const k of cfg.keys()) m(k);
  for (const e of mcp.values()) if (e.status === 'failed' && e.failDir !== undefined && (startAt.get(e.failDir) ?? 0) > e.mention) e.status = 'configured';

  const rows: McpRow[] = [...mcp.entries()].map(([name, e]) => {
    const c = cfg.get(name);
    const lat = e.lat.slice().sort((a, b) => a - b);
    const source = c?.source ?? (name.startsWith('claude_ai_') ? 'claude.ai connector' : name.startsWith('plugin_') ? 'plugin' : ['claude-in-chrome', 'easel', 'ide'].includes(name) ? 'built-in' : 'unknown');
    const status: McpStatus = e.status === 'needs auth' && !e.everConnected && !e.calls ? 'available' : e.status ?? (e.calls ? 'connected' : 'configured');
    return { name, source, type: c?.type ?? (name.startsWith('claude_ai_') ? 'http' : null), status, calls: e.calls, errors: e.errors, denied: e.denied,
      // the start-up error only while it still explains the status (not once the server connected again)
      ...(e.error && (status === 'failed' || status === 'configured') ? { statusError: e.error } : {}),
      p50ms: lat.length ? lat[Math.floor(lat.length / 2)] : null, sessions: e.sessions.size, lastUsed: e.last, statusAt: e.statusAt,
      tools: [...(tools.get(name) ?? new Map()).entries()].map(([n, c]) => ({ name: n, calls: c })).sort((x, y) => y.calls - x.calls),
      ...(instr.get(name) ? { instructions: instr.get(name) } : {}),
      ...(e.fails.size ? { failures: [...e.fails.values()].sort((x, y) => y.at - x.at).slice(0, MAX_FAILURES) } : {}) };
  }).sort((a, b) => ST_ORDER[a.status] - ST_ORDER[b.status] || b.calls - a.calls || a.name.localeCompare(b.name));

  // settings.json: only enabledPlugins (name → on/off) and the names of hook events — never commands, env or permissions
  let enabled: Record<string, boolean> = {}, hooksConfigured: string[] = [], hooksOwn = 0;
  try {
    const s = JSON.parse(await fs.readFile(path.join(o.claudeDir, 'settings.json'), 'utf8'));
    if (s?.enabledPlugins && typeof s.enabledPlugins === 'object') for (const [k, v] of Object.entries(s.enabledPlugins)) enabled[k] = v !== false;
    if (s?.hooks && typeof s.hooks === 'object') {
      hooksConfigured = Object.keys(s.hooks).sort();
      // count handlers, not event names; the command is only tested for Agent Monitor's own scripts, never kept
      for (const groups of Object.values<any>(s.hooks)) for (const g of Array.isArray(groups) ? groups : []) for (const hk of Array.isArray(g?.hooks) ? g.hooks : [])
        if (!(typeof hk?.command === 'string' && /agents-view-(hook|statusline)/.test(hk.command))) hooksOwn++;
    }
  } catch { /* none */ }
  const plugins: ToolkitReport['plugins'] = [];
  try {
    const ip = JSON.parse(await fs.readFile(path.join(o.claudeDir, 'plugins', 'installed_plugins.json'), 'utf8'));
    for (const [name, v] of Object.entries<any>(ip.plugins ?? ip)) { const rec = Array.isArray(v) ? v[0] : v, at = Date.parse(rec?.installedAt ?? ''); plugins.push({ name, version: rec?.version ?? null, enabled: enabled[name] !== false, ...(Number.isFinite(at) ? { installedAt: at } : {}) }); }
  } catch { /* none */ }
  // plugins synced from your claude.ai organisation: plugins/synced/<org>/<dir>/.claude-plugin/plugin.json
  const synced = path.join(o.claudeDir, 'plugins', 'synced');
  for (const org of (await fs.readdir(synced).catch(() => [] as string[])).sort()) for (const dir of (await fs.readdir(path.join(synced, org)).catch(() => [] as string[])).sort()) {
    try {
      const pj = JSON.parse(await fs.readFile(path.join(synced, org, dir, '.claude-plugin', 'plugin.json'), 'utf8'));
      if (typeof pj?.name !== 'string') continue;
      const name = `${pj.name}@synced`;
      if (!plugins.some(p => p.name === name)) plugins.push({ name, version: typeof pj.version === 'string' ? pj.version : null, enabled: (enabled[name] ?? enabled[`${dir}@synced`]) !== false });
    } catch { /* not a plugin */ }
  }
  plugins.sort((a, b) => Number(b.enabled) - Number(a.enabled));

  const skillsOwn: string[] = [];
  for (const d of (await fs.readdir(path.join(o.claudeDir, 'skills')).catch(() => [] as string[])).sort())
    if (d !== 'synced' && !d.startsWith('.') && await fs.access(path.join(o.claudeDir, 'skills', d, 'SKILL.md')).then(() => true, () => false)) skillsOwn.push(d);
  for (const [name, t] of typed) {
    if (!avail.has(name)) continue;
    const s = skills.get(name) ?? { n: 0, sessions: new Set<string>(), last: 0 };
    s.n += t.n; t.sessions.forEach(x => s.sessions.add(x)); s.last = Math.max(s.last, t.last); skills.set(name, s);
  }
  return {
    mcp: rows,
    skillsUsed: [...skills.entries()].map(([name, s]) => ({ name, n: s.n, sessions: s.sessions.size, last: s.last })).sort((a, b) => b.n - a.n),
    skillsAvailable: [...avail].sort(), plugins, hooksConfigured, hooksOwn, skillsOwn,
    hooks: [...hooks.entries()].map(([name, h]): HookRow => ({ name, n: h.n, fail: h.fail, avgMs: Math.round(h.ms / Math.max(1, h.n)),
      ...(h.timedOut ? { timedOut: h.timedOut } : {}), ...(h.timeoutMs ? { timeoutMs: h.timeoutMs } : {}),
      ...(h.exitCode !== undefined ? { exitCode: h.exitCode } : {}), ...(h.command ? { command: h.command } : {}) })).sort((a, b) => b.n - a.n),
    skillInfo,
    agentTypes: [...agents].sort(), effort: [...effort.entries()].sort((a, b) => b[1] - a[1]), speed: [...speed.entries()].sort((a, b) => b[1] - a[1]),
  };
}

/** at most `n` characters, cut at a word, with "…" when something was left out */
export function clipWords(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n), sp = cut.lastIndexOf(' ');
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}
