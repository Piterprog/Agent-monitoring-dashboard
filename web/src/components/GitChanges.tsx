import { bridgeCmd } from '../installCmd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GitChangesResponse, GitFile } from '@av/shared';
import { api } from '../api';
import { shortPath } from '../format';
import { DiffTable } from './FileChanges';
import '../styles/files.css';

type Load = (sessionId: string) => Promise<GitChangesResponse>;
const POLL_MS = 15_000;
const FILES_SHOWN = 100;

/** git's C-quoted path ("a/sp\303\251c") read back */
function unquote(s: string): string {
  if (!s.startsWith('"')) return s;
  const bytes: number[] = [];
  const body = s.slice(1, s.endsWith('"') ? -1 : undefined);
  const esc: Record<string, number> = { n: 10, t: 9, '"': 34, '\\': 92, a: 7, b: 8, f: 12, r: 13, v: 11 };
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c !== '\\') { bytes.push(...new TextEncoder().encode(c)); continue; }
    const oct = /^[0-7]{3}/.exec(body.slice(i + 1));
    if (oct) { bytes.push(parseInt(oct[0], 8)); i += 3; continue; }
    const n = body[++i] ?? ''; bytes.push(esc[n] ?? n.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
const strip = (p: string) => { const u = unquote(p); return u.replace(/^[ab]\//, ''); };

/** `git diff` output as one body per file (from its first hunk, headers dropped), keyed by the file's path now */
export function splitDiff(diff: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const chunk of diff.split(/^(?=diff --git )/m)) {
    if (!chunk.startsWith('diff --git ')) continue;
    const lines = chunk.replace(/\n$/, '').split('\n');
    let p: string | undefined, gone: string | undefined;
    for (const l of lines) {
      if (l.startsWith('@@')) break;
      if (l.startsWith('+++ ') && l !== '+++ /dev/null') p = strip(l.slice(4));
      else if (l.startsWith('--- ') && l !== '--- /dev/null') gone = strip(l.slice(4));
      else if (l.startsWith('rename to ')) p = unquote(l.slice(10));
    }
    if (!p) p = gone;
    if (!p) { // a header-only change (mode, binary): the path from "diff --git a/x b/x"
      const h = lines[0]!.slice(11);
      const q = /^"(?:[^"\\]|\\.)*" ("(?:[^"\\]|\\.)*")$/.exec(h);
      p = q ? strip(q[1]!) : strip(h.slice(Math.floor(h.length / 2) + 1));
    }
    const at = lines.findIndex(l => l.startsWith('@@'));
    out.set(p, at < 0 ? '' : lines.slice(at).join('\n'));
  }
  return out;
}

const WORD: Record<GitFile['status'], string> = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Conflict', '?': 'New, not in git yet' };
const why = (e: unknown): string => {
  const m = /^(\d{3}) (.*)$/s.exec(e instanceof Error ? e.message : '');
  let msg = ''; try { msg = (JSON.parse(m?.[2] ?? '') as { error?: string }).error ?? ''; } catch { /* not JSON */ }
  if (msg === 'not a git repository') return 'This folder is not a git repository.';
  if (m?.[1] === '503') return msg.startsWith('restart') ? `Restart the chat helper (${bridgeCmd()}) to see git changes.` : `Start the chat helper (${bridgeCmd()}) to see what git shows as changed.`;
  return msg ? `Git changes are not available: ${msg}.` : 'Git changes are not available right now.';
};

/**
 * "Uncommitted": what git shows as changed in the session's folder right now — whoever changed it (Claude, you, a tool).
 * Read through the chat helper (it alone sees your disk), asked again every 15 s while open; nothing is stored.
 */
/** the drafts Ask Claude puts in the chat box: read, edit, send yourself */
export const commitPrompt = 'Commit the uncommitted changes in this repository: look at git status and the diff, split unrelated changes into separate commits, and write clear commit messages in the style of this repo. Do not push.';
export const prPrompt = (branch: string | null) => (!branch || /^(main|master|trunk|develop)$/.test(branch)
  ? `Open a pull request for this work: create a new branch with a short descriptive name (we are on ${branch ?? 'a detached HEAD'}), commit what belongs to it, push the branch and create the PR with gh — a clear title and a description of what changed and how it was tested. Show me the PR link.`
  : `Open a pull request for the branch ${branch}: commit anything uncommitted that belongs to this work, push the branch and create the PR with gh — a clear title and a description of what changed and how it was tested. Show me the PR link.`);

export function GitChanges({ sessionId, load: ask = api.gitChanges, onCount, onDraft }: { sessionId: string; load?: Load; onCount?: (n: number) => void; /** Ask Claude: a draft for the session's chat box */ onDraft?: (text: string) => void }) {
  const [data, setData] = useState<GitChangesResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false);
  // only the newest request's answer counts (a slow poll must not overwrite a newer Refresh), and none after unmount
  const seq = useRef(0);
  const count = useRef(onCount); count.current = onCount;
  const load = useCallback(() => {
    const n = ++seq.current, on = () => seq.current === n;
    setBusy(true);
    return Promise.resolve().then(() => ask(sessionId))
      .then(r => { if (on() && r && Array.isArray(r.files)) { setData(r); setErr(null); count.current?.(r.files.length); } }, e => { if (on()) { setErr(why(e)); setData(null); } })
      .finally(() => { if (on()) setBusy(false); });
  }, [sessionId, ask]);
  useEffect(() => {
    setData(null); setErr(null); setOpen(new Set());
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => { seq.current++; clearInterval(t); };
  }, [load]);
  const bodies = useMemo(() => splitDiff(data?.diff ?? ''), [data?.diff]);
  const totals = useMemo(() => (data?.files ?? []).reduce((a, f) => ({ added: a.added + (f.added ?? 0), removed: a.removed + (f.removed ?? 0) }), { added: 0, removed: 0 }), [data]);
  const toggle = (p: string) => setOpen(s => { const x = new Set(s); if (x.has(p)) x.delete(p); else x.add(p); return x; });
  const refresh = <button type="button" className="btn tiny gc-refresh" onClick={() => void load()} disabled={busy} aria-label="Refresh" title="Ask git again">{busy ? '…' : '↻'}</button>;
  if (err) return <div className="fchanges gc"><div className="gc-msg"><span>{err}</span>{refresh}</div></div>;
  if (!data) return <div className="fchanges gc"><div className="fc-loading">Asking git…</div></div>;
  const files = all ? data.files : data.files.slice(0, FILES_SHOWN);
  return (
    <section className="fchanges gc" aria-label="Uncommitted changes">
      <div className="gc-head">
        {data.branch && <span className="gc-branch mono" title={data.root}>{data.branch}</span>}
        <span className="gc-n">{data.files.length ? `${data.files.length} uncommitted file${data.files.length === 1 ? '' : 's'}` : 'Nothing uncommitted'}</span>
        {data.files.length > 0 && <><span className="mono fc-plus">+{totals.added}</span><span className="mono fc-minus">−{totals.removed}</span></>}
        {refresh}
      </div>
      {onDraft && <div className="gc-ask">
        {data.files.length > 0 && <button type="button" className="btn tiny" onClick={() => onDraft(commitPrompt)} title="Put a request to commit in the chat box: read it, edit it, then send">Ask Claude to commit</button>}
        <button type="button" className="btn tiny" onClick={() => onDraft(prPrompt(data.branch))} title="Put a request to open a pull request in the chat box: read it, edit it, then send">Ask Claude to open a PR</button>
      </div>}
      {data.truncated && <div className="fc-trunc">The change is too big to show whole: the diff is cut.</div>}
      <div className="fc-list">
        {files.map(f => {
          const s = shortPath(f.path), i = s.lastIndexOf('/');
          const isOpen = open.has(f.path), body = bodies.get(f.path);
          const word = `${WORD[f.status]}${f.staged && f.status !== '?' ? ' (staged)' : ''}`;
          return (
            <div key={f.path} className={`fc-file ${isOpen ? 'open' : ''}`}>
              <button type="button" className="fc-row" aria-expanded={isOpen} onClick={() => toggle(f.path)} title={f.from ? `${f.from} → ${f.path}` : f.path}>
                <span className="fc-caret" aria-hidden>{isOpen ? '▾' : '▸'}</span>
                <span className={`gc-st st-${f.status === '?' ? 'new' : f.status}`} title={word}>{f.status === '?' ? 'N' : f.status}</span>
                <span className="fc-path"><span className="mono fc-dir">{i < 0 ? '' : s.slice(0, i + 1)}</span><span className="mono fc-base">{i < 0 ? s : s.slice(i + 1)}</span></span>
                {f.added != null && <span className="mono fc-plus">+{f.added}</span>}
                {f.removed != null && <span className="mono fc-minus">−{f.removed}</span>}
              </button>
              {isOpen && <div className="fc-detail">
                {f.status === '?' ? <div className="gc-note">New file, not in git yet: no diff until it is added.</div>
                  : body ? <DiffTable diff={body} label={`Diff of ${f.path}`} />
                    : <div className="gc-note">{f.added === null ? 'Binary file: no text diff.' : data.truncated ? 'Past the cut: not shown.' : 'No text change (mode or rename only).'}</div>}
              </div>}
            </div>
          );
        })}
        {!all && data.files.length > FILES_SHOWN && <button type="button" className="linkbtn fc-more" onClick={() => setAll(true)}>Show all {data.files.length} files</button>}
      </div>
    </section>
  );
}
