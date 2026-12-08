import { Fragment } from 'react';
import type { LiveSnapshot, Settings } from '@av/shared';
import { Logo } from './Logo';
import { REPO_URL, NPM_URL } from '../repo';
import { Icon } from './icons';
import { ktok, usd } from '../format';
import { AttentionChip } from './AttentionPanel';
import { scheduledCount } from '../screens/Scheduled';
import type { AttItem } from '../attention';
import '../styles/header.css';
import { limitRows, pctShown } from './LimitsBar';
import type { ChatBadge } from '../chatBadge';
import { bucketOf } from '../sessionStatus';

export type Tab = 'graph' | 'chats' | 'scheduled' | 'tips' | 'usage' | 'analysis' | 'toolkit' | 'history' | 'config';
export const TABS: [Tab, string, string][] = [['graph', 'Agents', 'graph'], ['chats', 'Chats', 'chats'], ['scheduled', 'Scheduled tasks', 'scheduled'], ['tips', 'Tips', 'tips'], ['usage', 'Usage', 'usage'], ['analysis', 'Analysis', 'analysis'], ['toolkit', 'Extensions', 'toolkit'], ['history', 'Sessions', 'history'], ['config', 'Claude Code', 'config']];

interface Props {
  tab: Tab; onTab: (t: Tab) => void; snap: LiveSnapshot | null; settings: Settings; onTheme: (t: 'light' | 'dim') => void;
  plan?: { tier: string; seat?: string; since?: string } | null; /** billed per token: $ is real spend */ perToken?: boolean; /** open Settings at Plan & limits */ onLimits?: () => void; onNeedsYou: () => void; /** open the keyboard shortcut list */ onHelp?: () => void; connected: boolean; /** false until the first live connection: then it is "Connecting…", not "Reconnecting…" */ everConnected?: boolean; onSettings: () => void;
  attention: AttItem[]; attnOpen: boolean;
  /** attention items already seen in the bell's panel */
  attnSeen?: Set<string>;
  /** the Agents button in the rail: open Agents on the Working filter */
  onAgents?: () => void;
  /** a newer release found by the opt-in update check: the header shows an Update button */
  update?: { version: string; onOpen: () => void };
  /** the bell's panel, shown under it */
  attnPanel?: React.ReactNode;
  greeting?: string; userName?: string;
  /** chats running from the dashboard (shown on the Chats button while you are elsewhere) */
  chats?: ChatBadge;
}

export function Header({ tab, onTab, snap, settings, onTheme, plan, perToken = false, onLimits, onNeedsYou, onHelp, connected, everConnected = true, onSettings, attention, attnOpen, attnSeen, attnPanel, greeting, userName, update, onAgents, chats }: Props) {
  const k = snap?.kpis;
  return (
    <header>
      <div className="logo" style={{ display: 'flex', alignItems: 'center', gap: 9 }}><Logo /><span title="Agent Monitor for Claude Code">Agent Monitor</span></div>
      <nav className="tabs rail" aria-label="Views">
        {(() => {
          const working = (snap?.sessions ?? []).filter(x => bucketOf(x, Date.now()) === 'work').length; // the Working tab's own rule (No response included)
          const sched = scheduledCount(snap?.sessions);
          const fresh = (snap?.tips ?? []).filter(t => t.isNew).length;
          const away = tab !== 'chats'; // what runs or finished is news only while you are elsewhere; who waits for you is shown always
          const chatsTip = chats ? [chats.needs ? `${chats.needs} waiting for you` : '', away && chats.running ? `${chats.running} chat${chats.running === 1 ? '' : 's'} working` : '', away && chats.done ? `${chats.done} finished` : ''].filter(Boolean).join(' · ') : '';
          return TABS.map(([id, label, ic], i) => (
            <button key={id} data-label={label} className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => (id === 'graph' && onAgents ? onAgents() : onTab(id))} title={(id === 'graph' && working > 0 ? `${label} — ${working} session${working === 1 ? '' : 's'} working` : id === 'scheduled' && sched > 0 ? `${label} — ${sched} scheduled` : id === 'chats' && chatsTip ? `${label} — ${chatsTip}` : id === 'tips' && fresh > 0 ? `${label} — ${fresh} new tip${fresh === 1 ? '' : 's'}` : label) + ` · key ${i + 1}`}><Icon name={ic} />{label}
              {id === 'graph' && working > 0 && <span className="tabbadge" aria-hidden="true">{working}</span>}
              {id === 'chats' && chats && (chats.needs > 0
                ? <span className="tabbadge wait" aria-hidden="true">{chats.needs}</span>
                : away && (chats.running > 0
                  ? <span className="tabbadge" aria-hidden="true">{chats.running}</span>
                  : chats.done > 0 && <span className="tabbadge done" aria-hidden="true" />))}
              {id === 'scheduled' && sched > 0 && <span className="tabbadge sched" aria-hidden="true">{sched}</span>}
              {id === 'tips' && fresh > 0 && <span className="tabbadge tips" aria-hidden="true">{fresh}</span>}</button>
          ));
        })()}
        <a className="railgh" href={REPO_URL} target="_blank" rel="noopener noreferrer" aria-label="Agent Monitor on GitHub" data-label="Agent Monitor on GitHub">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>
        </a>
        <a className="railgh railnpm" href={NPM_URL} target="_blank" rel="noopener noreferrer" aria-label="Agent Monitor on npm" data-label="Agent Monitor on npm">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path className="p-box" d="M2.5 6.2v5.6L8 14.5l5.5-2.7V6.2M8 8.9v5.6" />
            <path className="p-lid" d="M2.5 6.2L8 8.9l5.5-2.7L8 3.5z" />
          </svg>
        </a>
      </nav>
      <div className="kpis">
        {(() => {
          const ss = snap?.sessions ?? [];
          const open = ss.filter(x => x.status !== 'ended').length;
          const working = ss.filter(x => bucketOf(x, Date.now()) === 'work').length;
          const subs = ss.reduce((n, x) => n + x.agents.filter(a => a.id !== 'main' && a.status === 'running').length, 0);
          return <>
            <div className={`kpi inl kpi-sess${working ? ' on' : ''}`} title={`${working} of ${open} open session${open === 1 ? '' : 's'} working right now`}><i>Working</i><b className="mono">{working}<span className="kpi-of"> / {open} open</span></b></div>
            <div className="kpi inl kpi-subs" title={`${subs} sub-agent${subs === 1 ? '' : 's'} working right now, in all sessions`}><i>Sub-agents</i><b className={`mono ${subs ? 'kpi-live' : ''}`}>{subs}</b></div>
          </>; })()}
        <div className="kpi inl kpi-tpm" title="New tokens per minute (input + output + cache writes), all sessions. Cache reads are not counted."><i>Tokens / min</i><b className="mono">{ktok(k?.tokensPerMin ?? 0)}</b></div>
        {perToken
          ? <div className="kpi" title="All sessions, today only — billed per token, so this is real spend."><b className="mono">{usd(k?.costTodayUsd ?? 0)}</b><i>Today</i></div>
          : (() => {
            // on a plan the dollars are not spend: the header shows the plan's limits instead (dollars stay on Usage)
            const l = snap?.limits;
            if (!l || !(l.fiveHour || l.sevenDay)) return <div className="kpi"><button className="limchip off" onClick={() => onLimits?.()} title="Show your plan's 5-hour / weekly limits here (the same numbers as /usage)">Enable</button><i>Plan limits</i></div>;
            const now = Date.now(), live = (x?: { usedPct: number; resetsAt: number }) => (x && x.resetsAt > now ? x.usedPct : 0); // a window past its reset counts as reset
            const top = Math.max(live(l.fiveHour), live(l.sevenDay));
            const part = (n: string, x?: { usedPct: number; resetsAt: number }) => x && (x.resetsAt > now ? `${n} ${pctShown(x.usedPct)}%` : `${n} reset`);
            const txt = [part('5h', l.fiveHour), part('wk', l.sevenDay)].filter(Boolean).join(' · ');
            // the tooltip lists every row `/usage` shows, with Claude Code's own names (per-model weeks too), % floored like it
            const full = limitRows(l).map(r => `${r.title}: ${r.window.resetsAt > now ? `${pctShown(r.window.usedPct)}% used` : 'reset'}`).join('\n');
            // one meter row per window: name, a text-free bar, % (textContent still reads "5h 67% · wk 43%")
            const row = (k: string, x?: { usedPct: number; resetsAt: number }) => { if (!x) return null; const p = Math.min(100, Math.max(0, live(x)));
              return <span key={k} className="lrow"><span className="ln">{k}</span><span className={`lbm ${p >= 95 ? 'hot' : p >= 80 ? 'warn' : ''}`} aria-hidden="true"><span style={{ width: `${p}%` }} /></span> <span className="lv">{x.resetsAt > now ? `${pctShown(x.usedPct)}%` : 'reset'}</span></span>; };
            const rows = [row('5h', l.fiveHour), row('wk', l.sevenDay)].filter(Boolean);
            return <div className="kpi kpi-lim"><button className={`limchip ${top >= 95 ? 'hot' : top >= 80 ? 'warn' : ''} ${l.stale ? 'stale' : ''}`} onClick={() => onTab('analysis')} aria-label={`Plan limits: ${txt.replace(/ · /g, ' ')}` /* the dot between rows is hidden on screen: the name holds only the words you see */} title={`${full}\n— the same numbers as /usage${l.stale ? ' (not updated for a while)' : ''}`}>{rows.map((r, i) => <Fragment key={i}>{i > 0 && <>{' '}<span className="lsep">· </span></>/* the space stays when the dot is hidden: the visible words match the name */}{r}</Fragment>)}</button></div>;
          })()}
      </div>
      {update && <button className="updbtn" onClick={update.onOpen} title="A newer Agent Monitor release is out — see what changed"><span aria-hidden="true">⬆ </span>Update to v{update.version}</button>}
      {(() => { const dim = settings.theme === 'dim'; const next = dim ? 'light' : 'dim';
        return <button className="iconbtn" onClick={() => onTheme(next)} aria-label={`Switch to ${next} theme`} title={`${dim ? 'Light' : 'Dim'} theme (T)`}><Icon name={dim ? 'sun' : 'moon'} /></button>; })()}
      <span className="bellwrap"><AttentionChip items={attention} seen={attnSeen} open={attnOpen} onToggle={onNeedsYou} />{attnPanel}</span>
      <button className="iconbtn" onClick={onSettings} aria-label="Settings" title="Settings"><Icon name="settings" /></button>
      {/* only shown when the live connection drops */}
      {!connected && (() => { const t = everConnected ? 'Reconnecting…' : 'Connecting…'; return <span className="conn down" role="status" title={everConnected ? 'The live connection dropped — reconnecting…' : 'Connecting to the live feed…'}>{t}</span>; })()}
      {userName && (() => { const hello = greeting ?? '', name = userName; return (
        <div className="hgreet" title={hello}>
          <span className="av" aria-hidden="true">{(name ?? '?').trim().charAt(0).toUpperCase()}</span>
          <span className="hg-t"><b>{name}</b></span>
        </div>); })()}
    </header>
  );
}
