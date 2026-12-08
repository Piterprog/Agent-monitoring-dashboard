import { useEffect, useMemo, useState } from 'react';
import type { FileChange, FileChangeKind, FileChangesResponse, FileSummary } from '@av/shared';
import { api } from '../api';
import { copyText } from '../clipboard';
import { agoShort, fmtWhen, shortPath } from '../format';
import '../styles/files.css';

type Get = <T>(url: string) => Promise<T>;

/** files listed before "Show all" */
const FILES_SHOWN = 50;
/** changes of one file shown per step */
const CHANGES_STEP = 20;
/** diff lines shown before "Show all lines" */
const LINES_SHOWN = 120;
const POLL_MS = 15_000;

export interface DiffRow { t: 'hunk' | 'add' | 'del' | 'ctx'; text: string; o?: number; n?: number }

/** A stored diff as rows: "@@ -a,b +c,d @@" headers number the lines after them; "@@ label @@" headers only label them. */
export function parseDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let o: number | undefined, n: number | undefined;
  for (const line of diff ? diff.split('\n') : []) {
    const num = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@$/.exec(line);
    if (num) { o = Number(num[1]); n = Number(num[2]); rows.push({ t: 'hunk', text: line }); continue; }
    const label = /^@@ (.*) @@$/.exec(line);
    if (label) { o = n = undefined; rows.push({ t: 'hunk', text: label[1]! }); continue; }
    const p = line[0];
    if (p === '+') rows.push({ t: 'add', text: line.slice(1), ...(n !== undefined ? { n: n++ } : {}) });
    else if (p === '-') rows.push({ t: 'del', text: line.slice(1), ...(o !== undefined ? { o: o++ } : {}) });
    else rows.push({ t: 'ctx', text: p === ' ' ? line.slice(1) : line, ...(o !== undefined ? { o: o++ } : {}), ...(n !== undefined ? { n: n++ } : {}) });
  }
  return rows;
}

const KIND: Record<FileChangeKind, string> = { edit: 'Edit', multiedit: 'MultiEdit', create: 'Created', overwrite: 'Overwritten', write: 'Write', notebook: 'Notebook cell' };
const STATUS: Record<FileChange['status'], string> = { ok: '', failed: 'Failed', denied: 'Denied', pending: 'Pending' };

const url = (sessionId: string, q: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => !!e[1])).toString();
  return `/api/sessions/${encodeURIComponent(sessionId)}/files${s ? `?${s}` : ''}`;
};
const split = (p: string) => { const s = shortPath(p); const i = s.lastIndexOf('/'); return i < 0 ? { dir: '', base: s } : { dir: s.slice(0, i + 1), base: s.slice(i + 1) }; };

/**
 * "Files changed (N)": what the agents of a session edited (Edit / MultiEdit / Write / NotebookEdit), one row per file,
 * each opening to its diffs in order. Collapsed by default, and every long list is cut, so a session with hundreds of edits stays fast.
 */
export function FileChanges({ sessionId, agentId, get = api.get as Get, defaultOpen = false, className = '' }: { sessionId: string; agentId?: string; get?: Get; defaultOpen?: boolean; className?: string }) {
  const [data, setData] = useState<FileChangesResponse | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [all, setAll] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    let on = true;
    setData(null); setExpanded(new Set()); setAll(false);
    // a missing or throwing getter (a test double) is the same as no data
    const load = () => void Promise.resolve().then(() => get<FileChangesResponse>(url(sessionId, { agent: agentId }))).then(r => on && r && Array.isArray(r.files) && setData(r)).catch(() => {});
    load(); const t = setInterval(load, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, [sessionId, agentId, get]);
  const totals = useMemo(() => (data?.files ?? []).reduce((a, f) => ({ added: a.added + f.added, removed: a.removed + f.removed }), { added: 0, removed: 0 }), [data]);
  if (!data || !data.files.length) return null;
  const files = all ? data.files : data.files.slice(0, FILES_SHOWN);
  const toggle = (p: string) => setExpanded(s => { const x = new Set(s); if (x.has(p)) x.delete(p); else x.add(p); return x; });
  return (
    <section className={`fchanges ${className}`.trim()} aria-label="Files changed">
      <button type="button" className="fc-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="fc-caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="fc-title">Files changed ({data.files.length})</span>
        <span className="mono fc-plus">+{totals.added}</span><span className="mono fc-minus">−{totals.removed}</span>
        <span className="fc-n">{data.total} {data.total === 1 ? 'change' : 'changes'}</span>
      </button>
      {open && <div className="fc-list">
        {files.map(f => <FileRow key={f.path} f={f} open={expanded.has(f.path)} onToggle={() => toggle(f.path)} sessionId={sessionId} agentId={agentId} get={get} />)}
        {!all && data.files.length > FILES_SHOWN && <button type="button" className="linkbtn fc-more" onClick={() => setAll(true)}>Show all {data.files.length} files</button>}
      </div>}
    </section>
  );
}

function FileRow({ f, open, onToggle, sessionId, agentId, get }: { f: FileSummary; open: boolean; onToggle: () => void; sessionId: string; agentId?: string; get: Get }) {
  const { dir, base } = split(f.path);
  const now = Date.now();
  return (
    <div className={`fc-file ${open ? 'open' : ''}`}>
      <button type="button" className="fc-row" aria-expanded={open} onClick={onToggle} title={f.path}>
        <span className="fc-caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="fc-path"><span className="mono fc-dir">{dir}</span><span className="mono fc-base">{base}</span></span>
        <span className="mono fc-plus">+{f.added}</span><span className="mono fc-minus">−{f.removed}</span>
        <span className="fc-meta"><span>{f.edits} {f.edits === 1 ? 'edit' : 'edits'}</span>{f.failed ? <span className="fc-bad">{f.failed} failed</span> : null}<span className="fc-agents">{f.agents.join(', ')}</span><span title={fmtWhen(f.lastTs, now, true)}>{agoShort(now - f.lastTs)}</span></span>
      </button>
      {open && <FileDetail f={f} sessionId={sessionId} agentId={agentId} get={get} />}
    </div>
  );
}

function FileDetail({ f, sessionId, agentId, get }: { f: FileSummary; sessionId: string; agentId?: string; get: Get }) {
  const [changes, setChanges] = useState<FileChange[] | null>(null);
  const [shown, setShown] = useState(CHANGES_STEP);
  const [copied, setCopied] = useState(false);
  // read again when the file gets a new change
  useEffect(() => {
    let on = true;
    void Promise.resolve().then(() => get<{ changes?: FileChange[] }>(url(sessionId, { path: f.path, agent: agentId }))).then(r => on && setChanges(r?.changes ?? [])).catch(() => on && setChanges([]));
    return () => { on = false; };
  }, [sessionId, agentId, f.path, f.edits, f.lastTs, get]);
  const copy = async () => { if (await copyText(f.path)) { setCopied(true); setTimeout(() => setCopied(false), 2000); } };
  return (
    <div className="fc-detail">
      <div className="fc-actions"><code className="mono fc-full">{f.path}</code><button type="button" className="btn tiny" onClick={() => void copy()} aria-label="Copy path">{copied ? '✓ Copied' : '⧉ Copy path'}</button></div>
      {!changes ? <div className="fc-loading">Loading…</div> : <>
        {changes.slice(0, shown).map(c => <ChangeItem key={`${c.sessionId}/${c.callId}`} c={c} />)}
        {changes.length > shown && <button type="button" className="linkbtn fc-more" onClick={() => setShown(s => s + CHANGES_STEP)}>Show {Math.min(CHANGES_STEP, changes.length - shown)} more</button>}
      </>}
    </div>
  );
}

function ChangeItem({ c }: { c: FileChange }) {
  const bad = c.status === 'failed' || c.status === 'denied';
  return (
    <div className={`fc-change ${bad ? 'muted' : ''} ${c.status}`}>
      <div className="fc-cmeta">
        <span className="mono">{fmtWhen(c.ts, Date.now(), true)}</span>
        <span className="fc-agent">{c.agentLabel}</span>
        <span className="fc-kind">{KIND[c.kind] ?? c.tool}</span>
        {STATUS[c.status] && <span className={`fc-status ${c.status}`}>{STATUS[c.status]}</span>}
        <span className="mono fc-plus">+{c.added}</span><span className="mono fc-minus">−{c.removed}</span>
      </div>
      {c.reason && <div className="fc-reason">{c.reason}</div>}
      <DiffTable diff={c.diff} label={`Diff of ${c.path}`} />
      {c.truncated && <div className="fc-trunc">Diff cut at 20 KB — the +/− counts are of the whole change.</div>}
    </div>
  );
}

/** A diff as numbered rows, long ones cut at LINES_SHOWN with "Show all lines". */
export function DiffTable({ diff, label }: { diff: string; label: string }) {
  const [full, setFull] = useState(false);
  const rows = useMemo(() => parseDiff(diff), [diff]);
  const numbered = rows.some(r => r.o !== undefined || r.n !== undefined);
  const visible = full ? rows : rows.slice(0, LINES_SHOWN);
  if (!rows.length) return null;
  return <>
    <div className={`fd ${numbered ? 'numbered' : ''}`} role="table" aria-label={label}>
      {visible.map((r, i) => <div key={i} className={`fd-row ${r.t}`} role="row">
        {numbered && <span className="fd-o" aria-hidden>{r.o ?? ''}</span>}
        {numbered && <span className="fd-n" aria-hidden>{r.n ?? ''}</span>}
        <span className="fd-s" role="cell" aria-label={r.t === 'add' ? 'added' : r.t === 'del' ? 'removed' : undefined}>{r.t === 'add' ? '+' : r.t === 'del' ? '−' : ''}</span>
        <span className="fd-t" role="cell">{r.text}</span>
      </div>)}
    </div>
    {rows.length > LINES_SHOWN && <button type="button" className="linkbtn fc-more" onClick={() => setFull(x => !x)}>{full ? 'Show fewer lines' : `Show all ${rows.length} lines`}</button>}
  </>;
}
