import { useEffect, useRef, useState } from 'react';
import { useEscape } from '../escStack';
import type { CCScope } from '../screens/ClaudeConfig';

/** Claude Code → Hooks: the hooks and statusline of one settings file, as Claude Code's /hooks shows them. Both run commands
 *  on this computer, so every change is shown in full and confirmed first; one hook at a time; the old file is kept. */
export interface HookHandler { type: string; command?: string; timeout?: number; async?: boolean; ours?: boolean; masked?: boolean }
export interface HookGroup { matcher?: string; hooks: HookHandler[]; odd?: boolean }
export interface HooksFile {
  file: string; exists: boolean; plain: boolean; hash: string; hooks: Record<string, HookGroup[]>; odd?: boolean;
  statusLine: { command?: string; padding?: number; ours?: boolean; odd?: boolean; masked?: boolean } | null; disableAllHooks: boolean;
}
export type HookChange =
  | { op: 'add'; event: string; matcher?: string; command: string; timeout?: number }
  | { op: 'edit'; event: string; group: number; hook: number; matcher?: string; command: string; timeout?: number }
  | { op: 'remove'; event: string; group: number; hook: number }
  | { op: 'statusline'; command: string | null; padding?: number };
export interface HooksApi {
  readHooks: (s: CCScope) => Promise<HooksFile>;
  writeHooks: (s: CCScope & { hash: string; change: HookChange }) => Promise<HooksFile>;
  writeSettings: (s: CCScope & { hash: string; set: Record<string, unknown> }) => Promise<{ hash: string }>;
}

/** the events, in the order a session meets them; `m` = what the matcher matches (none: the event has no matcher) */
export const EVENTS: { id: string; when: string; m?: string; eg?: string }[] = [
  { id: 'SessionStart', when: 'A session starts or resumes', m: 'start', eg: 'startup|resume|clear|compact' },
  { id: 'UserPromptSubmit', when: 'You send a message, before Claude reads it' },
  { id: 'PreToolUse', when: 'Before a tool runs — can block it', m: 'tool', eg: 'Bash, Edit|Write, mcp__github__.*' },
  { id: 'PermissionRequest', when: 'Claude Code is about to ask you for permission', m: 'tool', eg: 'Bash' },
  { id: 'PostToolUse', when: 'After a tool succeeded', m: 'tool', eg: 'Edit|Write' },
  { id: 'PostToolUseFailure', when: 'After a tool failed', m: 'tool', eg: 'Bash' },
  { id: 'Notification', when: 'Claude Code sends a notification', m: 'kind', eg: 'permission_prompt|idle_prompt' },
  { id: 'SubagentStart', when: 'A sub-agent starts', m: 'agent type', eg: 'Explore' },
  { id: 'SubagentStop', when: 'A sub-agent finishes', m: 'agent type', eg: 'Explore' },
  { id: 'Stop', when: 'Claude finishes its turn' },
  { id: 'StopFailure', when: 'A turn ends with an error', m: 'error', eg: 'rate_limit' },
  { id: 'PreCompact', when: 'Before the conversation is compacted', m: 'trigger', eg: 'manual|auto' },
  { id: 'PostCompact', when: 'After the conversation was compacted', m: 'trigger', eg: 'manual|auto' },
  { id: 'SessionEnd', when: 'A session ends', m: 'reason', eg: 'clear|logout|prompt_input_exit' },
];
const eventOf = (id: string) => EVENTS.find(e => e.id === id);
const cmdOk = (c: string) => c.trim().length > 0 && c.length <= 4000 && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(c);

type Draft = { at?: { event: string; group: number; hook: number }; event: string; matcher: string; command: string; timeout: string };
const blank = (): Draft => ({ event: 'PostToolUse', matcher: '', command: '', timeout: '' });
/** a matcher is asked for when the event has one, when this screen does not know the event (Claude Code has 30+), and
 *  always when the hook already has one — an edit never drops it */
const takesMatcher = (d: Draft) => { const ev = eventOf(d.event); return !ev || !!ev.m || d.matcher.trim() !== ''; };

export function ClaudeHooks({ api, target, where }: { api: HooksApi; target: CCScope; where: string }) {
  const [f, setF] = useState<HooksFile | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  // the button that opened the form gets the cursor back when it closes; Esc closes a form with nothing changed
  const opener = useRef<{ el: HTMLElement | null; was: string }>({ el: null, was: '' });
  const addBtn = useRef<HTMLButtonElement>(null);
  const openForm = (d: Draft) => { opener.current = { el: document.activeElement as HTMLElement | null, was: JSON.stringify(d) }; setDraft(d); setReview(false); };
  const closeForm = () => { setDraft(null); setReview(false); };
  useEffect(() => { if (!draft) { const el = opener.current.el; opener.current.el = null; if (el?.isConnected) el.focus(); else if (el) addBtn.current?.focus(); /* + Add hook is drawn again */ } }, [draft]);
  useEscape(() => { if (draft && !busy && (review || JSON.stringify(draft) === opener.current.was)) { if (review) setReview(false); else closeForm(); } }, !!draft);
  const [review, setReview] = useState(false);
  const [gone, setGone] = useState<{ event: string; group: number; hook: number } | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const key = JSON.stringify(target);

  useEffect(() => {
    let live = true;
    setF(null); setErr(''); setDraft(null); setLine(null); setGone(null);
    api.readHooks(target).then(x => { if (live) setF(x); }).catch(e => { if (live) setErr(String((e as Error).message || e)); });
    return () => { live = false; };
  }, [api, key, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (change: HookChange) => {
    if (!f) return;
    setBusy(true); setErr('');
    try { setF(await api.writeHooks({ ...target, hash: f.hash, change })); setDraft(null); setReview(false); setGone(null); setLine(null); }
    catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); }
  };
  const toggleAll = async (off: boolean) => {
    if (!f) return;
    setBusy(true); setErr('');
    try { await api.writeSettings({ ...target, hash: f.hash, set: { disableAllHooks: off ? true : null } }); setReload(n => n + 1); }
    catch (e) { setErr(String((e as Error).message || e)); } finally { setBusy(false); }
  };

  const stale = /changed since you opened it/.test(err);
  if (!f) return err ? <div className="ccfg-err" role="alert">{err}</div> : <div className="card skel" style={{ height: 200 }} />;
  const readOnly = !f.plain || !!f.odd;
  const events = Object.keys(f.hooks).sort((a, b) => (EVENTS.findIndex(e => e.id === a) + 1 || 99) - (EVENTS.findIndex(e => e.id === b) + 1 || 99));
  const count = events.reduce((n, e) => n + f.hooks[e]!.reduce((k, g) => k + g.hooks.length, 0), 0);

  const t = draft?.timeout.trim() ?? '';
  const tOk = !t || (/^\d+$/.test(t) && +t >= 1 && +t <= 3600);
  const draftOk = !!draft && cmdOk(draft.command) && tOk && !draft.command.includes('[REDACTED]') && draft.matcher.length <= 500;
  const change = (d: Draft): HookChange => {
    const base = { event: d.event, command: d.command, ...(takesMatcher(d) && d.matcher.trim() ? { matcher: d.matcher.trim() } : {}), ...(t ? { timeout: +t } : {}) };
    return d.at ? { op: 'edit', group: d.at.group, hook: d.at.hook, ...base } : { op: 'add', ...base };
  };

  return (
    <div className="chooks">
      <div className="chooks-warn" role="note"><b>Hooks run commands on this computer</b> — with your permissions, without asking, whenever their event happens in any session that reads <span className="mono">{where}</span>. Add only commands you understand; a <code>PreToolUse</code> hook can also block a tool.</div>
      {err && !stale && <div className="ccfg-err" role="alert">{err}</div>}
      {stale && <div className="ccfg-err" role="alert">The file changed since you opened it. <button type="button" className="btn tiny" onClick={() => setReload(n => n + 1)}>Reload</button></div>}
      <div className="ccfg-file sub"><span className="mono">{f.file}</span>{!f.exists && ' · not created yet'}</div>
      {readOnly && <div className="ccfg-err" role="status">{!f.plain ? 'This file is not plain JSON (comments or a typo), so it is shown read-only — fix it in an editor.' : 'The hooks in this file have an unusual shape, so they are shown read-only — change them with /hooks in Claude Code.'}</div>}

      <section className="card chooks-card" aria-label="Hooks">
        <div className="chooks-head"><h3>Hooks <span className="sub">{count || 'none'}</span></h3>
          <label className="chooks-all" title="disableAllHooks: no hook and no custom statusline of yours runs (Claude Code reads it at once)">
            <input type="checkbox" checked={f.disableAllHooks} disabled={busy || readOnly} onChange={e => void toggleAll(e.target.checked)} /> Turn all hooks off</label>
          {!draft && <button ref={addBtn} type="button" className="btn tiny pri" disabled={busy || readOnly} onClick={() => openForm(blank())}>+ Add hook</button>}
        </div>
        {f.disableAllHooks && <small className="sub warnc">All hooks are off for sessions that read this file — Agent Monitor’s too (limits and terminal prompts stop updating here).</small>}
        {draft && <HookForm draft={draft} setDraft={d => { setDraft(d); setReview(false); }} ok={draftOk} tOk={tOk} busy={busy} review={review} where={where}
          onReview={() => setReview(true)} onCancel={closeForm} onConfirm={() => void run(change(draft))} />}
        {!events.length && !draft && <p className="sub">No hooks in this file. A hook runs a command at a moment of a session — format files after an edit, block a risky command, notify you when Claude is done.</p>}
        {events.map(e => <div key={e} className="chooks-ev">
          <div className="chooks-evh"><b>{e}</b> <small className="sub">{eventOf(e)?.when ?? ''}</small></div>
          {f.hooks[e]!.map((g, gi) => g.hooks.map((h, hi) => {
            const id = `${e}:${gi}:${hi}`;
            const asking = gone && gone.event === e && gone.group === gi && gone.hook === hi;
            return <div key={id} className={`chooks-h${h.ours ? ' ours' : ''}`}>
              <div className="chooks-meta">{g.matcher !== undefined && g.matcher !== '' && g.matcher !== '*' ? <span className="chip mono" title="Runs only when this matches">{g.matcher}</span> : eventOf(e)?.m ? <span className="chip">every {eventOf(e)!.m}</span> : null}
                {h.type !== 'command' && <span className="chip">{h.type}</span>}
                {h.timeout !== undefined && <span className="chip">{h.timeout}s</span>}
                {h.async && <span className="chip" title="Runs in the background; Claude does not wait">async</span>}
                {h.ours && <span className="chip brand" title="Set by Agent Monitor's installer (sh helper/install.sh): limits, live mode, answering prompts here">Agent Monitor</span>}
                {h.masked && <span className="chip warn" title="It looks like it holds a secret, so it is not shown whole here">secret hidden</span>}
              </div>
              {h.command !== undefined ? <pre className="chooks-cmd">{h.command}</pre> : <div className="sub">This {h.type} hook is changed with /hooks in Claude Code.</div>}
              {!h.ours && !readOnly && <div className="chooks-act">
                {asking ? <><span className="sub">Remove this hook?</span><button type="button" className="btn tiny danger" disabled={busy} onClick={() => void run({ op: 'remove', event: e, group: gi, hook: hi })}>Remove</button><button type="button" className="btn tiny" onClick={() => setGone(null)}>Keep</button></>
                  : <>{h.type === 'command' && !h.masked && <button type="button" className="btn tiny" disabled={busy || !!draft} onClick={() => openForm({ at: { event: e, group: gi, hook: hi }, event: e, matcher: g.matcher ?? '', command: h.command ?? '', timeout: h.timeout ? String(h.timeout) : '' })}>Edit</button>}
                    <button type="button" className="btn tiny" disabled={busy} onClick={() => setGone({ event: e, group: gi, hook: hi })}>Remove…</button></>}
              </div>}
            </div>;
          }))}
        </div>)}
      </section>

      <StatusLine f={f} busy={busy} readOnly={readOnly} line={line} setLine={setLine} onSave={(command, padding) => void run({ op: 'statusline', command, ...(padding !== undefined ? { padding } : {}) })} />
    </div>
  );
}

function HookForm({ draft, setDraft, ok, tOk, busy, review, where, onReview, onCancel, onConfirm }: {
  draft: Draft; setDraft: (d: Draft) => void; ok: boolean; tOk: boolean; busy: boolean; review: boolean; where: string; onReview: () => void; onCancel: () => void; onConfirm: () => void;
}) {
  const ev = eventOf(draft.event);
  const matcher = takesMatcher(draft) ? draft.matcher.trim() : '';
  return (
    <form className="chooks-form" aria-label={draft.at ? 'Edit hook' : 'New hook'} onSubmit={e => { e.preventDefault(); if (ok) onReview(); }}>
      <label className="ccfg-row"><span>When</span>
        <select aria-label="Event" value={draft.event} disabled={!!draft.at} onChange={e => setDraft({ ...draft, event: e.target.value, ...(eventOf(e.target.value)?.m ? {} : { matcher: '' }) })}>
          {EVENTS.map(x => <option key={x.id} value={x.id}>{x.id} — {x.when}</option>)}
          {!ev && <option value={draft.event}>{draft.event}</option>}
        </select></label>
      {takesMatcher(draft) && <label className="ccfg-row"><span>Only for</span>
        <input aria-label="Matcher" value={draft.matcher} placeholder={ev?.m ? `every ${ev.m} — or e.g. ${ev.eg}` : 'what it matches (optional)'} spellCheck={false} onChange={e => setDraft({ ...draft, matcher: e.target.value })} /></label>}
      <label className="ccfg-row chooks-cmdrow"><span>Command</span>
        <textarea aria-label="Command" rows={3} value={draft.command} spellCheck={false} placeholder={'e.g. npx prettier --write "$CLAUDE_PROJECT_DIR"'} onChange={e => setDraft({ ...draft, command: e.target.value })} /></label>
      <label className="ccfg-row"><span>Time limit</span>
        <span className="ccfg-num"><input aria-label="Time limit (seconds)" inputMode="numeric" value={draft.timeout} placeholder="600" aria-invalid={!tOk} onChange={e => setDraft({ ...draft, timeout: e.target.value })} /> seconds</span></label>
      <small className="sub">The command gets the event as JSON on stdin. Exit code 2 blocks (where the event allows it) and shows Claude what it printed to stderr.</small>
      {draft.command.includes('[REDACTED]') && <small className="bad">Write the command out in full — [REDACTED] is only how a hidden secret is shown.</small>}
      {review ? <div className="chooks-review" role="group" aria-label="Confirm hook">
        <div><b>{draft.at ? 'Change this hook' : 'Add this hook'}</b> to <span className="mono">{where}</span>: on <b>{draft.event}</b>{matcher ? <> for <code>{matcher}</code></> : ev?.m ? <> for every {ev.m}</> : null}, run</div>
        <pre className="chooks-cmd">{draft.command}</pre>
        <div className="chooks-btns"><button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button><button type="button" className="btn" onClick={() => setDraft({ ...draft })} disabled={busy}>Back</button>
          <button type="button" className="btn pri" onClick={onConfirm} disabled={busy}>{busy ? 'Saving…' : draft.at ? 'Save hook' : 'Add hook'}</button></div>
      </div> : <div className="chooks-btns"><button type="button" className="btn" onClick={onCancel}>Cancel</button><button type="submit" className="btn pri" disabled={!ok}>Review…</button></div>}
    </form>
  );
}

function StatusLine({ f, busy, readOnly, line, setLine, onSave }: { f: HooksFile; busy: boolean; readOnly: boolean; line: string | null; setLine: (s: string | null) => void; onSave: (command: string | null, padding?: number) => void }) {
  const sl = f.statusLine;
  const [sure, setSure] = useState<'save' | 'remove' | null>(null);
  useEffect(() => { setSure(null); }, [f.hash]);
  const t = line?.trim() ?? '';
  const ok = line !== null && cmdOk(t) && !t.includes('[REDACTED]');
  return (
    <section className="card chooks-card" aria-label="Statusline">
      <div className="chooks-head"><h3>Statusline</h3>
        {line === null && !readOnly && !sl?.odd && !sl?.masked && <button type="button" className="btn tiny" disabled={busy} onClick={() => setLine(sl?.command ?? '')}>{sl?.command ? 'Edit' : 'Set your own'}</button>}
        {line === null && !readOnly && sl?.command && (sure === 'remove'
          ? <><button type="button" className="btn tiny danger" disabled={busy} onClick={() => onSave(null)}>Remove</button><button type="button" className="btn tiny" onClick={() => setSure(null)}>Keep</button></>
          : <button type="button" className="btn tiny" disabled={busy} onClick={() => setSure('remove')}>Remove…</button>)}
      </div>
      <p className="sub">The line under Claude Code’s prompt: a command that gets the session as JSON on stdin and prints one line.</p>
      {sl?.ours && <small className="sub">Agent Monitor’s statusline reads your plan limits for this dashboard{sl.command ? ', then runs yours below — changing yours keeps it in place' : '; it runs no statusline of yours'}.</small>}
      {sl?.odd ? <div className="sub">The statusLine here has an unusual shape — change it in the file.</div>
        : sl?.command ? <pre className="chooks-cmd">{sl.command}</pre> : !sl?.ours && <div className="sub">Claude Code’s own.</div>}
      {line !== null && <div className="chooks-form">
        <label className="ccfg-row chooks-cmdrow"><span>Command</span><textarea aria-label="Statusline command" rows={2} spellCheck={false} value={line} placeholder="~/.claude/statusline.sh" onChange={e => { setLine(e.target.value); setSure(null); }} /></label>
        {sure === 'save' ? <div className="chooks-review" role="group" aria-label="Confirm statusline"><div>Every session that reads <span className="mono">{f.file}</span> will run, after each message:</div><pre className="chooks-cmd">{t}</pre>
          <div className="chooks-btns"><button type="button" className="btn" onClick={() => setSure(null)} disabled={busy}>Back</button><button type="button" className="btn pri" disabled={busy} onClick={() => onSave(t)}>{busy ? 'Saving…' : 'Save statusline'}</button></div></div>
          : <div className="chooks-btns"><button type="button" className="btn" onClick={() => setLine(null)}>Cancel</button><button type="button" className="btn pri" disabled={!ok || t === sl?.command} onClick={() => setSure('save')}>Review…</button></div>}
      </div>}
    </section>
  );
}
