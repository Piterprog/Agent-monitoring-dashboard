import { readWorkflowRun, RUN_ID, type WorkflowRunInfo } from './workflows.js';
import { EventEmitter } from 'node:events';
import fss from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MAIN, type AvEvent, type Source, type UsageRec } from '@av/shared';
import type { Config } from '../config.js';
import type { Repo } from '../db/repo.js';
import { readNewLines } from './tail.js';
import { parseLine, PERM_MODES, type ParsedLine, agentStops } from './transcript.js';
import { IngestCounters, provideIngestStatus, type IndexProgress, type IngestStatus } from './ingestStats.js';
import { readRegistry, type SessionRegistryEntry } from './registry.js';
import { readSubagentMeta } from './subagentMeta.js';
import { costUsd, loadPrices, type PriceTable } from './pricing.js';
import { redact, truncate } from './redact.js';
import type { FileCall, FileResult } from './fileChanges.js';

export interface SessionMeta { id: string; name: string; cwd: string; branch: string; source: Source; startedAt: number; lastEventAt: number;
  /** startedAt comes only from housekeeping lines (hooks, /resume stub): the first real exchange replaces it */
  startedProvisional?: boolean; customName?: boolean; permissionMode?: string; continuesFrom?: string }
export interface AgentMeta { id: string; parentId: string | null; type: string; description: string; task: string; startedAt: number; endedAt?: number; finished: boolean;
  /** an agent of a Workflow run: the run's id and the agent's phase title */
  workflowRun?: string; workflowPhase?: string }

interface SessAcc { from?: string; perm?: string; title?: string; custom?: { name: string; ts: number }; cwd?: string; cwdFromStart?: boolean; subCwd?: string; branch?: string; source?: Source; first?: number; firstConv?: number; last?: number }
/** `end`: the latest hand-back of a sub-agent (the result of its SubagentHandback call) — a sub-agent resumed by
 *  SendMessage ends again, later; `handbacks`: its hand-back call ids still waiting for their result */
interface AgentAcc { first?: number; last?: number; task?: string; end?: number; handbacks?: Set<string> }
interface FileStat { size: number; mtimeMs: number }
interface PlannedFile { file: string; sessionId: string; agentId: string; st: FileStat; off: { offset: number; size: number } | null; bytes: number }
type Planned = PlannedFile | { meta: string; sessionId: string; run?: string } | { runDir: string; sessionId: string; runId: string };
interface Batch { events: AvEvent[]; usage: UsageRec[]; fileCalls: FileCall[]; fileResults: FileResult[]; offsets: Map<string, { offset: number; size: number; stat: FileStat }>; touched: Set<string>; bytes: number }

/** commit what was read every ~32 MB or 20k events: memory stays flat and the first index shows up while it runs */
const BATCH_BYTES = 32 * 1024 * 1024;
const BATCH_EVENTS = 20_000;
/** a later scan with this much to read also reports progress (e.g. a long-closed laptop catching up) */
const TRACK_BYTES = 64 * 1024 * 1024;
const cell = (v: unknown) => v === undefined || v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean';
/** never hand SQLite a value it cannot bind (one bad line must not block every later scan) */
const bindable = (e: AvEvent) => typeof e.id === 'string' && typeof e.ts === 'number' && Number.isFinite(e.ts) && cell(e.tool) && cell(e.target);

const DAY = 86_400_000;
/** Bump when transcript.ts extracts something new: every transcript is then read again once (2: tool results, journal fields; 3: start = first real exchange; 4: lines of created files; 5: re-parsed events update stored ones; 6: full sub-agent tasks; 7: compactions; 8: file changes with diffs). */
export const PARSER_VERSION = 30; // 30: commands Claude Code ran itself (/resume, /model, /context) are command events // 29: a message typed while Claude works (queued_command attachment) is a prompt // 28: pull requests a command made or printed (prs) // 27: a Workflow call named by its workflow (not its script or path); newer tools by a name-like field // 26: a step's output redacted before it is cut (no secret fragments); a quoted -p'password' masked // 25: an emptied task list kept; secrets in URL queries (sig, code, key, tokens) and Google API keys redacted // 24: task lists (TodoWrite), task status (TaskUpdate) and plans (ExitPlanMode), for the chat side panel // 23: PGP key blocks, JWTs, --password VALUE and *_PAT variables redacted // 22: private keys (PEM blocks, private_key) redacted in the longer commands // 21: a Bash command kept whole (4000, was 300) // 20: API errors shown as a reply are marked (narration, tool ApiError) // 19: what a slash command printed (command_output), for the chat // 18: thinking text and what each step printed (output), for the chat; a quoted `-p` is no longer masked // 17: slash commands you typed (name only), for the Library's habits // 16: scheduled jobs (CronCreate, /loop) and their runs // 15: a long prompt's whole text (snippet) for the journal chat // 14: each request's reasoning effort // 13: <pasted_content> wrappers dropped from prompts // 12: a session keeps the folder it started in // 11: turn durations and recaps // 10: agents stopped with TaskStop (task notification) end at once // 9: folder and branch only from the main conversation (sub-agent worktrees)

export class Ingester extends EventEmitter {
  private prices: PriceTable;
  private now: () => number;
  private stats = new Map<string, FileStat>();
  /** files outside the retention window with nothing read yet: re-stat at most once a minute */
  private cold = new Map<string, number>();
  /** sessions whose transcript was searched once for an earlier rename (after a restart) */
  private renameChecked = new Set<string>();
  private sessionFile = new Map<string, string>();
  private sess = new Map<string, SessAcc>();
  private agents = new Map<string, AgentAcc>(); // key sessionId/agentId
  private emittedAgent = new Map<string, string>();
  private doneEmitted = new Set<string>();
  private registry = new Map<string, SessionRegistryEntry>();
  private spawnOwner = new Map<string, string>(); // `${sessionId}/${toolUseId}` → agentId
  private timer?: NodeJS.Timeout;
  private running = false;
  private counters = new IngestCounters();
  private index: IndexProgress = { running: false, done: 0, total: 0, bytesDone: 0, bytesTotal: 0 };
  private firstScanDone = false;
  private batchBytes: number;

  constructor(private cfg: Config, private repo: Repo, opts: { prices?: PriceTable; now?: () => number; batchBytes?: number } = {}) {
    super();
    this.prices = opts.prices ?? loadPrices(cfg.claudeJson);
    this.now = opts.now ?? Date.now;
    this.batchBytes = opts.batchBytes ?? BATCH_BYTES;
  }

  async start(): Promise<void> {
    provideIngestStatus(() => this.status());
    await this.scanOnce();
    this.timer = setInterval(() => { void this.scanOnce().catch(e => this.emit('error', e)); }, this.cfg.pollMs);
  }

  private parserChecked = false;
  stop(): void { if (this.timer) clearInterval(this.timer); }

  async scanOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try { await this.scan(); } finally { this.running = false; }
  }

  /** Line counts for /api/health and the first-index progress bar. */
  status(now = this.now()): IngestStatus { return { ingest: this.counters.summary(now), index: { ...this.index } }; }

  private async scan(): Promise<void> {
    if (!this.parserChecked) { this.parserChecked = true; this.repo.ensureParserVersion(PARSER_VERSION); }
    const now = this.now();
    const cutoff = now - this.repo.getSettings().retentionDays * DAY;

    const reg = await readRegistry(path.join(this.cfg.claudeDir, 'sessions'), now, this.cfg.staleAfterMs);
    this.registry = new Map(reg.map(r => [r.sessionId, r]));
    this.emit('registry', reg);

    const projects = path.join(this.cfg.claudeDir, 'projects');
    let dirs: string[] = [];
    try { dirs = await fs.readdir(projects); } catch { return; }

    // 1. list what changed (cheap: readdir + stat), so the first index can report files and bytes done / total
    const plan: Planned[] = [];
    for (const d of dirs) {
      const pdir = path.join(projects, d);
      let dirents: import('node:fs').Dirent[];
      try { dirents = await fs.readdir(pdir, { withFileTypes: true }); } catch { continue; }
      const entries = dirents.map(x => x.name);
      const subdirs = new Set(dirents.filter(x => x.isDirectory()).map(x => x.name));
      // session transcripts first so spawn owners exist before sub-agents are linked
      for (const e of entries.filter(x => x.endsWith('.jsonl'))) {
        const sid = e.slice(0, -6);
        this.sessionFile.set(sid, path.join(pdir, e));
        const p = await this.planFile(path.join(pdir, e), sid, MAIN, cutoff);
        if (p) plan.push(p);
      }
      for (const e of entries) {
        if (!subdirs.has(e)) continue;
        const sub = path.join(pdir, e, 'subagents');
        let subs: string[];
        try { subs = await fs.readdir(sub); } catch { continue; }
        const sid = e;
        for (const f of subs.filter(x => x.endsWith('.jsonl'))) {
          const aid = f.replace(/^agent-/, '').replace(/\.jsonl$/, '');
          const p = await this.planFile(path.join(sub, f), sid, aid, cutoff);
          if (p) plan.push(p);
        }
        for (const f of subs.filter(x => x.endsWith('.meta.json'))) plan.push({ meta: path.join(sub, f), sessionId: sid });
        // Workflow runs: one folder per run, its agents read like sub-agents (the run first, so their end is known)
        if (!subs.includes('workflows')) continue;
        let runs: import('node:fs').Dirent[] = [];
        try { runs = (await fs.readdir(path.join(sub, 'workflows'), { withFileTypes: true })).filter(d => d.isDirectory() && RUN_ID.test(d.name)); } catch { continue; }
        for (const r of runs) {
          const rdir = path.join(sub, 'workflows', r.name);
          let files: string[];
          try { files = await fs.readdir(rdir); } catch { continue; }
          for (const f of files.filter(x => /^agent-[A-Za-z0-9_-]{1,64}\.jsonl$/.test(x))) {
            const p = await this.planFile(path.join(rdir, f), sid, f.slice(6, -6), cutoff);
            if (p) plan.push(p);
          }
          plan.push({ runDir: path.join(pdir, e), sessionId: sid, runId: r.name });
          for (const f of files.filter(x => x.endsWith('.meta.json'))) plan.push({ meta: path.join(rdir, f), sessionId: sid, run: r.name });
        }
      }
    }

    const files = plan.filter((p): p is PlannedFile => 'file' in p);
    const bytesTotal = files.reduce((t, p) => t + p.bytes, 0);
    // the first scan (fresh DB, re-index after a parser change) or a big backlog: show progress
    const tracked = files.length > 0 && (!this.firstScanDone || bytesTotal >= TRACK_BYTES);
    this.firstScanDone = true;
    if (tracked) { this.index = { running: true, done: 0, total: files.length, bytesDone: 0, bytesTotal }; this.emit('progress'); }

    // 2. read, committing in batches (offsets in the same transaction as the data of their files)
    const buf: Batch = { events: [], usage: [], fileCalls: [], fileResults: [], offsets: new Map(), touched: new Set(), bytes: 0 };
    try {
      for (const p of plan) {
        if ('runDir' in p) { await this.ingestRun(p.runDir, p.sessionId, p.runId); continue; }
        if ('meta' in p) { await this.ingestMeta(p.meta, p.sessionId, buf.events, p.run); continue; }
        const ne = buf.events.length, nu = buf.usage.length, nf = buf.fileCalls.length, nr = buf.fileResults.length;
        try {
          if (await this.ingestFile(p, cutoff, buf)) buf.touched.add(p.sessionId);
        } catch {
          // unreadable (permissions, a directory named *.jsonl, I/O error): skip it until it changes, never stop the scan
          buf.events.length = ne; buf.usage.length = nu; buf.fileCalls.length = nf; buf.fileResults.length = nr; buf.offsets.delete(p.file);
          this.counters.fileError(p.file);
          this.stats.set(p.file, p.st);
        }
        buf.bytes += p.bytes;
        if (tracked) { this.index.done++; this.index.bytesDone += p.bytes; }
        if (buf.bytes >= this.batchBytes || buf.events.length >= BATCH_EVENTS) this.commit(buf, false);
        if (tracked) this.emit('progress');
      }
      this.commit(buf, true);
    } finally {
      // a failed commit ends this index run too (the next scan re-reads what was not committed)
      if (tracked) { this.index.running = false; this.emit('progress'); }
    }
  }

  /** read a session's transcript files again on the next scan (an archive undone: its journal was dropped) */
  reread(sessionId: string): void {
    for (const f of [...this.stats.keys(), ...this.cold.keys()]) {
      if (f.endsWith(`/${sessionId}.jsonl`) || f.includes(`/${sessionId}/`)) { this.stats.delete(f); this.cold.delete(f); }
    }
  }

  private async planFile(file: string, sessionId: string, agentId: string, cutoff: number): Promise<PlannedFile | null> {
    const coldAt = this.cold.get(file);
    if (coldAt !== undefined && this.now() - coldAt < 60_000) return null;
    let st: FileStat;
    try { const s = await fs.stat(file); st = { size: s.size, mtimeMs: s.mtimeMs }; } catch { return null; }
    const prevStat = this.stats.get(file);
    if (prevStat && prevStat.size === st.size && prevStat.mtimeMs === st.mtimeMs) return null;
    const off = this.repo.getOffset(file);
    if (!off && st.mtimeMs < cutoff) { this.cold.set(file, this.now()); return null; } // backfill: untouched since before retention window
    this.cold.delete(file);
    const from = off && off.offset <= st.size ? off.offset : 0;
    return { file, sessionId, agentId, st, off, bytes: st.size - from };
  }

  /** Writes what was read so far in one transaction; `final` also applies renames of open sessions found before we ran. */
  private commit(b: Batch, final: boolean): void {
    let insertedUsage: UsageRec[] = [];
    let insertedEvents: AvEvent[] = [];
    const offsets = b.offsets;
    // one transaction: if anything fails, offsets don't advance and the lines are re-read next scan
    this.repo.transaction(() => {
      if (final) this.applyEarlierRenames();
      if (b.events.length) insertedEvents = this.repo.insertEvents(b.events.filter(bindable));
      insertedUsage = b.usage.length ? this.repo.insertUsage(b.usage) : [];
      this.repo.applyFileChanges(b.fileCalls, b.fileResults);
      for (const [f, o] of offsets) this.repo.setOffset(f, o.offset, o.size);
      // a background run (plugin helper, eval, test in a temp folder) keeps only its usage
      if (!this.repo.getSettings().showBackground) this.repo.hideBackground();
    });
    for (const [f, o] of offsets) this.stats.set(f, o.stat);
    for (const sid of b.touched) this.flushSession(sid);
    // a run seen for the first time has its session only now: hide it too, and send none of its lines to the browser
    if (!this.repo.getSettings().showBackground) {
      const hidden = new Set(this.repo.hideBackground());
      if (hidden.size) insertedEvents = insertedEvents.filter(e => !hidden.has(e.sessionId));
    }
    b.events = []; b.usage = []; b.fileCalls = []; b.fileResults = []; b.offsets = new Map(); b.touched = new Set(); b.bytes = 0;
    if (insertedEvents.length) this.emit('events', insertedEvents.sort((x, y) => x.ts - y.ts));
    if (insertedUsage.length) this.emit('usage', insertedUsage);
  }

  /** open sessions renamed before we were running: apply the name once */
  private applyEarlierRenames(): void {
    for (const sid of this.registry.keys()) {
      if (this.renameChecked.has(sid) || !this.sessionFile.has(sid)) continue;
      this.renameChecked.add(sid);
      const c = this.findRename(sid);
      const perm = this.findPermMode(sid);
      const from = this.findContinuesFrom(sid);
      if (!c && !perm && !from) continue;
      const acc = this.sess.get(sid) ?? {}; if (c) acc.custom = c; if (perm && !acc.perm) acc.perm = perm; if (from && !acc.from) acc.from = from; this.sess.set(sid, acc);
      const row = this.repo.listSessions({ limit: 5000 }, { fold: false }).find(x => x.id === sid);
      if (row) {
        const name = c?.name ?? row.name, permissionMode = perm ?? row.permissionMode, continuesFrom = row.continuesFrom ?? from;
        if (name !== row.name || permissionMode !== row.permissionMode || continuesFrom !== row.continuesFrom) this.repo.upsertSession({ ...row, name, ...(permissionMode ? { permissionMode } : {}), ...(continuesFrom ? { continuesFrom } : {}) });
        this.emit('session', { id: sid, name, cwd: row.cwd, branch: row.branch, source: row.source, startedAt: row.startedAt, lastEventAt: row.lastEventAt, ...(c ? { customName: true } : {}), ...(permissionMode ? { permissionMode } : {}), ...(continuesFrom ? { continuesFrom } : {}) } as SessionMeta);
      }
    }
  }

  /** returns true if new data was read */
  private async ingestFile(pl: PlannedFile, cutoff: number, b: Batch): Promise<boolean> {
    const { file, sessionId, agentId, st } = pl;
    let off = pl.off;
    // the whole transcript is read now: any rename in it is seen here, no separate search needed later
    if (agentId === MAIN && (!off || off.offset === 0)) this.renameChecked.add(sessionId);
    let any = false;
    const sk = sessionId;
    const ak = `${sessionId}/${agentId}`;
    const evs = b.events, usage = b.usage;
    const fc = this.counters.file(file, st.mtimeMs);
    // the main transcript read from its first line: its first folder is where the session started
    const fromStart = agentId === MAIN && (!off || off.offset === 0);
    do {
      const r = await readNewLines(file, off);
      off = { offset: r.offset, size: r.size };
      for (const line of r.lines) {
        fc.lines++;
        // a background agent stopped with TaskStop never marks itself finished: the parent's task notification says so
        if (agentId === MAIN) for (const st of agentStops(line)) { this.stops.set(`${sessionId}/${st.id}`, st.ts || this.now()); this.markAgentDirty(sessionId, st.id); }
        let p: ParsedLine;
        try { p = parseLine(line, { sessionId, agentId }); } catch { fc.skipped++; continue; }
        if (p.invalid) { fc.skipped++; continue; }
        if (p.unknownType) this.counters.unknown(fc, p.unknownType);
        const sa = this.sess.get(sk) ?? {};
        if (p.title && agentId === MAIN) sa.title = p.title;
        if (p.customTitle && agentId === MAIN && (!sa.custom || (p.ts ?? 0) >= sa.custom.ts)) sa.custom = { name: p.customTitle, ts: p.ts ?? 0 };
        // folder and branch come from the main conversation: a sub-agent may work in its own git worktree
        if (p.cwd && agentId === MAIN && !sa.cwd) { sa.cwd = p.cwd; if (fromStart) sa.cwdFromStart = true; }
        if (p.cwd && agentId !== MAIN && !sa.subCwd) sa.subCwd = p.cwd;
        if (p.branch && p.branch !== 'HEAD' && agentId === MAIN) sa.branch = p.branch;
        if (p.source && agentId === MAIN) sa.source = p.source;
        if (p.permissionMode && agentId === MAIN) sa.perm = p.permissionMode;
        if (p.continuesFrom && agentId === MAIN && !sa.from) sa.from = p.continuesFrom;
        // Claude Code's recap ("while you were away") is written minutes after the turn: no activity of the session
        const recapOnly = !p.usage && p.events.length > 0 && p.events.every(e => e.kind === 'recap');
        if (p.ts && p.ts >= cutoff && !recapOnly) {
          sa.first = Math.min(sa.first ?? p.ts, p.ts); sa.last = Math.max(sa.last ?? 0, p.ts);
          // a real exchange: a model reply or the user's own prompt (not hooks, system notes or a /resume stub)
          if (p.usage || p.events.some(e => e.kind === 'prompt')) sa.firstConv = Math.min(sa.firstConv ?? p.ts, p.ts);
        }
        this.sess.set(sk, sa);
        const aa = this.agents.get(ak) ?? {};
        if (p.ts) { aa.first = Math.min(aa.first ?? p.ts, p.ts); aa.last = Math.max(aa.last ?? 0, p.ts); }
        if (agentId !== MAIN && aa.task === undefined && p.userText) aa.task = truncate(redact(p.userText), 8000); // the whole brief: it is read and copied in the panel
        if (agentId !== MAIN) for (const e of p.events) {
          if (e.kind === 'tool_call' && e.tool === 'SubagentHandback' && e.callId) (aa.handbacks ??= new Set()).add(e.callId);
          else if (e.kind === 'tool_result' && e.callId && aa.handbacks?.delete(e.callId)) aa.end = Math.max(aa.end ?? 0, e.ts);
        }
        this.agents.set(ak, aa);
        if (p.ts !== undefined && p.ts < cutoff) continue;
        for (const e of p.events) if (e.kind === 'agent_spawn' && e.callId) this.spawnOwner.set(`${sessionId}/${e.callId}`, agentId);
        for (const e of p.events) evs.push(e);
        if (p.usage) usage.push({ ...p.usage, costUsd: costUsd(p.usage, this.prices) });
        if (p.fileCalls) for (const c of p.fileCalls) b.fileCalls.push(c);
        if (p.fileResults) for (const r of p.fileResults) b.fileResults.push(r);
        any = true;
      }
      if (r.lines.length === 0) break;
    } while (off.offset < off.size);
    // committed together with the parsed data (see commit())
    b.offsets.set(file, { ...off, stat: st });
    if (agentId !== MAIN && any) this.markAgentDirty(sessionId, agentId);
    return any;
  }

  private dirtyAgents = new Set<string>();
  private markAgentDirty(sessionId: string, agentId: string) { this.dirtyAgents.add(`${sessionId}/${agentId}`); }

  private metaStats = new Map<string, number>();
  /** `${session}/${agent}` → when a task notification said it was stopped */
  private stops = new Map<string, number>();

  /** `${session}/${run}` → what was last read of a Workflow run, and the signature of its files (re-read only when they change) */
  private runs = new Map<string, { sig: string; run: WorkflowRunInfo }>();
  private async ingestRun(sessionDir: string, sessionId: string, runId: string): Promise<void> {
    const key = `${sessionId}/${runId}`;
    const sigOf = async (f: string) => { try { const st = await fs.stat(f); return `${st.size}:${st.mtimeMs}`; } catch { return '-'; } };
    const sig = (await Promise.all([path.join(sessionDir, 'subagents', 'workflows', runId, 'journal.jsonl'), path.join(sessionDir, 'workflows', `${runId}.json`)].map(sigOf))).join('|');
    const had = this.runs.get(key);
    // a run with no script of its own (resumed from another run) takes the name of the Workflow call that started it
    const named = (r: WorkflowRunInfo) => { if (r.name !== r.id) return true; const n = this.repo.workflowCallName(sessionId, (r.startedAt ?? this.now()) + 5000); if (n && n !== 'workflow') { r.name = n; return true; } return false; };
    if (had?.sig === sig) { if (had.run.name === runId && named(had.run)) this.emit('workflow', sessionId, had.run); return; }
    const run = await readWorkflowRun(sessionDir, runId);
    if (!run) return;
    named(run);
    this.runs.set(key, { sig, run });
    for (const aid of Object.keys(run.agents)) this.dirtyAgents.add(`${sessionId}/${aid}`); // their end may have changed
    this.emit('workflow', sessionId, run);
  }

  private async ingestMeta(file: string, sessionId: string, evs: AvEvent[], runId?: string): Promise<void> {
    let mtime: number;
    try { mtime = (await fs.stat(file)).mtimeMs; } catch { return; }
    const agentId = path.basename(file).replace(/^agent-/, '').replace(/\.meta\.json$/, '');
    const key = `${sessionId}/${agentId}`;
    if (this.metaStats.get(file) === mtime && !this.dirtyAgents.has(key)) return;
    const meta = await readSubagentMeta(file);
    if (!meta) return;
    this.metaStats.set(file, mtime);
    this.dirtyAgents.delete(key);

    const acc = this.agents.get(key) ?? {};
    const existing = this.repo.getAgentRow(sessionId, agentId);
    if (!existing && acc.first === undefined) return; // outside retention / not read yet
    let parentId: string | null = MAIN;
    if (meta.toolUseId) parentId = this.spawnOwner.get(`${sessionId}/${meta.toolUseId}`) ?? this.repo.findCallOwner(sessionId, meta.toolUseId) ?? existing?.parentId ?? MAIN;
    const startedAt = Math.min(acc.first ?? Infinity, existing?.startedAt ?? Infinity);
    if (!Number.isFinite(startedAt)) return;
    // finished: when it first ended, moved to a later hand-back when it was resumed (SendMessage) and finished again
    // stopped (TaskStop): ended when the notification came; kept over a restart, when that line is not read again
    // a Workflow agent has no "finished" in its meta: it ends when the run's journal has its result, or when the run itself ended
    const run = runId ? this.runs.get(`${sessionId}/${runId}`)?.run : undefined;
    const wfDone = !!run && (run.agents[agentId]?.done || run.status !== 'running');
    const metaDone = meta.finished || wfDone;
    const stoppedAt = metaDone ? undefined : this.stops.get(key) ?? (existing?.endedAt || undefined); // the DB gives null for "not ended"
    const endedAt = metaDone ? Math.max(existing?.endedAt ?? acc.last ?? this.now(), acc.end ?? 0) : stoppedAt;
    const finished = metaDone || stoppedAt !== undefined;
    const phase = run?.agents[agentId]?.phase ?? meta.workflowPhase;
    const a: AgentMeta = { id: agentId, parentId, type: runId ? 'workflow' : meta.type, description: (runId && run?.agents[agentId]?.label) || meta.description, task: acc.task ?? existing?.task ?? '', startedAt, ...(endedAt ? { endedAt } : {}), finished,
      ...(runId ? { workflowRun: runId, ...(phase ? { workflowPhase: phase } : {}) } : {}) };
    this.repo.upsertAgent(sessionId, a);
    const sig = JSON.stringify(a);
    if (this.emittedAgent.get(key) !== sig) { this.emittedAgent.set(key, sig); this.emit('agent', sessionId, a); }
    // an agent a stopped run left behind ended without handing back: no "Done" for it
    const leftBehind = !!run && run.status !== 'running' && !run.agents[agentId]?.done && !meta.finished;
    if (finished && !leftBehind && !existing?.endedAt && !this.doneEmitted.has(key)) {
      this.doneEmitted.add(key);
      evs.push({ id: `${agentId}:done`, ts: endedAt!, sessionId, agentId, kind: 'agent_done', tool: 'Done', target: meta.description });
    } else if (finished) {
      this.doneEmitted.add(key);
    }
  }

  /** Last /rename in a transcript (only used once per session after a restart, when earlier lines were already ingested). */
  /** last permission mode in the newest part of the transcript (lines read before this feature existed) */
  private findPermMode(sid: string): string | undefined {
    const f = this.sessionFile.get(sid);
    if (!f) return undefined;
    try {
      const fd = fss.openSync(f, 'r'); const size = fss.fstatSync(fd).size; const n = Math.min(size, 512 * 1024);
      const buf = Buffer.alloc(n); fss.readSync(fd, buf, 0, n, size - n); fss.closeSync(fd);
      const lines = buf.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes('"permission-mode"')) continue;
        try { const m = JSON.parse(lines[i]).permissionMode; if (PERM_MODES.has(m)) return m; } catch { /* partial line */ }
      }
    } catch { /* unreadable */ }
    return undefined;
  }

  /** first session id the copied history came from (in the head of the transcript) */
  private findContinuesFrom(sid: string): string | undefined {
    const f = this.sessionFile.get(sid);
    if (!f) return undefined;
    try {
      const fd = fss.openSync(f, 'r'); const buf = Buffer.alloc(256 * 1024); const n = fss.readSync(fd, buf, 0, buf.length, 0); fss.closeSync(fd);
      const m = /"requestSessionId":"([\w-]{1,64})"/.exec(buf.toString('utf8', 0, n).split('\n').filter(l => !l.includes(`"requestSessionId":"${sid}"`)).join('\n'));
      return m?.[1];
    } catch { return undefined; }
  }

  private findRename(sid: string): { name: string; ts: number } | undefined {
    const f = this.sessionFile.get(sid);
    if (!f) return undefined;
    let found: { name: string; ts: number } | undefined;
    try {
      const text = fss.readFileSync(f, 'utf8');
      for (const line of text.split('\n')) {
        if (!line.includes('"custom-title"') && !line.includes('"agent-name"')) continue;
        try { const d = JSON.parse(line); const n = d.customTitle ?? d.agentName; if (typeof n === 'string' && n.trim()) found = { name: n.trim(), ts: Date.parse(d.timestamp ?? '') || 0 }; } catch { /* skip */ }
      }
    } catch { /* unreadable */ }
    return found;
  }

  private flushSession(sid: string): void {
    const a = this.sess.get(sid);
    if (!a || a.first === undefined) return;
    const reg = this.registry.get(sid);
    // only sub-agent lines read so far (e.g. after a restart): keep what the session already has
    // a session belongs to the folder it started in: a later cd (or a sub-agent's worktree) never moves it
    const stored = this.repo.sessionPlace(sid);
    const cwd = (a.cwdFromStart ? a.cwd : undefined) ?? (stored?.cwd || undefined) ?? a.cwd ?? reg?.cwd ?? a.subCwd ?? '';
    // name priority: the newest name the user chose (transcript rename or registry with nameSource 'user'), then AI title, then derived
    if (!a.custom && !this.renameChecked.has(sid)) { this.renameChecked.add(sid); const c = this.findRename(sid); if (c) a.custom = c; }
    const regUser = reg?.name && reg.nameSource === 'user' ? { name: reg.name, ts: reg.nameSince ?? 0 } : undefined;
    const chosen = [a.custom, regUser].filter(Boolean).sort((x, y) => y!.ts - x!.ts)[0];
    const m: SessionMeta = {
      id: sid, name: chosen?.name ?? a.title ?? (reg?.nameSource !== 'derived' ? reg?.name : undefined) ?? (path.basename(cwd) || sid.slice(0, 8)), cwd, branch: a.branch ?? stored?.branch ?? '',
      source: a.source ?? 'other', startedAt: a.firstConv ?? a.first, lastEventAt: a.last ?? a.first, ...(a.firstConv === undefined ? { startedProvisional: true } : {}), ...(chosen ? { customName: true } : {}),
      ...(a.perm ? { permissionMode: a.perm } : {}), ...(a.from ? { continuesFrom: a.from } : {}),
    };
    this.repo.upsertSession(m);
    this.emit('session', m);
  }
}
