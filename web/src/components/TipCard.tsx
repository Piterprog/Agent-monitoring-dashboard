import { Fragment, useState } from 'react';
import type { Tip } from '@av/shared';
import { api } from '../api';

export type TipAct = (key: string, action: 'dismiss' | 'snooze' | 'acted' | 'shown') => void;

interface Props {
  tip: Tip;
  onAct: TipAct;
  onMute: (rule: string) => void;
  /** Ask Claude: put the prompt in a session's chat (only for prompts) */
  onAsk?: (tip: Tip) => void;
  /** why Ask Claude cannot run now (shown as its tooltip; the button is disabled) */
  askDisabled?: string;
  /** the toast: no "Don't show" link, tighter */
  compact?: boolean;
  /** the session it belongs to, shown on the Tips screen */
  sessionLabel?: React.ReactNode;
  /** the sessions it fired in (Tips → For you now), under the reason */
  sessions?: React.ReactNode;
  /** an allow-rule tip's Add rule (the chat helper writes it to ~/.claude/settings.json) */
  addRule?: (rule: string) => Promise<{ added: boolean }>;
}

/** a command wraps only between words or after "@" — never inside a name like claude-plugins-official (Copy copies the real text) */
const unbroken = (t: string) => t.split(/(\s+|@)/).map((x, i) => (x === '@' ? <Fragment key={i}>@<wbr /></Fragment> : /^\s+$/.test(x) || !x ? x : <span key={i} className="tc-nw">{x}</span>));

const LEVEL: Record<Tip['level'], string> = { urgent: 'Now', tip: 'Tip', idea: 'Idea' };

/** One tip: the habit, the reason from your own data, one action (Copy / Ask Claude / Open), Docs · Not now · Got it. */
/** a tip's links come from the server: only a dashboard route, and only an https page on Claude's own docs hosts */
const ROUTE = /^#\/[\w\-/]*$/;
const DOCS = /^https:\/\/(?:code\.claude\.com|docs\.claude\.com|docs\.anthropic\.com|claude\.ai)\/[\w\-./#?=&%]*$/;

export function TipCard({ tip, onAct, onMute, onAsk, askDisabled, compact, sessionLabel, sessions, addRule = api.addAllowRule }: Props) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  // Add rule: ask → (busy) → added / already there / error
  const [rule, setRule] = useState<{ ask?: boolean; busy?: boolean; done?: 'added' | 'there'; error?: string }>({});
  const a = tip.action;
  const copy = () => {
    void navigator.clipboard?.writeText(a.text).then(() => { setCopied('ok'); onAct(tip.key, 'acted'); }, () => setCopied('fail'));
    setTimeout(() => setCopied('idle'), 1600);
  };
  const canAdd = tip.rule === 'allow-rule' && a.kind === 'command' && /^Bash\(.+ \*\)$/.test(a.text);
  const add = () => {
    setRule({ ask: true, busy: true });
    let p: Promise<{ added: boolean }>; try { p = Promise.resolve(addRule(a.text)); } catch (e) { p = Promise.reject(e); }
    void p.then(r => { setRule({ done: r.added ? 'added' : 'there' }); onAct(tip.key, 'acted'); }, (e: unknown) => setRule({ ask: true, error: e instanceof Error ? e.message : 'could not add it' }));
  };
  return (
    <article className={`tipcard lv-${tip.level}${compact ? ' compact' : ''}`} aria-label={`Tip: ${tip.title}`}>
      <div className="tc-h">
        <span className="tc-i" aria-hidden="true">💡</span>
        <span className={`tc-lv lv-${tip.level}`}>{LEVEL[tip.level]}</span>
        {sessionLabel && <span className="tc-s">{sessionLabel}</span>}
      </div>
      <h3 className="tc-t">{tip.plugin ? `Plugin: ${tip.plugin.name}` : tip.title}</h3>
      {tip.plugin && <div className="tc-plug"><span>{tip.plugin.description}</span></div>}
      <p className="tc-why">{tip.why}</p>
      {sessions}
      {a.kind !== 'open' && <div className="tc-act">
        <code className={`tc-code${a.kind === 'prompt' ? ' prompt' : ''}`}>{a.kind === 'prompt' ? a.text : unbroken(a.text)}</code>
        <div className="tc-btns">
          {a.kind === 'prompt' && onAsk && <button type="button" className="btn tiny primary" onClick={() => onAsk(tip)} disabled={!!askDisabled} title={askDisabled ?? 'Put this prompt in the session\'s chat: read it, edit it, then send'}>Ask Claude</button>}
          {canAdd && !rule.done && <button type="button" className="btn tiny primary" aria-expanded={!!rule.ask} onClick={() => setRule(r => ({ ask: !r.ask }))} title="Add it to your Claude Code settings from here (you see the exact change first)">Add rule</button>}
          <button type="button" className={`btn tiny copy-${copied}`} onClick={copy} aria-label={a.kind === 'prompt' ? 'Copy prompt' : 'Copy command'}>{copied === 'ok' ? 'Copied' : copied === 'fail' ? 'Copy failed' : 'Copy'}</button>
        </div>
      </div>}
      {canAdd && rule.ask && <div className="tc-rule" role="group" aria-label="Add this allow rule?">
        <p>Adds <code>{a.text}</code> to <code>permissions.allow</code> in <code>~/.claude/settings.json</code> — your user settings, so it applies in every project. Claude Code then runs <code>{a.text.slice(5, -3)}</code> with any arguments without asking. The file as it was is kept next to it (<code>settings.json.agents-view.bak</code>); remove the rule any time with /permissions.</p>
        <div className="tc-btns"><button type="button" className="btn tiny primary" disabled={rule.busy} onClick={add}>Add it</button><button type="button" className="btn tiny" onClick={() => setRule({})}>Cancel</button></div>
        {rule.error && <small className="warnc" role="alert">{rule.error}</small>}
      </div>}
      {rule.done && <div className="tc-rule ok" role="status">{rule.done === 'added' ? '✓ Added — Claude Code stops asking for it (new sessions and the next prompt of open ones)' : '✓ Already in your settings'}</div>}
      {a.kind === 'open' && a.route && ROUTE.test(a.route) && <div className="tc-act"><a className="btn tiny" href={a.route} onClick={() => onAct(tip.key, 'acted')}>{a.text}</a></div>}
      <div className="tc-foot">
        <span className="tc-links">
          {tip.learn && <a href={`#/tips/${tip.learn}`} title="How this works, step by step, in the Library">Learn how →</a>}
          {DOCS.test(tip.docUrl) && <a href={tip.docUrl} target="_blank" rel="noopener noreferrer">Docs ↗</a>}
        </span>
        <span className="tc-dec">
          <button type="button" className="tc-b" onClick={() => onAct(tip.key, 'snooze')} title="Hide it for now; it can come back later">Not now</button>
          <button type="button" className="tc-b" onClick={() => onAct(tip.key, 'dismiss')} title="Done with this one">Got it</button>
          {!compact && <button type="button" className="tc-b tc-mute" onClick={() => onMute(tip.rule)} aria-label="Don’t show tips like this" title="Don’t show tips like this (turn them back on in Settings → Tips)"><span aria-hidden="true">🔕</span></button>}
        </span>
      </div>
    </article>
  );
}
