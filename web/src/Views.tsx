import { bridgeCmd, useHelperCmds } from './installCmd';
import { HelperOff } from './components/ChatBox';
import type { PlanId } from '@av/shared';
import { Scheduled } from './screens/Scheduled';
import { useChatStatus } from './components/SessionChat';
import { Tips } from './screens/Tips';
import { Chats, type CloudApi, type FolderApi } from './screens/Chats';

const cloudApi: CloudApi = { list: api.cloudSessions, send: api.cloudSend, remove: api.cloudRemove };
const chatFolders: FolderApi = { load: api.chatFolders, add: api.addChatFolder, update: api.updateChatFolder, remove: api.removeChatFolder, move: api.moveToChatFolder, projectColor: api.setProjectColor };
import { CostVisibleContext, PerTokenContext, planDisplay, type DetectedSeat } from './plan';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BUCKETS, bucketOf } from './sessionStatus';
import { useCallback, useMemo, useEffect, useState } from 'react';
import type { Settings } from '@av/shared';
import type { Tab } from './components/Header';
import type { useLive } from './useLive';
import { api } from './api';
import { GraphView } from './views/GraphView';
import { History } from './screens/History';
import { Usage, usageUrl, type UsageReport } from './screens/Usage';
import { Toolkit, type ToolkitData, type AccountData } from './screens/Toolkit';
import { ClaudeConfig, type ConfigApi } from './screens/ClaudeConfig';

/** Claude Code → Settings: through the chat helper (the server proxies) */
const configApi: ConfigApi = {
  readSettings: s => api.claudeSettings(s), writeSettings: b => api.writeClaudeSettings(b), folders: () => api.folders(),
  memoryList: cwd => api.claudeMemory(cwd), memoryRead: (p, cwd) => api.claudeMemoryFile(p, cwd), memoryWrite: b => api.writeClaudeMemoryFile(b),
  mcpList: cwd => api.claudeMcp(cwd), mcpAdd: b => api.addClaudeMcp(b), mcpRemove: b => api.removeClaudeMcp(b),
  pluginList: cwd => api.claudePlugins(cwd), pluginAction: b => api.claudePluginAction(b), marketplaceAction: b => api.claudeMarketplace(b),
  defsList: cwd => api.claudeDefs(cwd), defRead: (p, cwd) => api.claudeDef(p, cwd), defWrite: b => api.writeClaudeDef(b), defDelete: b => api.deleteClaudeDef(b),
  readHooks: s => api.claudeHooks(s), writeHooks: b => api.writeClaudeHooks(b),
};
import { Analysis } from './screens/Analysis';
import { HistorySession } from './screens/HistorySession';
import { AgentDrawer } from './components/AgentDrawer';
import { SessionFilter, SessionSearch, filterSessions, EmptyFilter } from './components/SessionFilter';
import { REPLAY_EVENT, readReplayDetail, type ReplayFocus } from './components/CommandPalette';
import type { TipHandlers } from './tipHandlers';

export interface ViewProps {
  tab: Tab; live: ReturnType<typeof useLive>; settings: Settings; patch: (p: Partial<Settings>) => Promise<Settings>;
  focusAgent: Focus | null; setFocusAgent: (f: Focus | null) => void;
  /** open Settings: on the plan (default) or on Connections (where the limits helper is installed) */
  onSettings?: (focus?: 'limits' | 'connections') => void;
  /** the plan detected from the account (the default when none is chosen); null while the account is unknown */
  detected?: PlanId | null;
  /** a Team seat read from the account: prices the plan until one is typed */
  seat?: DetectedSeat | null;
  /** switch tabs (from App: closes the old tab's panels like a click) */
  onTab?: (t: Tab) => void;
  /** smart tips: what a tip's buttons do (App owns them: the toast and the Tips tab use them too) */
  tipHandlers?: TipHandlers;
}

/** what the side panel opens on: a session or agent, optionally one exact event, a tab, or a chat draft (Ask Claude) */
export interface Focus { sessionId: string; agentId: string; eventId?: string; pane?: 'chat' | 'details' | 'activity'; /** Ask Claude */ draft?: { id: string; text: string; tipKey: string } }

/** why a scheduled task cannot be stopped from here, or nothing */
function stopWhy(st: ReturnType<typeof useChatStatus>): string | undefined {
  if (!st) return undefined;
  if (!st.available) return `Start the chat helper (${bridgeCmd()}) to stop tasks from here`;
  return st.stops ? undefined : 'The installed hook cannot stop tasks yet: run the install command in Settings → Connections again';
}

/** before the first live snapshot (page load, or the server not reachable yet) */
function Connecting() {
  return <div className="view-empty" role="status"><div><h2>Connecting to Agent Monitor…</h2>Sessions show up as soon as the live connection is open.</div></div>;
}

export function Views({ tab, live, settings, patch, focusAgent, setFocusAgent, onSettings, detected = null, seat = null, onTab, tipHandlers }: ViewProps) {
  const schedSt = useChatStatus(tab === 'scheduled');
  const cfgSt = useChatStatus(tab === 'config');
  const helperCmds = useHelperCmds();
  // Claude Code's files are read and written by the chat helper: its state for that screen, in the chat's own words
  const cfgHelper = !cfgSt ? undefined : !cfgSt.available ? { ok: false, notice: <HelperOff reason={cfgSt.reason} cmd={helperCmds.bridge} /> }
    : cfgSt.outdated ? { ok: true, notice: <small className="chat-hint warnc">The chat helper was started from an older version of Agent Monitor — restart it so every section here works: <code>{helperCmds.bridge}</code></small> } : { ok: true };
  // one reading of the plan for every screen: price wording, $ as spend or API-equivalent, limits or not
  const plan = planDisplay(settings, detected, seat);
  const all = live.snapshot?.sessions ?? [];
  /** no snapshot yet: the live screens wait instead of saying there is nothing */
  const connecting = !live.snapshot;
  const [q, setQ] = useState('');
  // filtered once per content change (not per socket message): the graph's layout memo keys on this array
  const quarter = Math.floor(Date.now() / 15_000), allKey = JSON.stringify(all);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sessions = useMemo(() => filterSessions(all, settings.sessionFilter, quarter * 15_000, q), [allKey, settings.sessionFilter, q, quarter]);
  const [closing, setClosing] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const close = useCallback(() => { setClosing(true); setTimeout(() => { setFocusAgent(null); setClosing(false); }, 200); }, [setFocusAgent]);
  const loadToolkit = useCallback(() => api.get<ToolkitData>('/api/toolkit?days=30'), []);
  const loadAccount = useCallback(() => api.get<AccountData>('/api/account'), []);
  const loadEvents = useCallback((q: { sessionId: string; agentId: string; limit: number }) => api.events(q), []);
  useEffect(() => { setClosing(false); }, [focusAgent?.agentId, focusAgent?.sessionId]);
  // the command palette opens a History session's replay (App switches to the History tab)
  // (a conversation search hit also says where to land: the agent journal at that event)
  const [historyAt, setHistoryAt] = useState<{ key: number; at: ReplayFocus } | undefined>(undefined);
  useEffect(() => { const h = (e: Event) => { const d = readReplayDetail((e as CustomEvent<unknown>).detail); if (d) { setHistoryId(d.id); setHistoryAt(d.at ? { key: e.timeStamp || Date.now(), at: d.at } : undefined); } }; window.addEventListener(REPLAY_EVENT, h); return () => window.removeEventListener(REPLAY_EVENT, h); }, []);
  const fs = focusAgent ? all.find(s => s.id === focusAgent.sessionId) : undefined;
  const fa = fs?.agents.find(a => a.id === focusAgent!.agentId);
  const live3 = tab === 'graph';
  // Ask Claude: a prompt for the chat box (in Chats), never sent by itself
  const draft = focusAgent?.draft ? { id: focusAgent.draft.id, text: focusAgent.draft.text, onSent: () => { const k = focusAgent.draft!.tipKey; if (!k.startsWith('lib:')) tipHandlers?.act(k, 'acted'); setFocusAgent({ ...focusAgent, draft: undefined }); } } : undefined;
  // the side panel only reads: replying opens the session on the Chats screen
  const reply = (id: string) => { onTab?.('chats'); setFocusAgent({ sessionId: id, agentId: 'main', pane: 'chat' }); };
  // clicking empty space next to the panel closes it (clicks on nodes/controls switch or act instead)
  const counts = { you: 0, work: 0, quiet: 0, all: all.length } as Record<Settings['sessionFilter'], number>;
  for (const x of all) counts[bucketOf(x, Date.now())]++;
  const closeOnEmpty = (e: React.MouseEvent) => {
    if (!focusAgent) return;
    if ((e.target as HTMLElement).closest('.node,button,input,select,a,label,.sfilt,[role=button],.collapse,.tchips,.donebadge')) return;
    close();
  };

  return (
    <PerTokenContext.Provider value={plan.perToken}><CostVisibleContext.Provider value={plan.showCost}>
      <section className={`view ${tab === 'graph' ? 'on' : ''}`} id="vD" onClick={closeOnEmpty}>
        {tab === 'graph' && <>
          <h1 className="sr-only">Agents</h1>
          <div className="sbar"><SessionFilter sessions={all} query={q} value={settings.sessionFilter} onChange={v => void patch({ sessionFilter: v })} /><SessionSearch value={q} onChange={setQ} /></div>
          {q && !sessions.length && <NoMatch q={q} filter={settings.sessionFilter} inAll={filterSessions(all, 'all', Date.now(), q).length} onAll={() => void patch({ sessionFilter: 'all' })} onClear={() => setQ('')} />}
          {!q && !sessions.length && all.length > 0 && <EmptyFilter filter={settings.sessionFilter} counts={counts} onPick={f => void patch({ sessionFilter: f })} />}
          {connecting ? <Connecting /> : !(q && !sessions.length) && !(!q && !sessions.length && all.length > 0) && <GraphView sessions={sessions} events={live.events} alerts={live.snapshot?.alerts} tips={live.snapshot?.tips} onTip={t => t.sessionId && setFocusAgent({ sessionId: t.sessionId, agentId: 'main', pane: 'details' })} selected={focusAgent ? `${focusAgent.sessionId}/${focusAgent.agentId}` : null}
            onSelect={(s, a) => (focusAgent?.sessionId === s && focusAgent.agentId === a ? close() : setFocusAgent({ sessionId: s, agentId: a }))} />}
        </>}
      </section>
      <section className={`view ${tab === 'chats' ? 'on' : ''}`} id="vC">
        {tab === 'chats' && <h1 className="sr-only">Chats</h1>}
        {tab === 'chats' && (connecting ? <Connecting /> : <Chats sessions={all} events={live.events} loadEvents={loadEvents} focus={focusAgent} onFocus={setFocusAgent} folders={chatFolders} onArchive={id => api.removeSession(id)} draft={draft} cloud={cloudApi} />)}
      </section>
      <section className={`view ${tab === 'scheduled' ? 'on' : ''}`} id="vS">
        {tab === 'scheduled' && (connecting ? <Connecting /> : <Scheduled sessions={all} onOpen={id => { onTab?.('graph'); setFocusAgent({ sessionId: id, agentId: 'main' }); }}
          onStop={api.stopSchedule} stopWhy={stopWhy(schedSt)} />)}
      </section>
      <section className={`view ${tab === 'tips' ? 'on' : ''}`} id="vT">
        {tab === 'tips' && tipHandlers && <Tips tips={live.snapshot?.tips} sessions={all} handlers={tipHandlers} onOpenSession={id => { onTab?.('graph'); setFocusAgent({ sessionId: id, agentId: 'main', pane: 'details' }); }} />}
      </section>
      <section className={`view ${tab === 'history' ? 'on' : ''}`} id="vH">
        {tab === 'history' && (historyId ? <HistorySession key={historyAt ? `${historyId}@${historyAt.key}` : historyId} api={api} id={historyId} at={historyAt?.at} onBack={() => { setHistoryId(null); setHistoryAt(undefined); }} live={all.find(x => x.id === historyId)} retentionDays={settings.retentionDays} onReply={reply} /> : <History api={api} retentionDays={settings.retentionDays} onOpen={setHistoryId} live={all} />)}
      </section>
      <section className={`view ${tab === 'usage' ? 'on' : ''}`} id="vU">
        {tab === 'usage' && <Usage load={days => api.get<UsageReport>(usageUrl(days))} limits={live.snapshot?.limits} budget={settings.dailyBudgetUsd} onBudget={v => void patch({ dailyBudgetUsd: v })} retentionDays={settings.retentionDays} onSettings={() => onSettings?.()} onEnableLimits={() => onSettings?.('connections')} plan={plan} onOpenSession={id => { setHistoryId(id); onTab?.('history'); }} />}
      </section>
      <section className={`view ${tab === 'analysis' ? 'on' : ''}`} id="vA">
        {tab === 'analysis' && <Analysis load={api.get} retentionDays={settings.retentionDays} limits={live.snapshot?.limits} plan={plan} onSettings={() => onSettings?.()} onOpenSession={id => { setHistoryId(id); onTab?.('history'); }} />}
      </section>
      <section className={`view ${tab === 'config' ? 'on' : ''}`} id="vCfg">
        {tab === 'config' && <ClaudeConfig api={configApi} helper={cfgHelper} />}
      </section>
      <section className={`view ${tab === 'toolkit' ? 'on' : ''}`} id="vT">
        {tab === 'toolkit' && <Toolkit tips={live.snapshot?.tips} tipHandlers={tipHandlers} loadToolkit={loadToolkit} loadAccount={loadAccount} plan={plan.label ? plan : undefined} retentionDays={settings.retentionDays} onOpenSession={id => { setHistoryId(id); onTab?.('history'); }} />}
      </section>
      {live3 && fs && fa && <ErrorBoundary key={`eb-${fs.id}/${fa.id}`} label="panel"><AgentDrawer key={`${fs.id}/${fa.id}`} highlightId={focusAgent?.eventId} session={fs} agent={fa} liveEvents={live.events} loadEvents={loadEvents} onClose={close} closing={closing} onOpenAgent={id => setFocusAgent({ sessionId: fs.id, agentId: id })}
          tips={live.snapshot?.tips?.filter(t => t.sessionId === fs.id)} onTipAct={tipHandlers?.act} onTipMute={tipHandlers?.mute} onTipAsk={tipHandlers?.ask} tipAskDisabled={tipHandlers?.askDisabled}
          pane={focusAgent?.pane} draft={draft} onReply={reply} /></ErrorBoundary>}
    </CostVisibleContext.Provider></PerTokenContext.Provider>
  );
}

const GROUP_NAME: Record<string, string> = Object.fromEntries([...BUCKETS.map(b => [b.key, b.label]), ['all', 'All']]);
/** Empty search result: say where we looked and offer the obvious next step. */
function NoMatch({ q, filter, inAll, onAll, onClear }: { q: string; filter: string; inAll: number; onAll: () => void; onClear: () => void }) {
  return (
    <div className="nomatch">
      <h2>No session matches “{q}”{filter !== 'all' ? <> in {GROUP_NAME[filter]}</> : null}</h2>
      <p>Search looks at the name, folder, branch and id.</p>
      <div className="nm-b">
        {filter !== 'all' && inAll > 0 && <button className="btn pri" onClick={onAll}>Show {inAll} match{inAll === 1 ? '' : 'es'} in All</button>}
        <button className="btn" onClick={onClear}>Clear search</button>
      </div>
    </div>
  );
}
