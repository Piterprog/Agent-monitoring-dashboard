import { parseBudget } from '../budget';
import { useChatStatus } from '../components/SessionChat';
import { CopyButton } from '../components/CopyButton';
import { useInstallCmd, useHelperCmds, useHost, firewallFix } from '../installCmd';
import { PlanPicker } from '../components/PlanPicker';
import { costVisible, effectivePlan, type DetectedSeat } from '../plan';
import { perTokenPlan, planWarnsOnLimits, type PlanId } from '@av/shared';
import { useEscape } from '../escStack';
import { ShortcutTable } from '../components/ShortcutHelp';
import { useEffect, useRef, useState } from 'react';
import type { PlanValue } from '../components/PlanPicker';
import { RETENTIONS, type LiveSession, type ClaudeCodeNews, type Limits, type Profile, type Settings as S, type TipsMode } from '@av/shared';
import { agoShort, fmtDay } from '../format';
import { api, HttpError, type Api } from '../api';
import type { UpdateHandle } from '../update';
import { probeName, type ProbeResult } from '../hostProbe';
import { webUrl } from '../statusline';
import { trapTab } from '../focusTrap';
import { ClaudeCodeUpdate } from '../components/ClaudeCodeUpdate';

const SECTIONS: [string, string][] = [['set-notify', 'Notifications'], ['set-tips', 'Tips'], ['set-plan', 'Plan'], ['set-helpers', 'Connections'], ['set-history', 'History & storage'], ['set-address', 'Open it by name'], ['set-profile', 'Profile'], ['set-keys', 'Keyboard shortcuts'], ['set-about', 'About']];

export function Settings({ api, profile, settings, onChange, onClose, limits, detected = null, seat = null, focus, update, sessions = [] }: { api: Api; profile: Profile; settings: S; onChange: (s: S, p?: Profile) => void; onClose: () => void; limits?: Limits | null; /** null until /api/account answers */ detected?: PlanId | null; /** a Team seat read from the account */ seat?: DetectedSeat | null; focus?: 'limits' | 'set-tips' | 'connections';
  /** the installed version and the version check (App's useUpdate) */
  update?: UpdateHandle;
  /** the open sessions (About → Claude Code lists the ones on an older version) */
  sessions?: LiveSession[] }) {
  const [name, setName] = useState(profile.name);
  const [budget, setBudget] = useState(settings.dailyBudgetUsd?.toString() ?? '');
  const [budgetErr, setBudgetErr] = useState('');
  const [budgetSaved, setBudgetSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (savedTimer.current) clearTimeout(savedTimer.current); }, []);
  const [err, setErr] = useState('');
  // every control saves at once; a failure is shown, never swallowed
  const save = async (p: Partial<S>): Promise<boolean> => {
    try { onChange(await api.updateSettings(p)); setErr(''); return true; }
    catch (e) { setErr(`Couldn't save — ${e instanceof Error ? e.message : 'the dashboard did not answer'}. Try again.`); return false; }
  };
  // the budget: empty = none; anything else must be a number ≥ 0 — a typo is explained, never silently cleared
  const saveBudget = async () => {
    const b = parseBudget(budget);
    if (!b.ok) { setBudgetErr(b.error); return; }
    setBudgetErr('');
    if (await save({ dailyBudgetUsd: b.value })) {
      setBudgetSaved(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setBudgetSaved(false), 2000);
    }
  };
  // the name: Save or Enter; a failure is shown like any other save
  const nameChanged = !!name.trim() && name.trim() !== profile.name;
  const saveName = async () => {
    if (!nameChanged) return;
    try { onChange(settings, await api.setProfile(name.trim())); setErr(''); }
    catch (e) { setErr(`Couldn't save — ${e instanceof Error ? e.message : 'the dashboard did not answer'}. Try again.`); }
  };
  // lowering retention deletes history now: ask first
  const [lower, setLower] = useState<S['retentionDays'] | null>(null);
  const pickRetention = (r: S['retentionDays']) => { if (r === settings.retentionDays) return; if (r < settings.retentionDays) setLower(r); else { setLower(null); void save({ retentionDays: r }); } };
  // the plan: a card click saves at once; the seat price once typing stops (one save, not one per keystroke), and on close
  // the plan in force as every screen reads it (an unknown account is a plan, never a bill): decides whether $ shows
  const inForce: PlanId | null = settings.plan ?? detected;
  const [planDraft, setPlanDraft] = useState<PlanValue>({ plan: effectivePlan(settings, detected ?? 'api'), priceUsd: settings.planPriceUsd });
  const pendingPrice = useRef<{ v: PlanValue; t: ReturnType<typeof setTimeout> } | null>(null);
  const savePlan = (v: PlanValue) => void save({ plan: v.plan, planPriceUsd: v.priceUsd, planConfirmed: true });
  const flushPrice = () => { const p = pendingPrice.current; if (!p) return; clearTimeout(p.t); pendingPrice.current = null; savePlan(p.v); };
  const onPlan = (v: PlanValue) => {
    setPlanDraft(v);
    if (pendingPrice.current) { clearTimeout(pendingPrice.current.t); pendingPrice.current = null; }
    if (v.plan !== planDraft.plan) { savePlan(v); return; }
    pendingPrice.current = { v, t: setTimeout(() => flushRef.current(), 600) };
  };
  const flushRef = useRef(flushPrice); flushRef.current = flushPrice;
  useEffect(() => () => flushRef.current(), []);
  // opened at Plan & limits: scroll the dialog (never the page) there once, not on every later change
  const limitsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = limitsRef.current; if (!el || focus !== 'limits') return;
    const m = el.closest<HTMLElement>('.modal'); if (m) m.scrollTop = Math.max(0, el.offsetTop - 80);
  }, []);
  useEscape(onClose);
  // one section at a time (opened from "Enable limits": the plan)
  const [tab, setTab] = useState(focus === 'limits' ? 'set-plan' : focus === 'set-tips' ? 'set-tips' : focus === 'connections' ? 'set-helpers' : 'set-notify');
  // focus moves into the dialog on open and back to where it was (the gear) on close
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => { const prev = document.activeElement as HTMLElement | null; dialogRef.current?.focus(); return () => { prev?.focus?.(); }; }, []);
  // the account answered after the dialog opened: show the detected plan (unless one was chosen)
  useEffect(() => { if (!settings.plan && detected) setPlanDraft(d => ({ ...d, plan: effectivePlan(settings, detected) })); }, [detected]);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal setwin" role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1} ref={dialogRef} onClick={e => e.stopPropagation()} onKeyDown={e => trapTab(e, e.currentTarget)}>
        <div className="modal-h"><h2>Settings</h2><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        {err && <div className="save-err" role="alert">{err}</div>}
        <div className="setlayout">
        <nav className="setnav" aria-label="Settings sections">{SECTIONS.map(([id, label]) => <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>)}</nav>
        <div className="setbody">
          <div className={`setpane ${tab === 'set-notify' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-notify-h">Notifications</h3>
          <section className="setcard" id="set-notify" aria-labelledby="set-notify-h">
        <div className="fld setsec">
          {/* first: until the browser allows them, none of the switches below can show a desktop notification */}
          <NotifyPermission />
          <SRow title="Needs input" hint="A session waits for Allow / Deny, or for your answer" aria="Needs input: when a session needs my approval or answer"><input type="checkbox" className="switch" aria-label="Needs input: when a session needs my approval or answer" checked={settings.notifyApproval} onChange={e => save({ notifyApproval: e.target.checked })} /></SRow>
          <SRow title="Turn finished" hint="A session finished and waits for your reply" aria="When a session finishes and waits for my reply"><input type="checkbox" className="switch" aria-label="When a session finishes and waits for my reply" checked={settings.notifyFinished} onChange={e => save({ notifyFinished: e.target.checked })} /></SRow>
          <div className="srow sub"><span className="srow-t"><b>Repeat while still waiting</b><small>for the two above</small></span>
            <span className="seg" role="radiogroup" aria-label="Repeat while still waiting">{[0, 2, 5, 10, 15].map(m => <button key={m} role="radio" aria-checked={settings.remindEveryMin === m} className={settings.remindEveryMin === m ? 'on' : ''} onClick={() => save({ remindEveryMin: m })}>{m ? `${m} min` : 'off'}</button>)}</span></div>
          {/* plan limits (and their warnings) belong to a subscription: an API key has none */}
          {planWarnsOnLimits(planDraft.plan) && <SRow title="Limit warnings" hint="Session or weekly limit at 80%, 95%, or on pace to run out before the reset" aria="Warn me before Current session or Current week runs out"><input type="checkbox" className="switch" aria-label="Warn me before Current session or Current week runs out" checked={settings.notifyLimits} onChange={e => save({ notifyLimits: e.target.checked })} /></SRow>}
          <AlertMinutes title="Stuck agent" before="Working, but nothing new for" label="When an agent seems stuck" name="Stuck after, minutes" value={settings.alertStuckMin} def={10} save={m => save({ alertStuckMin: m })} />
          <AlertMinutes title="Waiting too long" before="Waiting for you for" label="When a session has waited for me too long" name="Waiting too long after, minutes" value={settings.alertWaitMin} def={5} save={m => save({ alertWaitMin: m })} />
          <DaySummaryTime on={!!settings.notifyDaySummary} at={settings.daySummaryAt ?? '18:00'} save={save} />
          <SRow title="Sound" hint="Play a short sound with each notification" aria="Play a sound"><input type="checkbox" className="switch" aria-label="Play a sound" checked={settings.notifySound} onChange={e => save({ notifySound: e.target.checked })} /></SRow>
          <NotifierHint /></div>
          </section>
          </div>
          <div className={`setpane ${tab === 'set-tips' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-tips-h">Tips</h3>
          <section className="setcard" id="set-tips" aria-labelledby="set-tips-h">
            <TipsSetting api={api} mode={settings.tips ?? 'on'} save={save} />
          </section>
          </div>
          <div className={`setpane ${tab === 'set-plan' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-plan-h">Plan</h3>
          <section className="setcard" id="set-plan" aria-labelledby="set-plan-h">
        <div id="plan-limits" className={`fld setsec ${focus === 'limits' ? 'spot' : ''}`} ref={limitsRef}>
          <PlanPicker detected={detected} seat={seat} value={planDraft} onChange={onPlan} />
          {/* $ on a plan is only what the work would cost through the API: hidden unless asked for; an API key always shows its spend */}
          {!(inForce && perTokenPlan(inForce)) && <label className="fld chk"><input type="checkbox" className="switch" checked={!!settings.showCost} onChange={e => save({ showCost: e.target.checked })} /><span>Show API-equivalent cost
            <small style={{ display: 'block' }}>What the same work would cost through the API — not a bill. Off: limits and shares of usage instead.</small></span></label>}
          {costVisible(inForce, settings) && <label className="fld"><span>My daily budget (USD)</span>
            <span className="row2"><input inputMode="decimal" placeholder="none" value={budget} aria-invalid={!!budgetErr} onChange={e => { setBudget(e.target.value); setBudgetErr(''); setBudgetSaved(false); }} onKeyDown={e => { if (e.key === 'Enter') void saveBudget(); }} /><button className="btn" aria-label="Save budget" onClick={() => void saveBudget()}>Save</button>{budgetSaved && <small className="good" role="status">Saved</small>}</span>
            {budgetErr && <small className="bad" role="alert">{budgetErr}</small>}</label>}
        </div>
          </section>
          </div>
          <div className={`setpane ${tab === 'set-helpers' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-helpers-h">Connections</h3>
          <section className="setcard" id="set-helpers" aria-labelledby="set-helpers-h">
        <p className="sub">Agent Monitor reads Claude Code's files by itself. Small optional helpers run on this computer, outside Docker, for the rest — each one command, each easy to undo.</p>
        <ChatHelper />
        <ClaudeHelpers limits={limits} />
          </section>
          </div>
          <div className={`setpane ${tab === 'set-history' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-history-h">History &amp; storage</h3>
          <section className="setcard" id="set-history" aria-labelledby="set-history-h">
        <div className="fld setsec"><span>Keep history for</span>
          <div className="seg" role="radiogroup" aria-label="Retention">{RETENTIONS.map(r => <button key={r} role="radio" aria-checked={settings.retentionDays === r} className={settings.retentionDays === r ? 'on' : ''} onClick={() => pickRetention(r)}>{r}d</button>)}</div>
          {lower !== null && (
            <div className="confirm-row" role="alertdialog" aria-label="Keep less history">
              <span>Delete history older than {lower} day{lower === 1 ? '' : 's'} now? This cannot be undone.</span>
              <button className="btn danger" onClick={() => { const r = lower; setLower(null); void save({ retentionDays: r }); }}>Delete older history</button>
              <button className="btn" onClick={() => setLower(null)}>Cancel</button>
            </div>)}
          <small>Up to 30 days — Claude Code itself keeps transcripts about 30 days by default (cleanupPeriodDays). Lowering this deletes older history now.</small></div>
        <div className="fld setsec">
          <label className="fld chk"><input type="checkbox" className="switch" checked={!!settings.showBackground} aria-describedby="bg-why" onChange={e => void save({ showBackground: e.target.checked })} /><span>Show background runs</span></label>
          <small id="bg-why">Sessions started in a temporary folder — a plugin's helper run (such as a memory summarizer), an eval or a script. Hidden by default: no card, no chat, no alert, and their journal is not kept; their usage is one "Background runs" row in Usage.</small></div>
        <StorageInfo api={api} />
          </section>
          </div>
          <div className={`setpane ${tab === 'set-address' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-address-h">Open it by name</h3>
          <section className="setcard" id="set-address" aria-labelledby="set-address-h">
        <AddressSetting current={settings.customHost} onSave={async v => onChange(await api.updateSettings({ customHost: v }))} /* throws: the field explains a refused name */ />
          </section>
          </div>
          <div className={`setpane ${tab === 'set-profile' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-profile-h">Profile</h3>
          <section className="setcard" id="set-profile" aria-labelledby="set-profile-h">
        <div className="fld"><label htmlFor="set-name">Your name</label>
          <span className="row2"><input id="set-name" value={name} maxLength={40} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void saveName(); }} /><button className="btn" aria-label="Save name" disabled={!nameChanged} onClick={() => void saveName()}>Save</button></span></div>
        <button className="linkbtn" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => { onClose(); location.hash = '#/welcome'; }}>▸ Show intro again</button>
          </section>
          </div>
          <div className={`setpane ${tab === 'set-keys' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-keys-h">Keyboard shortcuts</h3>
          <section className="setcard" id="set-keys" aria-labelledby="set-keys-h">
            <ShortcutTable />
            <p className="sub">Press <kbd className="kbd">?</kbd> anywhere to see this list.</p>
          </section>
          </div>
          <div className={`setpane ${tab === 'set-about' ? 'on' : ''}`}>
          <h3 className="sethead" id="set-about-h">About</h3>
          <section className="setcard" id="set-about" aria-labelledby="set-about-h">
            <AboutSection settings={settings} update={update} save={save} />
            <ClaudeCodeAbout api={api} sessions={sessions} checks={!!settings.checkUpdates} />
          </section>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

/** One alert kind: a switch (off = 0 minutes) and, while on, its minutes inline. The server checks the number; a refusal is explained here. */
function AlertMinutes({ title, before, label, name, value, def, save }: { title: string; before: string; label: string; name: string; value: number; def: number; save: (m: number) => Promise<boolean> }) {
  const [draft, setDraft] = useState(String(value || def));
  const [bad, setBad] = useState(false);
  useEffect(() => { if (value) setDraft(String(value)); }, [value]);
  const commit = async () => {
    const t = draft.trim();
    if (t === String(value)) return;
    setBad(!(await save(t === '' ? NaN : Number(t))));
  };
  const on = value > 0;
  return (
    <div className="srow">
      <span className="srow-t"><b>{title}</b>
        <small>{before}{on ? <> <input type="number" className="nmin" min={1} max={240} step={1} aria-label={name} aria-invalid={bad} value={draft}
          onChange={e => { setDraft(e.target.value); setBad(false); }} onBlur={() => void commit()} onKeyDown={e => { if (e.key === 'Enter') void commit(); }} /> min</> : ' a while (off)'}</small>
        {bad && <small className="bad" role="alert">Use a whole number of minutes, 1 to 240.</small>}</span>
      <input type="checkbox" className="switch" aria-label={label} checked={on} onChange={e => { setBad(false); void save(e.target.checked ? def : 0); }} />
    </div>
  );
}

/** A settings row: a short title, one muted line, the control on the right. */
function SRow({ title, hint, children }: { title: string; hint: string; aria?: string; children: React.ReactNode }) {
  return <label className="srow"><span className="srow-t"><b>{title}</b><small>{hint}</small></span>{children}</label>;
}

/** The evening day summary: a switch and a local time (HH:MM). Shown by an open tab, or by the host notifier when none is. */
function DaySummaryTime({ on, at, save }: { on: boolean; at: string; save: (p: Partial<S>) => Promise<boolean> }) {
  const [draft, setDraft] = useState(at);
  const [bad, setBad] = useState(false);
  useEffect(() => { setDraft(at); }, [at]);
  const commit = async () => { if (draft === at) return; setBad(!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft) || !(await save({ daySummaryAt: draft }))); };
  return (
    <div className="srow">
      <span className="srow-t"><b>Day summary</b>
        <small>Once a day at <input type="time" className="ntime" aria-label="Day summary time" aria-invalid={bad} value={draft} disabled={!on}
          onChange={e => { setDraft(e.target.value); setBad(false); }} onBlur={() => void commit()} onKeyDown={e => { if (e.key === 'Enter') void commit(); }} /> — sessions, time worked and open work</small>
        {bad && <small className="bad" role="alert">Pick a time, e.g. 18:00.</small>}</span>
      <input type="checkbox" className="switch" aria-label="Day summary at" checked={on} onChange={e => void save({ notifyDaySummary: e.target.checked })} />
    </div>
  );
}

/** Alerts with no dashboard tab open: the optional host notifier (native desktop notifications, nothing leaves the computer). */
function NotifierHint() {
  const cmd = useInstallCmd().replace('install.sh', 'notify.sh') + ' start';
  return (
    <>
      <details className="setmore"><summary>Alerts with the tab closed</summary>
        <small>An optional helper shows the stuck / waiting alerts as native desktop notifications. It only reads this dashboard on 127.0.0.1 and stays quiet while a dashboard tab is open.</small>
        <div className="cmdrow"><code className="cmd">{cmd}</code><CopyButton text={cmd} label="Copy notifier command" /></div></details>
    </>
  );
}

function NotifyPermission() {
  const supported = typeof Notification !== 'undefined';
  const [perm, setPerm] = useState(supported ? Notification.permission : 'denied');
  if (!supported) return <small>This browser does not support desktop notifications.</small>;
  if (perm === 'granted') return <small>Desktop notifications: allowed ✓</small>;
  if (perm === 'denied') return <small>Desktop notifications are blocked for this page — allow them in the browser's site settings for {location.host}.</small>;
  return <button className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => void Notification.requestPermission().then(setPerm)}>Allow desktop notifications</button>;
}

interface Storage { dbFile: string; dbBytes: number; location: string; events: number; oldestEventAt: number | null; sessions: number; usageRows: number; retentionDays: number; claudeDir: string }
const TIP_MODES: [TipsMode, string, string][] = [['on', 'On', 'Tips on cards and the Tips tab; urgent ones may pop up'], ['quiet', 'No pop-ups', 'Tips on cards and the Tips tab only'], ['off', 'Off', 'No tips anywhere']];
/** Smart tips: on / no pop-ups / off, and the kinds you muted (each can come back). */
function TipsSetting({ api, mode, save }: { api: Api; mode: TipsMode; save: (p: Partial<S>) => Promise<boolean> }) {
  const [muted, setMuted] = useState<{ rule: string; title: string }[] | null>(null);
  useEffect(() => { let on = true; void api.tipsMuted?.().then(m => { if (on) setMuted(m); }).catch(() => on && setMuted([])); return () => { on = false; }; }, [api]);
  return <div className="fld setsec">
    <div className="srow"><span className="srow-t"><b>Smart tips</b><small>{TIP_MODES.find(m => m[0] === mode)?.[2]}. Built from your own sessions on this computer; nothing is sent anywhere.</small></span>
      <span className="seg" role="radiogroup" aria-label="Smart tips">{TIP_MODES.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={mode === id} className={mode === id ? 'on' : ''} onClick={() => void save({ tips: id })}>{label}</button>)}</span></div>
    {!!muted?.length && <div className="srow sub"><span className="srow-t"><b>Kinds you turned off</b><small>“Don’t show tips like this”</small></span>
      <ul className="mutedl">{muted.map(m => <li key={m.rule}><span>{m.title}</span><button type="button" className="btn tiny" aria-label={`Unmute ${m.title}`} onClick={() => void api.tipMute(m.rule, false).then(() => setMuted(x => (x ?? []).filter(y => y.rule !== m.rule))).catch(() => {})}>Unmute</button></li>)}</ul></div>}
  </div>;
}

function StorageInfo({ api }: { api: Api }) {
  const [st, setSt] = useState<Storage | null>(null);
  useEffect(() => { void api.get<Storage>('/api/storage').then(setSt).catch(() => {}); }, [api]);
  if (!st || typeof st.sessions !== 'number') return null;
  const mb = (b: number) => (b / 1048576).toFixed(1) + ' MB';
  return (
    <div className="fld setsec"><span>Where it is stored</span>
      <div className="store">
        <div><i>Contains</i><b>{st.sessions.toLocaleString()} sessions · {mb(st.dbBytes)}</b></div>
      </div>
      <details className="setmore"><summary>Details</summary>
      <div className="store">
        <div><i>History database</i><b>{st.location}</b><small className="mono">{st.dbFile} · {mb(st.dbBytes)}</small></div>
        <div><i>Contains</i><b>{st.sessions.toLocaleString()} sessions · {st.events.toLocaleString()} events · {st.usageRows.toLocaleString()} usage records</b><small>{st.oldestEventAt ? `oldest ${fmtDay(st.oldestEventAt)} · ` : ''}kept {st.retentionDays} days, older is deleted automatically every hour</small></div>
        <div><i>Reads Claude Code data from</i><b>{st.claudeDir}</b><small>never modified by Agent Monitor</small></div>
        <div><i>Delete everything</i><code className="cmd">docker compose down -v</code></div>
      </div></details>
    </div>
  );
}

const LOCAL_HINT = 'one word, or ending in .localhost · .test · .local · .internal · .lan · .home.arpa';

/** Open the dashboard by a friendly local name instead of localhost:7420 — with a live check that it really works. */
function AddressSetting({ current, onSave }: { current: string | null; onSave: (v: string | null) => Promise<void> }) {
  const [name, setName] = useState(current ?? 'agents.localhost');
  const [err, setErr] = useState('');
  const [res, setRes] = useState<ProbeResult | 'checking' | null>(null);
  const port = location.port;
  const n = name.trim().toLowerCase();
  const zeroSetup = n.endsWith('.localhost');
  const hostsLine = `echo "127.0.0.1 ${n || 'agents.test'}" | sudo tee -a /etc/hosts`;
  const check = async (h: string) => { setRes('checking'); setRes(await probeName(h, port)); };
  useEffect(() => { if (current) void check(current); }, [current]);
  const saveAndCheck = async () => {
    setErr('');
    try { await onSave(n || null); if (n) await check(n); else setRes(null); }
    catch (e) {
      // only a refusal by the server (400) means the name is not allowed; anything else is a failed save
      const msg = e instanceof Error ? e.message : '';
      setErr(e instanceof HttpError && e.status === 400 ? `Not allowed — use a local-only name (${LOCAL_HINT}). Public domains are refused so a website can't pose as your dashboard.`
        : `Couldn't save the name — ${msg || 'the dashboard did not answer'}. Try again.`);
    }
  };
  const remove = async () => {
    setErr('');
    try { await onSave(null); setRes(null); }
    catch (e) { setErr(`Couldn't remove the name — ${e instanceof Error ? e.message : 'the dashboard did not answer'}. Try again.`); }
  };
  return (
    <div className="fld setsec">
      <small>Instead of <code>localhost:{port}</code> you can use your own local name, e.g. <code>agents.localhost</code>. It stays on this computer only.</small>
      <span className="row2"><input aria-label="Local name" value={name} placeholder="agents.localhost" onChange={e => { setName(e.target.value); setRes(null); }} />
        <button className="btn" onClick={() => void saveAndCheck()}>{current === n ? 'Check' : 'Save & check'}</button>
        {current && <button className="btn" onClick={() => void remove()} title="Stop accepting this name">Remove</button>}</span>
      {err && <small className="bad">{err}</small>}
      <details className="setmore"><summary>How to point the name to this computer</summary>
      {zeroSetup
        ? <small>✓ No setup needed in Chrome, Edge and Firefox — every <code>*.localhost</code> name already points to this computer. If your browser does not open it, add the hosts line below.</small>
        : <small>Point the name to this computer once (asks for your password: it uses sudo):</small>}
      <code className="cmd">{hostsLine}</code>
      <small>Many names at once (a wildcard like <code>*.test</code>)? Use a local DNS resolver such as dnsmasq: <code>echo "address=/.test/127.0.0.1" | sudo tee /etc/dnsmasq.d/test.conf</code>, then <code>sudo systemctl restart dnsmasq</code> (with NetworkManager, put the line in <code>/etc/NetworkManager/dnsmasq.d/</code> instead).</small>
      </details>
      {res === 'checking' && <small>Checking <code>http://{n}:{port}</code>…</small>}
      {res && res !== 'checking' && (res.state === 'ok'
        ? <small className="good">✓ Works — {webUrl(res.url) ? <a href={webUrl(res.url)!} target="_blank" rel="noreferrer">{res.url}</a> : <code>{res.url}</code>} opens this dashboard. Bookmark it.</small>
        : res.state === 'other'
          ? <small className="bad">✗ <code>{res.url}</code> answers, but it is a different program — pick another name or port.</small>
          : <small className="bad">✗ <code>{res.url}</code> doesn't reach this dashboard yet. {zeroSetup ? 'Try Chrome or Firefox, or add the hosts line above.' : 'Run the hosts line above, then Check again.'} {current !== n ? 'Also press Save & check so the dashboard accepts the name.' : ''}</small>)}
    </div>
  );
}

type Helpers = { limits: number | null; modes: number | null; hookAnswers?: boolean };
/** whether the installed hook can hold a terminal prompt (from /api/health); undefined while unknown */
function useHookAnswers(): boolean | undefined {
  const [v, setV] = useState<boolean | undefined>(undefined);
  useEffect(() => { void fetch('/api/health').then(r => r.json()).then((d: { helpers?: Helpers }) => setV(d.helpers?.hookAnswers)).catch(() => {}); }, []);
  return v;
}
/** A helper that has written nothing for this long has stopped reporting. */
const HELPER_SILENT_MS = 30 * 60_000;

/** Optional Claude Code helpers: subscription limits (statusline) + live permission mode (hook). One installer for both. */
function ClaudeHelpers({ limits }: { limits?: Limits | null }) {
  const installCmd = useInstallCmd();
  const [h, setH] = useState<Helpers | null>(null);
  useEffect(() => { void fetch('/api/health').then(r => r.json()).then(d => setH(d.helpers ?? null)).catch(() => {}); }, []);
  const hookOld = h?.hookAnswers === false;
  const on = !!(h?.modes || h?.limits || limits);
  // the newest thing a helper wrote: the statusline (limits) or the hook (permission modes)
  const last = Math.max(h?.limits ?? 0, h?.modes ?? 0, limits?.ts ?? 0) || null;
  const silent = last !== null && Date.now() - last > HELPER_SILENT_MS;
  // each part says for itself: a working hook must not hide a statusline that stopped (another tool took the statusline?)
  const limitsAt = Math.max(h?.limits ?? 0, limits?.ts ?? 0) || null;
  const part = (name: string, at: number | null) => at ? `${name} · last report ${agoShort(Date.now() - at)}` : `${name} · nothing yet`;
  return (
    <div className="fld setsec"><small><b>2 · Limits, live permission mode and prompts</b> — your plan limits (the same numbers as <code>/usage</code>), each session's permission mode the moment it changes and (on by default, switch in 1) a terminal permission prompt you can answer here, through Claude Code's statusline and a hook.</small>
      {on && !silent && <ul className="conn-parts"><li className={limitsAt ? 'ok' : undefined}>{part('Limits', limitsAt)}</li><li className={h?.modes ? 'ok' : undefined}>{part('Permission modes', h?.modes ?? null)}</li></ul>}
      <small className={on && silent ? 'warnc' : undefined}>{on
        ? silent
          ? `Stopped reporting · last report ${agoShort(Date.now() - last!)} — is Claude Code running? If it is, run the install command again.`
          : hookOld ? 'Enabled, but the installed hook is from an older version — run the install command again to get the new parts.' : 'Enabled. Nothing yet for a part? It reports with your next Claude Code message.'
        : 'Not enabled. One command on this computer adds both: your Current session / Current week limits and each session\'s permission mode (auto mode, accept edits, plan …) the moment it changes. It shows the exact settings.json change and asks first; your own statusline and hooks keep working.'}</small>
      {!on && <><div className="cmdrow"><code className="cmd">{installCmd}</code><CopyButton text={installCmd} label="Copy install command" /></div>
        <small>Run it once in a terminal on this computer. Limits then appear here within a minute of your next Claude Code message — the same numbers as <code>/usage</code>.</small></>}
      <details className="setmore" open={!on && undefined}><summary>{on ? 'Reinstall or uninstall' : 'Undo'}</summary>
        {on && <div className="cmdrow"><code className="cmd">{installCmd}</code><CopyButton text={installCmd} label="Copy install command" /></div>}
        <small>Undo any time: <code>{installCmd} --uninstall</code> · a backup of settings.json is made · the dashboard itself never writes to ~/.claude.</small></details></div>
  );
}

const CHANGELOG_URL = 'https://github.com/Piterprog/Agent-monitoring-dashboard/blob/main/CHANGELOG.md';
/** the installed version, and the version check (on by default; nothing about the user is sent) */
function AboutSection({ settings, update, save }: { settings: S; update?: UpdateHandle; save: (p: Partial<S>) => Promise<boolean> }) {
  const st = update?.status ?? null;
  const on = !!settings.checkUpdates;
  const [busy, setBusy] = useState(false);
  const checkNow = async () => { if (!update) return; setBusy(true); try { await update.checkNow(); } finally { setBusy(false); } };
  return (<>
    <div className="aboutver"><b>{st ? `Agent Monitor v${st.installed}` : 'Agent Monitor'}</b> <a href={CHANGELOG_URL} target="_blank" rel="noreferrer">Changelog ↗</a></div>
    <label className="fld chk"><input type="checkbox" className="switch" checked={on} onChange={e => void save({ checkUpdates: e.target.checked })} /><span>Check for new versions</span></label>
    <p className="sub">On by default. Every 6 hours (at most once an hour while the dashboard is open): the latest Agent Monitor release from api.github.com and the top of Claude Code's changelog from raw.githubusercontent.com — nothing about you or your sessions is sent. Off: nothing leaves this computer.</p>
    <div className="aboutact">
      <button className="btn" disabled={!on || busy || !update} onClick={() => void checkNow()}>{busy ? 'Checking…' : 'Check now'}</button>
      {on && st?.checkedAt != null && <span className="sub">{st.error ? `Last check failed (${st.error}) · ${agoShort(Date.now() - st.checkedAt)}` : `Last checked ${agoShort(Date.now() - st.checkedAt)}`}</span>}
    </div>
    {on && st?.available && st.latest && <div className="upd-avail-row"><p className="sub upd-avail">Agent Monitor v{st.latest.version} is available.</p>
      {update?.open && <button className="btn primary" onClick={update.open}>Update to v{st.latest.version}</button>}</div>}
    {on && st?.checkedAt != null && !st.error && !st.available && <p className="sub upd-ok">✓ You're on the latest version.</p>}
  </>);
}

/** About → Claude Code: its version, Update (through the chat helper) and the sessions still on an older version */
function ClaudeCodeAbout({ api, sessions, checks }: { api: Api; sessions: LiveSession[]; checks: boolean }) {
  const status = useChatStatus(true);
  const [news, setNews] = useState<ClaudeCodeNews | null>(null);
  useEffect(() => { let on = true; void api.claudeCodeNews?.().then(n => { if (on) setNews(n); }).catch(() => {}); return () => { on = false; }; }, [api, checks]);
  return (<div className="setsec ccu-about">
    <ClaudeCodeUpdate installed={news?.installed ?? null} latest={news?.enabled ? news.latest : null} sessions={sessions} status={status} />
    <p className="sub">Update runs Claude Code's own <code>claude update</code> on this computer (it picks the way Claude Code was installed). A running session keeps its version until it is restarted: a background one can restart here, in the same conversation.</p>
  </div>);
}

/** 1 · the chat helper (helper/bridge.sh): what it gives, whether it runs, the exact commands to start, stop and find its log. */
function ChatHelper() {
  const status = useChatStatus(true);
  const { bridge } = useHelperCmds();
  // the system it runs on: Docker on Linux needs a firewall rule, macOS / Docker Desktop never do
  const host = useHost();
  const fix = firewallFix(host);
  const state = !status ? 'checking…' : status.available ? (status.outdated ? 'running · from an older version' : 'running') : status.reason === 'server' ? 'unknown — the dashboard server does not answer' : status.reason === 'bad-token' ? 'running, but it does not accept the dashboard\'s key' : status.reason === 'no-answer' ? (fix ? 'no answer — a firewall may block it, or it is not running' : 'no answer — restart it') : 'not running';
  const good = !!status?.available && !status.outdated;
  // answering terminal prompts here: on by default, off once you turn it off (the helper keeps the choice); a change shows at once
  const [approvals, setApprovals] = useState<boolean | null>(null);
  const [apErr, setApErr] = useState<string | null>(null);
  const approvalsOn = approvals ?? (status?.available === true && status.approvals === true);
  const hookOld = useHookAnswers() === false;
  const toggleApprovals = async (on: boolean) => {
    setApprovals(on); setApErr(null);
    try {
      await api.setApprovals(on);
    } catch (e) { setApprovals(!on); setApErr(e instanceof Error ? e.message : 'could not save'); }
  };
  return (
    <div className="fld setsec"><small><b>1 · Chat helper</b> — chat with sessions, answer Allow / Deny and start new sessions from the dashboard, and change Claude Code's own settings, memory, MCP servers, plugins, skills and agents on the <b>Claude Code</b> screen (each change shown before it is saved, the old file kept as a backup). It runs your own <code>claude</code>, listens only on this computer and needs a private key the browser never sees.</small>
      <small className={`conn-state ${good ? 'ok' : status ? 'warnc' : ''}`} role="status">Chat helper · {state}</small>
      {status?.available && status.outdated && <small>It was started from an older version of Agent Monitor — restart it so new features work (a running chat is not cut off: it refuses until the chat ends).</small>}
      {status?.available && !status.outdated && <>
        <label className="fld chk"><input type="checkbox" className="switch" checked={approvalsOn} aria-describedby="ap-why" onChange={e => void toggleApprovals(e.target.checked)} /><span>Answer terminal prompts and questions here</span></label>
        <small id="ap-why">On by default (turn it off here; it stays off). A session open in a terminal that asks for permission then gets Allow / Deny in its panel and in Needs input too, with the whole command shown — one answer for that one prompt, never "always allow". The terminal asks as usual; whichever answers first counts. Only short, one-line actions (a command, a URL, a file to read) are offered; anything else stays in the terminal. When Claude asks you to pick (its questions with choices), you can pick here too. Anyone who can use this dashboard can then answer, so keep it on this computer only. Needs the helper in 2 (its hook holds the prompt for up to about 10 minutes). Claude Code loads hooks when a session starts: a session that was already open when you installed the helper keeps asking only in its terminal until you restart it (<code>claude --resume</code>).</small>
        {approvalsOn && hookOld && <small className="warnc">The installed hook is from an older version — run the install command in 2 again (the new one keeps prompts it cannot show whole, like a search in another folder, in the terminal).</small>}
        {apErr && <small className="warnc" role="alert">{apErr}</small>}</>}
      {status && !status.available && status.reason === 'no-answer' && fix && <><small>{host?.firewall ? `${host.firewall} is on and drops` : 'A firewall (ufw on Ubuntu, firewalld on Fedora) usually drops'} the connection from the dashboard's Docker container to the helper at <code>{host?.bridgeAddr ?? '172.17.0.1'}:{host?.bridgePort ?? 7421}</code>. Allow it once, then reload this page:</small>
        <div className="cmdrow"><code className="cmd">{fix}</code><CopyButton text={fix} label="Copy firewall command" /></div></>}
      {!good && <><div className="cmdrow"><code className="cmd">{bridge}</code><CopyButton text={bridge} label="Copy chat helper command" /></div>
        <small>Run it in a terminal on this computer. It keeps running in the background — start it again after a restart of the computer (<code>sh start.sh</code> or <code>npx @piterprog/agents-view</code> does it too).</small></>}
      <details className="setmore"><summary>Stop, log, details</summary>
        {good && <div className="cmdrow"><code className="cmd">{bridge}</code><CopyButton text={bridge} label="Copy chat helper command" /></div>}
        <small>Stop it: <code>{bridge} stop</code> · its log: <code>~/.agents-view/bridge.log</code> · needs Node.js 18+ and the <code>claude</code> CLI.{host?.docker === 'native'
          ? <> Linux: it listens on the Docker bridge address{host.bridgeAddr ? <> (<code>{host.bridgeAddr}</code>)</> : ''} by itself, so the container can reach it; a firewall must allow port {host.bridgePort ?? 7421} from Docker.</>
          : host?.docker === 'desktop' ? <> It listens on <code>127.0.0.1</code> only; Docker Desktop reaches it as <code>host.docker.internal</code>.</> : ''}</small></details></div>
  );
}
