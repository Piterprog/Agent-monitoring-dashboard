import { useHelperCmds } from './installCmd';
import { deliverWarnings } from './limitAlerts';
import { useDaySummaryNotice } from './daySummaryNotice';
import { detectPlan, detectSeat, PLANS, type PlanId } from '@av/shared';
import { CostVisibleContext, PerTokenContext, effectivePlan, planDisplay, type DetectedSeat } from './plan';
import { ChatDock } from './components/ChatDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PlanConfirmBanner } from './components/PlanPicker';
import { tabFromHash, hashForTab, hashFitsTab, chatFromHash } from './route';
import { modalOpen, typingIn } from './escStack';
import { revealFilter } from './components/SessionFilter';
import { useCallback, useEffect, useState } from 'react';
import type { Profile, Settings as S } from '@av/shared';
import { api } from './api';
import { useLive } from './useLive';
import { Header, type Tab } from './components/Header';
import { Onboarding } from './screens/Onboarding';
import { Settings } from './screens/Settings';
import { greeting, tierName } from './format';
import { Views, type Focus } from './Views';
import { useTipHandlers } from './tipHandlers';
import { useChatModels, useChatStatus } from './components/SessionChat';
import { useChatBadge } from './chatBadge';
import { NEW_SESSION_EVENT, NewSession, PendingStart, type NewStart, type Retry } from './components/NewSession';
import type { NewSessionAsk } from './newSessionEvent';
import type { ChatEffort } from '@av/shared';
import { ForkSession } from './components/ForkSession';
import { RemoteControl } from './components/RemoteControl';
import { FORK_SESSION_EVENT, REMOTE_CONTROL_EVENT, showCloud, type ForkTarget } from './newSessionEvent';
import type { LiveSession } from '@av/shared';
import { TipToast } from './components/TipToast';
import { SessionPicker } from './components/SessionPicker';
import { ShortcutHelp } from './components/ShortcutHelp';
import { CommandPalette, REPLAY_EVENT } from './components/CommandPalette';
import { KioskIdle, setFavicon, shortcutFor, titleFor } from './kiosk';
import { alertChanges, alertTitle, attentionChanges, attentionList, notDismissed, noteText, chime, chimeOnce, presenceReport, sendPresence } from './attention';
import { AttentionPanel, attKey } from './components/AttentionPanel';
import { IndexProgress } from './components/IndexProgress';
import { useRef } from 'react';
import { readNudgeArea } from './nudgeArea';
import './styles/shell.css';
import './styles/phone.css';
import './styles/tips.css';
import './styles/newsession.css';
import './styles/settings.css';
import './styles/report.css';
import { UpdateDialog } from './components/UpdateDialog';
import { UpdateNudge } from './components/UpdateNudge';
import { clearUpdateStarted, markAnnounced, markUpdateStarted, showUpdateButton, skippedVersion, skipVersion, updateOutcome, updateStartedAt, updateToAnnounce, useUpdate, useUpdateProgress } from './update';

/** switches at once: a colour transition on every element (thousands in a long chat) froze the page for ~0.5 s,
 *  and a view-transition snapshot of a wide window costs about as much */
export function applyTheme(t: 'light' | 'dim') {
  document.documentElement.dataset.theme = t;
}

export default function App() {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  // #/welcome replays the start page without touching the saved profile
  const [intro, setIntro] = useState(() => location.hash === '#/welcome');
  useEffect(() => { const h = () => setIntro(location.hash === '#/welcome'); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h); }, []);
  const closeIntro = useCallback(() => { history.replaceState(null, '', location.pathname); setIntro(false); }, []);
  const [settings, setSettings] = useState<S | null>(null);
  const [tab, setTab] = useState<Tab>(() => tabFromHash(location.hash) ?? 'graph');
  // the open tab lives in the address (#/usage …): a refresh or a bookmark comes back to it; back/forward switch tabs.
  // Nothing is written before the settings load (no tab in the address → the saved view opens); a switch between tabs is a history step.
  const loaded = settings !== null;
  useEffect(() => {
    if (!loaded || intro) return;
    const h = location.hash, want = hashForTab(tab);
    if (hashFitsTab(h, tab)) return;
    if (tabFromHash(h)) history.pushState(null, '', want); else history.replaceState(null, '', want);
  }, [tab, loaded, intro]);
  // Back / Forward is a tab switch like a click: the old tab's panels close too
  // #/settings opens the Settings dialog (it is no screen); an address that names nothing goes back to the open tab's
  useEffect(() => {
    const h = () => {
      const hs = location.hash, t = tabFromHash(hs);
      if (t) { goTabRef.current(t); return; }
      if (hs === '#/settings') setShowSettings(true);
      if (hs !== '#/welcome' && !chatFromHash(hs)) history.replaceState(null, '', hashForTab(tabRef.current));
    };
    window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h);
  }, []);
  const [showSettings, setShowSettings] = useState(() => location.hash === '#/settings');
  const tabRef = useRef(tab); tabRef.current = tab;
  const [settingsFocus, setSettingsFocus] = useState<'limits' | 'connections' | undefined>(undefined);
  const [detected, setDetected] = useState<PlanId | null>(null); // null until /api/account answers
  const [seat, setSeat] = useState<DetectedSeat | null>(null); // a Team seat (Premium / Standard) read from the account
  const openSettings = (focus?: 'limits' | 'connections') => { setSettingsFocus(focus); setShowSettings(true); };
  const [help, setHelp] = useState(false);
  // + New: the dialog, then the session that was just started until its card exists
  // the dialog, open with an optional folder (+ on a project)
  const [newAt, setNewAt] = useState<(NewSessionAsk & { text?: string; retry?: Retry; name?: string; cont?: { id: string; name: string } }) | null>(null);
  const newOpen = !!newAt;
  const setNewOpen = (on: boolean) => setNewAt(on ? {} : null);
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<NewSessionAsk>).detail ?? {}; if (!modalOpen()) setNewAt({ ...d, cwd: d.cwd ?? ctxCwdRef.current() }); }; // no folder named: the open chat's
    window.addEventListener(NEW_SESSION_EVENT, h);
    return () => window.removeEventListener(NEW_SESSION_EVENT, h);
  }, []);
  // the start handed on by New session (or Fork): it runs in the banner until its card exists, then opens
  // each its own banner: a second start never hides the first one's error
  const [pending, setPending] = useState<NewStart[]>([]);
  const pendSeq = useRef(0);
  const addPending = (j: NewStart) => setPending(p => [...p, { ...j, key: `p${++pendSeq.current}` }]);
  const dropPending = (k?: string) => setPending(p => p.filter(x => x.key !== k));
  // Fork (/fork in a chat, a chat's ⋯ menu): the dialog for one session
  const [forkOf, setForkOf] = useState<ForkTarget | null>(null);
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<ForkTarget>).detail; if (d?.id && !modalOpen()) setForkOf(d); };
    window.addEventListener(FORK_SESSION_EVENT, h);
    return () => window.removeEventListener(FORK_SESSION_EVENT, h);
  }, []);
  // Remote Control… (a chat's ⋯ menu, the side panel): the dialog for one session, which follows the live card
  const [remoteOf, setRemoteOf] = useState<string | null>(null);
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<{ id: string }>).detail; if (d?.id && !modalOpen()) setRemoteOf(d.id); };
    window.addEventListener(REMOTE_CONTROL_EVENT, h);
    return () => window.removeEventListener(REMOTE_CONTROL_EVENT, h);
  }, []);
  // the version check (on by default): the header button and its dialog ("Later" is remembered per browser, per version)
  const upd = useUpdate(api);
  const [skipped, setSkipped] = useState<string | null>(() => skippedVersion());
  const [showUpdate, setShowUpdate] = useState(false);
  // the release the dialog was opened for: it stays even if the check is turned off mid-update
  const [updSnap, setUpdSnap] = useState<typeof upd.status>(null);
  const dlgStatus = upd.status?.latest ? upd.status : updSnap;
  const checkOn = !!settings?.checkUpdates;
  // after "Update now": once the restarted dashboard reports how update.sh ended, say so once
  const [updNote, setUpdNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [updStarted, setUpdStarted] = useState<number | null>(() => updateStartedAt());
  const progress = useUpdateProgress(api, updStarted);
  // the dialog shows the result itself; the corner note is for a page that was reloaded or had the dialog closed
  // a newer release: one desktop notice per version (when notifications are allowed); a click opens the update window
  useEffect(() => {
    const v = updateToAnnounce(upd.status);
    if (!v || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    markAnnounced(v);
    const note = new Notification(`⬆ Agent Monitor v${v} is available`, { body: 'Click to see what changed and update', tag: `av-update-${v}`, icon: '/favicon.svg' });
    note.onclick = () => { window.focus(); setUpdSnap(upd.status); setShowUpdate(true); note.close(); };
  }, [upd.status]);
  useEffect(() => { if (showUpdate) return; const o = updateOutcome(updateStartedAt(), upd.status?.lastRun ?? null); if (o) { setUpdNote(o); clearUpdateStarted(); } }, [upd.status, showUpdate]);
  // while an update runs the server restarts: ask often so the result shows soon after
  useEffect(() => { if (updateStartedAt() === null) return; const t = setInterval(upd.refresh, 5000); return () => clearInterval(t); }, [upd.refresh, upd.status]);
  // the server checks when the switch turns on: ask again shortly after
  useEffect(() => { upd.refresh(); if (!checkOn) return; const t = setTimeout(upd.refresh, 3000); return () => clearTimeout(t); }, [checkOn, upd.refresh]);
  const [palette, setPalette] = useState(false);
  // the floating nudges sit over the free part of the screen (never on a side panel or the rail) and the views leave room under them
  const nudgesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = () => {
      const el = nudgesRef.current; if (!el) return;
      const a = readNudgeArea();
      if (a) { el.style.setProperty('--nudge-cx', `${a.cx}px`); el.style.setProperty('--nudge-w', `${a.w}px`); }
      document.documentElement.style.setProperty('--nudge-h', `${el.children.length ? Math.ceil(el.getBoundingClientRect().height) + 24 : 0}px`);
    };
    place();
    const id = setInterval(place, 400); // panels open, close and get dragged: a cheap read, no observers on the whole app
    window.addEventListener('resize', place);
    return () => { clearInterval(id); window.removeEventListener('resize', place); };
  }, []);
  useHelperCmds(); // the helper commands with their full path, for the hints that are not inside Settings
  const [kiosk, setKiosk] = useState(false);
  const [health, setHealth] = useState<{ claudeDirOk: boolean; claudeDir: string } | null>(null);
  const [everConnected, setEverConnected] = useState(false);
  const [attnOpen, setAttnOpen] = useState(false);
  // finished turns the viewer cleared from the bell (per browser); a new turn has a new key and shows again
  const [attnCleared, setAttnCleared] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('av.attnCleared') ?? '[]') as string[]); } catch { return new Set(); } });
  // the bell counts only what is new since it was last opened (kept per browser)
  const [attnSeen, setAttnSeen] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem('av.attnSeen') ?? '[]')); } catch { return new Set(); } });
  const attnPrev = useRef(new Map<string, { status: string; notifiedAt: number }>());
  const alertSeen = useRef({ ready: false, keys: new Set<string>() });
  const presenceLast = useRef({ at: 0 });
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 15_000); return () => clearInterval(t); }, []);
  const live = useLive();
  const [plan, setPlan] = useState<{ tier: string; seat?: string; since?: string } | null>(null);
  useEffect(() => { void api.get<{ plan: { tier: string | null; seat: string | null; since: string | null } | null }>('/api/account').then(a => (setDetected(detectPlan(a.plan?.tier ?? null, a.plan?.seat ?? null)), setSeat(detectSeat(a.plan?.tier ?? null, a.plan?.seat ?? null)), setPlan(a.plan ? { tier: tierName(a.plan.tier), ...(a.plan.seat ? { seat: tierName(a.plan.seat) } : {}), ...(a.plan.since ? { since: a.plan.since } : {}) } : { tier: 'API key' }))).catch(() => {}); }, []);
  const [focusAgent, setFocusAgent] = useState<Focus | null>(null);

  useEffect(() => { void Promise.all([api.getProfile(), api.getSettings()]).then(([p, s]) => { setProfile(p); setSettings(s); setTab(tabFromHash(location.hash) ?? 'graph'); /* the graph is the one live view (a saved 'wall' from before it was removed opens it too) */ applyTheme(s.theme); }).catch(() => setProfile(null)); }, []);
  // a save that fails (the server restarting, a refused request) keeps what was there and says so, with Retry
  const [saveFail, setSaveFail] = useState<Partial<S> | null>(null);
  const patch = useCallback(async (p: Partial<S>) => {
    try { const s = await api.updateSettings(p); setSettings(s); applyTheme(s.theme); /* another tab may have changed it: the page follows what the server holds */ setSaveFail(null); return s; }
    catch { setSaveFail(p); return settingsRef.current as S; }
  }, []);

  useEffect(() => { void api.get<{ claudeDirOk: boolean; claudeDir: string }>('/api/health').then(setHealth).catch(() => {}); }, []);
  useEffect(() => { if (live.connected) setEverConnected(true); }, [live.connected]);
  const attention = notDismissed(attentionList(live.snapshot?.sessions ?? [], nowTick), attnCleared);
  // limit warnings: each shown once (this tab), then acknowledged so other tabs and later visits skip it
  const limitSeen = useRef(new Set<string>());
  useEffect(() => {
    const ws = live.snapshot?.limits?.warnings; if (!ws?.length || !settings) return;
    // limits belong to a plan: an API key never gets limit notifications (an unknown account neither, until it is known)
    const onPlan = (settings.plan ?? detected) !== null && !planDisplay(settings, detected, seat).perToken;
    deliverWarnings(ws, { enabled: settings.notifyLimits && onPlan, seen: limitSeen.current, now: Date.now(), ack: k => void api.limitWarningShown(k),
      notify: (t, w) => { let shown = false; if (settings.notifySound && document.visibilityState === 'visible') { chime('approval'); shown = true; } /* the chime only in a tab you can see, not in every open tab */ if (typeof Notification !== 'undefined' && Notification.permission === 'granted') { new Notification(`⏳ ${t.title}`, { body: t.body, tag: `av-limit-${w.key}`, icon: '/favicon.svg' }); shown = true; } return shown; } });
  }, [live.snapshot?.limits?.warnings, settings?.notifyLimits, settings?.plan, detected]);
  // desktop notifications / sound / reminders
  useEffect(() => {
    if (!live.snapshot || !settings) return;
    const notes = attentionChanges(attnPrev.current, live.snapshot.sessions, Date.now(), { approval: settings.notifyApproval, finished: settings.notifyFinished, remindMs: settings.remindEveryMin * 60_000 });
    for (const n of notes) {
      if (settings.notifySound) chimeOnce(n.kind, `${n.sessionId}:${n.kind}:${n.since}:${n.reminder ? Math.floor(Date.now() / 60_000) : ''}`); // one tab chimes, not every open one
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const { title, body } = noteText(n, live.snapshot.sessions.find(x => x.id === n.sessionId));
        const note = new Notification(title, { body, tag: `av-${n.sessionId}-${n.kind}`, icon: '/favicon.svg', requireInteraction: n.kind === 'approval' } as NotificationOptions);
        note.onclick = () => { window.focus(); setFocusAgent({ sessionId: n.sessionId, agentId: 'main' }); setTab('graph'); note.close(); };
      }
    }
    // stuck / waiting-too-long alerts (server-detected, Settings → Notifications): once per alert key
    const granted = typeof Notification !== 'undefined' && Notification.permission === 'granted';
    for (const a of alertChanges(alertSeen.current, live.snapshot.alerts ?? [], { stuck: settings.alertStuckMin > 0, waiting: settings.alertWaitMin > 0 })) {
      if (settings.notifySound) chimeOnce('approval', `alert:${a.key}`);
      if (!granted) continue;
      const note = new Notification(alertTitle(a), { body: a.text, tag: `av-alert-${a.key}`, icon: '/favicon.svg' });
      note.onclick = () => { window.focus(); setFocusAgent({ sessionId: a.sessionId, agentId: a.agentId ?? 'main' }); setTab('graph'); note.close(); };
    }
    // tell the host notifier (helper/notify.mjs) this tab has it covered, so you don't get the same alert twice
    const pr = presenceReport(presenceLast.current, Date.now(), { visible: document.visibilityState === 'visible', notify: granted });
    if (pr) sendPresence(pr);
  }, [live.snapshot, settings, nowTick]);
  // the evening day summary (Settings → Notifications, off by default): once per local day; a click opens History
  useDaySummaryNotice(settings, api.get, () => { setFocusAgent(null); setTab('history'); });
  const needsN = live.snapshot?.kpis.needsYou ?? 0;
  useEffect(() => { document.title = titleFor(needsN); setFavicon(needsN > 0); }, [needsN]);
  // settings live on the server and are shared by every open tab: pick up changes made elsewhere when this tab comes back
  useEffect(() => {
    const sync = () => { if (document.visibilityState === 'visible') void api.getSettings().then(s => { setSettings(s); applyTheme(s.theme); }).catch(() => {}); };
    window.addEventListener('focus', sync); document.addEventListener('visibilitychange', sync);
    return () => { window.removeEventListener('focus', sync); document.removeEventListener('visibilitychange', sync); };
  }, []);
  // a tab switch, from the header or a number key: closes the panels of the old tab; the graph is remembered as the view
  const goTab = (t: Tab) => {
    if (t !== tab) { setFocusAgent(null); setAttnOpen(false); }
    setTab(t);
    if (t === 'graph' && settings && settings.view !== t) void patch({ view: t });
  };
  // smart tips: Ask Claude opens the session's chat with the prompt in the box (never sent by itself)
  const askTips = (live.snapshot?.tips ?? []).some(t => t.action.kind === 'prompt');
  const chatSt = useChatStatus(askTips || tab === 'tips'); // the Library's prompts ask too
  const newChat = useChatStatus(newOpen || !!forkOf);
  const chatsBadge = useChatBadge(tab === 'chats', live.snapshot?.sessions); // the Chats button shows what runs there
  const newModels = useChatModels(newOpen || !!forkOf);
  const openNew = useCallback((id: string) => { setAttnOpen(false); goTabRef.current('chats'); setFocusAgent({ sessionId: id, agentId: 'main', pane: 'chat' }); }, []);
  const tips = useTipHandlers({ chat: chatSt, open: (sessionId, t) => { goTabRef.current('chats'); setFocusAgent({ sessionId, agentId: 'main', pane: 'chat', draft: { id: `${t.key}@${Date.now()}`, text: t.action.text, tipKey: t.key } }); } });
  // New session from a key or Ctrl K starts in the folder of the chat you have open
  const ctxCwdRef = useRef<() => string | undefined>(() => undefined);
  ctxCwdRef.current = () => (focusAgent ? live.snapshot?.sessions.find(x => x.id === focusAgent.sessionId)?.cwd : undefined);
  const goTabRef = useRef(goTab);
  goTabRef.current = goTab;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // keyboard shortcuts
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // Ctrl+K (or Cmd+K): the command palette — also from a text field, never over another dialog (pressed again, it closes)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(p => (p ? false : !modalOpen())); return; }
      // Alt+N: New session also from a text box (the chat box has the focus on Chats); by the key itself — on a Mac Alt+N is a dead key
      if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyN' && !modalOpen()) { e.preventDefault(); setNewAt({ cwd: ctxCwdRef.current() }); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      const sc = shortcutFor(e.key);
      if (!sc) return;
      if (modalOpen() && !('action' in sc && sc.action === 'help')) return; // nothing changes underneath a dialog
      e.preventDefault();
      if ('tab' in sc) goTabRef.current(sc.tab);
      else if (sc.action === 'help') setHelp(h => !h);
      else if (sc.action === 'new') setNewAt({ cwd: ctxCwdRef.current() });
      else if (sc.action === 'kiosk') setKiosk(v => !v);
      // Chats: the side panel, through its own button (the same open / close, focus and motion)
      else if (sc.action === 'panel') document.querySelector<HTMLButtonElement>('.drawer.page .dpanel')?.click();
      // read the current settings from a ref: a save inside a state updater runs twice under StrictMode
      else if (sc.action === 'theme') { const s = settingsRef.current; if (s) void patch({ theme: s.theme === 'dim' ? 'light' : 'dim' }).catch(() => {}); }
      // the search field of the screen in view: a screen marks it with [data-search]; History's is its "Search sessions" box; Usage / Toolkit have none (nothing happens)
      else if (sc.action === 'search') (document.querySelector<HTMLElement>('main [data-search]') ?? document.getElementById('session-search') ?? document.querySelector<HTMLElement>('main input[aria-label="Search sessions"]') ?? document.querySelector<HTMLElement>('[aria-label="Filter log"]'))?.focus();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  // kiosk: fullscreen, drift, auto-dim
  const idle = useRef<KioskIdle | null>(null);
  useEffect(() => {
    document.body.classList.toggle('kiosk', kiosk);
    if (!kiosk) { document.body.classList.remove('dimmed'); idle.current?.stop(); idle.current = null; if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); return; }
    void document.documentElement.requestFullscreen?.().catch(() => {});
    idle.current = new KioskIdle(d => document.body.classList.toggle('dimmed', d));
    idle.current.start();
    const drift = setInterval(() => { const m = document.querySelector('main') as HTMLElement | null; if (m) m.style.transform = `translate(${Math.round(Math.random() * 8 - 4)}px, ${Math.round(Math.random() * 8 - 4)}px)`; }, 10 * 60_000);
    // the browser's own way out of fullscreen (Esc) leaves kiosk mode too — otherwise the tabs stay hidden
    const fsOut = () => { if (!document.fullscreenElement) setKiosk(false); };
    document.addEventListener('fullscreenchange', fsOut);
    const wake = () => idle.current?.activity();
    window.addEventListener('pointermove', wake); window.addEventListener('keydown', wake);
    return () => { clearInterval(drift); document.removeEventListener('fullscreenchange', fsOut); window.removeEventListener('pointermove', wake); window.removeEventListener('keydown', wake); const m = document.querySelector('main') as HTMLElement | null; if (m) m.style.transform = ''; };
  }, [kiosk]);
  useEffect(() => { if (live.events[0]) idle.current?.activity(); }, [live.events]);

  // whatever opens a session (attention panel, activity log, a notification) also brings its card on screen
  const focusSid = focusAgent?.sessionId;
  useEffect(() => {
    if (!focusSid || !settings || tab !== 'graph') return;
    const s = live.snapshot?.sessions.find(x => x.id === focusSid);
    const f = s && revealFilter(s, settings.sessionFilter);
    if (f) void patch({ sessionFilter: f });
  }, [focusSid]);

  if (profile === undefined || !settings) return <div className="view-empty">Loading…</div>;
  // no subscription: $ is real spend — never assumed while the account is unknown
  const perToken = planDisplay(settings, detected, seat).perToken;
  if (intro) return <Onboarding api={api} detected={detected} onCancel={closeIntro} initial={profile ? { name: profile.name, retentionDays: settings.retentionDays, plan: { plan: effectivePlan(settings, detected ?? 'api'), priceUsd: settings.planPriceUsd }, checkUpdates: settings.checkUpdates } : undefined} onDone={async n => { setProfile({ name: n, createdAt: Date.now() }); setSettings(await api.getSettings()); closeIntro(); }} />;
  if (!profile) return <Onboarding api={api} detected={detected} onDone={async n => { setProfile({ name: n, createdAt: Date.now() }); setSettings(await api.getSettings()); }} />;

  const needsYou = () => attnOpen ? void window.dispatchEvent(new Event('av:attn-close')) : setAttnOpen(o => {
    if (!o) { const next = new Set(attention.map(attKey)); setAttnSeen(next); try { localStorage.setItem('av.attnSeen', JSON.stringify([...next])); } catch { /* private mode */ } }
    return !o;
  });
  const showSession = (id: string) => { setAttnOpen(false); if (tab !== 'graph') setTab('graph'); setFocusAgent({ sessionId: id, agentId: 'main' }); };

  return (
    <>
      {/* the first Tab stop: past the header and the rail, straight into the screen (the route stays, so no plain #main jump) */}
      <a className="skiplink" href="#main" onClick={e => { e.preventDefault(); document.querySelector<HTMLElement>('main')?.focus(); }}>Skip to content</a>
      <Header chats={chatsBadge} greeting={greeting()} userName={profile.name} tab={tab} onTab={goTab} snap={live.snapshot} settings={settings} onTheme={t => void patch({ theme: t })} perToken={perToken} onLimits={() => openSettings('connections')}
        update={showUpdateButton(upd.status, skipped) && upd.status?.latest ? { version: upd.status.latest.version, onOpen: () => { setUpdSnap(upd.status); setShowUpdate(true); } } : undefined}
        onAgents={() => { goTab('graph'); if (settings.sessionFilter !== 'work') void patch({ sessionFilter: 'work' }); }}
        onNeedsYou={needsYou} connected={live.connected} everConnected={everConnected} onSettings={() => openSettings()} attention={attention} attnOpen={attnOpen} attnSeen={attnSeen}
        attnPanel={attnOpen ? <AttentionPanel items={attention} onShow={showSession} onClose={() => setAttnOpen(false)} onClear={() => { const next = new Set([...attnCleared, ...attention.filter(i => i.kind === 'turn').map(attKey)].slice(-500)); setAttnCleared(next); try { localStorage.setItem('av.attnCleared', JSON.stringify([...next])); } catch { /* private mode */ } }} /> : null} />
      <main id="main" tabIndex={-1}>
        <Views tab={tab} live={live} settings={settings} patch={patch} focusAgent={focusAgent} setFocusAgent={setFocusAgent} tipHandlers={tips.handlers} onSettings={f => openSettings(f ?? 'limits')} detected={detected} seat={seat} onTab={goTab} />
      </main>
      {/* floating chat windows, one per session (not modal: the graph stays usable) */}
      <ErrorBoundary label="chat windows"><PerTokenContext.Provider value={perToken}><CostVisibleContext.Provider value={planDisplay(settings, detected, seat).showCost}>
        <ChatDock sessions={live.snapshot?.sessions ?? []} reserveRight={tab === 'graph' && focusAgent ? drawerWidth() : 0} />
      </CostVisibleContext.Provider></PerTokenContext.Provider></ErrorBoundary>
      {health && !health.claudeDirOk && <div className="banner err" role="alert">Can't read Claude Code data at {health.claudeDir} — check the ~/.claude volume in docker-compose.yml</div>}
      {settings.tips !== 'off' && <TipToast tips={live.snapshot?.tips} claim={tips.handlers.claim} onAct={tips.handlers.act} onMute={tips.handlers.mute} onAsk={tips.handlers.ask} askDisabled={tips.handlers.askDisabled} />}
      {tips.picking && <SessionPicker sessions={live.snapshot?.sessions ?? []} title={tips.picking.title} onPick={tips.pick} onNew={tips.picking.action?.kind === 'prompt' ? () => { const text = tips.picking?.action?.text; tips.cancelPick(); setNewAt({ text }); } : undefined} onClose={tips.cancelPick} />}
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      {newAt && <NewSession folders={api.folders} recipes={loadRecipes} models={newModels} defaultModel={lastModel(live.snapshot?.sessions ?? [], newModels)} status={newChat} browse={api.browseFolders} start={api.newSession}
        startCloud={api.startCloud} onCloud={c => { setNewOpen(false); showCloud(c.id); goTab('chats'); }}
        sessions={live.snapshot?.sessions ?? []} history={cwd => api.sessions({ cwd, limit: 8 })} send={api.chat} onOpen={id => { setNewOpen(false); openNew(id); }} initialCwd={newAt.cwd} initialText={newAt.text} initialModel={newAt.model} initialMode={newAt.mode} initialEffort={newAt.effort as ChatEffort | undefined} retry={newAt.retry} initialName={newAt.name} initialCont={newAt.cont} submit={j => { setNewOpen(false); addPending(j); }} onClose={() => setNewOpen(false)} />}
      {remoteOf && (() => { const s = live.snapshot?.sessions.find(x => x.id === remoteOf); return <RemoteControl session={s ? { id: s.id, name: s.name, kind: s.kind, status: s.status, remoteUrl: s.remoteUrl } : { id: remoteOf, name: 'this session' }} status={newChat} connect={api.remoteSession} onClose={() => setRemoteOf(null)} />; })()}
      {forkOf && <ForkSession session={forkOf} models={newModels} status={newChat} fork={api.forkSession} onStarted={(id, cwd) => { setForkOf(null); addPending({ cwd, text: '', run: async () => ({ id }) }); }} onClose={() => setForkOf(null)} />}
      <CommandPalette open={palette} onClose={() => setPalette(false)} sessions={live.snapshot?.sessions ?? []} loadHistory={() => api.sessions({ limit: 1000 })} theme={settings.theme} on={{ open: (sid, aid) => { setAttnOpen(false); if (tab !== 'graph' && tab !== 'chats') setTab('graph') /* on Chats it opens there */; setFocusAgent({ sessionId: sid, agentId: aid }); }, replay: (id, at) => { goTab('history'); window.dispatchEvent(new CustomEvent(REPLAY_EVENT, { detail: at ? { id, at } : id })); }, tab: goTab, settings: openSettings, theme: () => void patch({ theme: settings.theme === 'dim' ? 'light' : 'dim' }).catch(() => {}), help: () => setHelp(true), newSession: () => setNewAt({ cwd: ctxCwdRef.current() }) }} />
      {/* the bottom nudges share one stack, so two of them never sit on top of each other */}
      <div className="nudges" ref={nudgesRef}>
        {pending.map((j, i) => <PendingStart key={j.key} job={j} onEdit={j.text ? r => { dropPending(j.key); setNewAt({ cwd: j.cwd, text: j.text, retry: r, ...(j.name ? { name: j.name } : {}), ...(j.contId && j.cont ? { cont: { id: j.contId, name: j.cont } } : {}) }); } : undefined} sessions={live.snapshot?.sessions ?? []} attach={api.chatAttach}
          // only the newest start opens its chat by itself: an older one that comes up later never pulls you away
          onReady={id => { dropPending(j.key); if (i === pending.length - 1) openNew(id); }} onDismiss={() => dropPending(j.key)} />)}
        <IndexProgress />
        {/* not under the open update window: it says the same */}
        {!showUpdate && <UpdateNudge status={upd.status} skipped={skipped} onOpen={() => { setUpdSnap(upd.status); setShowUpdate(true); }} />}
        {saveFail && <div className="banner nudge" role="alert"><span>⚠ Couldn't save that change — Agent Monitor didn't answer.</span>
          <button type="button" className="btn pri" onClick={() => void patch(saveFail)}>Retry</button><button type="button" className="btn" onClick={() => setSaveFail(null)}>Dismiss</button></div>}
        <NotifyNudge />
        {/* names the plan in force: a plan picked by hand (not yet confirmed) is not called "detected" */}
        {!settings.planConfirmed && plan && detected && (() => { const inForce = effectivePlan(settings, detected); return <PlanConfirmBanner planLabel={PLANS.find(p => p.id === inForce)?.label ?? 'your plan'} detected={inForce === detected} onConfirm={() => void patch({ planConfirmed: true })} onChange={() => openSettings('limits')} />; })()}
      </div>
      {showSettings && <Settings api={api} profile={profile} settings={settings} detected={detected} seat={seat} focus={settingsFocus} onClose={() => setShowSettings(false)}
        onChange={(s, p) => { setSettings(s); applyTheme(s.theme); if (p) setProfile(p); }} limits={live.snapshot?.limits} sessions={live.snapshot?.sessions} update={{ ...upd, open: () => { setShowSettings(false); setUpdSnap(upd.status); setShowUpdate(true); } }} />}
      {showUpdate && dlgStatus?.latest && <UpdateDialog status={dlgStatus} onClose={() => setShowUpdate(false)} onLater={() => { skipVersion(dlgStatus.latest!.version); setSkipped(dlgStatus.latest!.version); setShowUpdate(false); }}
        onUpdateNow={async () => { await api.runUpdate(); const t = Date.now() - 2000; markUpdateStarted(t); setUpdStarted(t); }}
        progress={progress} onReload={() => { clearUpdateStarted(); location.reload(); }} />}
      {updNote && <div className={`updnote ${updNote.ok ? 'ok' : 'fail'}`} role="status"><span>{updNote.text}</span><button className="limwarn-x" aria-label="Dismiss" onClick={() => setUpdNote(null)}>✕</button></div>}
    </>
  );
}

/** the model of the session used most recently, when the account offers it (New session preselects it) */
function lastModel(sessions: LiveSession[], models: { id: string }[]): string | undefined {
  const m = [...sessions].sort((a, b) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0)).map(x => x.model).find(Boolean);
  return m && models.some(x => x.id === m) ? m : models[0]?.id;
}

/** a few ready prompts from the Tips library, to start from */
const loadRecipes = () => api.tipLibrary().then(r => r.entries.filter(e => e.kind === 'recipe' && e.action?.kind === 'prompt').map(e => ({ title: e.title, text: e.action!.text })));

/** The side panel's width (it can be dragged), so the chat windows dock left of it. */
function drawerWidth() {
  const w = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--drawerw'), 10);
  return Number.isFinite(w) && w > 0 ? w : 480;
}

function NotifyNudge() {
  const [hide, setHide] = useState(() => { try { return localStorage.getItem('av-notify-nudge') === 'no'; } catch { return false; } });
  // read on every render: permission given in Settings or the browser's own site settings hides the nudge without a reload
  const [, setAsked] = useState(0);
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'denied';
  if (hide || perm !== 'default') return null;
  const dismiss = () => { setHide(true); try { localStorage.setItem('av-notify-nudge', 'no'); } catch { /* ignore */ } };
  return (
    <div className="banner nudge" role="status">
      🔔 Get a desktop notification when an agent needs your approval — so you never miss one.
      <button className="btn pri" onClick={() => void Notification.requestPermission().then(p => { setAsked(n => n + 1); if (p !== 'default') dismiss(); })}>Turn on</button>
      <button className="btn" onClick={dismiss}>Not now</button>
    </div>
  );
}
