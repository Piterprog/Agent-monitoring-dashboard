import { Fragment, useState } from 'react';
import type { Tip } from '@av/shared';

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
}

/** a command wraps only between words or after "@" — never inside a name like claude-plugins-official (Copy copies the real text) */
const unbroken = (t: string) => t.split(/(\s+|@)/).map((x, i) => (x === '@' ? <Fragment key={i}>@<wbr /></Fragment> : /^\s+$/.test(x) || !x ? x : <span key={i} className="tc-nw">{x}</span>));

const LEVEL: Record<Tip['level'], string> = { urgent: 'Now', tip: 'Tip', idea: 'Idea' };

/** One tip: the habit, the reason from your own data, one action (Copy / Ask Claude / Open), Docs · Not now · Got it. */
export function TipCard({ tip, onAct, onMute, onAsk, askDisabled, compact, sessionLabel }: Props) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const a = tip.action;
  const copy = () => {
    void navigator.clipboard?.writeText(a.text).then(() => { setCopied('ok'); onAct(tip.key, 'acted'); }, () => setCopied('fail'));
    setTimeout(() => setCopied('idle'), 1600);
  };
  return (
    <article className={`tipcard lv-${tip.level}${compact ? ' compact' : ''}`} aria-label={`Tip: ${tip.title}`}>
      <div className="tc-h">
        <span className="tc-i" aria-hidden="true">💡</span>
        <span className={`tc-lv lv-${tip.level}`}>{LEVEL[tip.level]}</span>
        {sessionLabel && <span className="tc-s">{sessionLabel}</span>}
      </div>
      <h4 className="tc-t">{tip.plugin ? `Plugin: ${tip.plugin.name}` : tip.title}</h4>
      {tip.plugin && <div className="tc-plug"><span>{tip.plugin.description}</span></div>}
      <p className="tc-why">{tip.why}</p>
      {a.kind !== 'open' && <div className="tc-act">
        <code className={`tc-code${a.kind === 'prompt' ? ' prompt' : ''}`}>{a.kind === 'prompt' ? a.text : unbroken(a.text)}</code>
        <div className="tc-btns">
          {a.kind === 'prompt' && onAsk && <button type="button" className="btn tiny primary" onClick={() => onAsk(tip)} disabled={!!askDisabled} title={askDisabled ?? 'Put this prompt in the session\'s chat: read it, edit it, then send'}>Ask Claude</button>}
          <button type="button" className={`btn tiny copy-${copied}`} onClick={copy} aria-label={a.kind === 'prompt' ? 'Copy prompt' : 'Copy command'}>{copied === 'ok' ? 'Copied' : copied === 'fail' ? 'Copy failed' : 'Copy'}</button>
        </div>
      </div>}
      {a.kind === 'open' && a.route && <div className="tc-act"><a className="btn tiny" href={a.route} onClick={() => onAct(tip.key, 'acted')}>{a.text}</a></div>}
      <div className="tc-foot">
        <span className="tc-links">
          {tip.learn && <a href={`#/tips/${tip.learn}`} title="How this works, step by step, in the Library">Learn how →</a>}
          <a href={tip.docUrl} target="_blank" rel="noopener noreferrer">Docs ↗</a>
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
