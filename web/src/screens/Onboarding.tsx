import { PlanPicker, type PlanValue } from '../components/PlanPicker';
import type { PlanId } from '@av/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RETENTIONS, type Retention } from '@av/shared';
import { Logo } from '../components/Logo';
import { greeting } from '../format';
import type { Api } from '../api';

const RET_INFO: Record<Retention, [string, string]> = {
  1: ['Today only', 'lightest, forgets overnight'],
  7: ['A week', 'enough for a sprint review'],
  14: ['Two weeks', 'recommended'],
  30: ['A month', 'as long as Claude Code keeps transcripts by default'],
};

/** The start screen's background: a quiet dot grid (the brand glow is the page gradient). */
function DotField() {
  return (
    <svg className="onb-field" aria-hidden="true">
      <defs><pattern id="onbdots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.2" className="onb-dot" /></pattern></defs>
      <rect width="100%" height="100%" fill="url(#onbdots)" />
    </svg>
  );
}

/** Replaying the intro: start from what is saved, so finishing it never resets history kept (deleting history) or the plan. */
export interface OnboardingInitial { name: string; retentionDays: Retention; plan: PlanValue; checkUpdates?: boolean }

export function Onboarding({ api, onDone, onCancel, detected = null, initial }: { api: Pick<Api, 'setProfile' | 'updateSettings'>; onDone: (name: string) => void; onCancel?: () => void; detected?: PlanId | null; initial?: OnboardingInitial }) {
  const [step, setStep] = useState<'start' | 'name' | 'plan' | 'launch'>('start');
  const [plan, setPlanRaw] = useState<PlanValue>(initial?.plan ?? { plan: detected ?? 'api', priceUsd: null });
  // the account may answer after the form opened: follow the detected plan until the user picks one (a saved plan counts as picked)
  const [touched, setTouched] = useState(!!initial);
  const setPlan = (v: PlanValue) => { setTouched(true); setPlanRaw(v); };
  useEffect(() => { if (!touched && detected) setPlanRaw(p => ({ ...p, plan: detected })); }, [detected, touched]);
  const [name, setName] = useState(initial?.name ?? '');
  const [ret, setRet] = useState<Retention>(initial?.retentionDays ?? 14);
  // the version check (Agent Monitor and Claude Code): on unless the user unticks it (a replay starts from the current choice)
  const [checkUpd, setCheckUpd] = useState(initial?.checkUpdates ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [blank, setBlank] = useState(false);
  const go = useRef<HTMLButtonElement>(null);
  // a new step takes the focus on its main action (never left on <body>)
  // a new step starts at its top (a short window scrolls); its main action has the focus without scrolling away from the question
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.scrollTo?.(0, 0); if (step === 'plan') go.current?.focus({ preventScroll: true }); }, [step]);
  const retKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (RETENTIONS.indexOf(ret) + d + RETENTIONS.length) % RETENTIONS.length;
    setRet(RETENTIONS[i]);
    (e.currentTarget.parentElement?.children[i] as HTMLElement | undefined)?.focus();
  };
  const steps = (cur: 1 | 2) => <div className="onb-steps">{(['1 · You', '2 · Plan'] as const).map((t, i) => <span key={t} className={i + 1 <= cur ? 'on' : ''} aria-current={i + 1 === cur ? 'step' : undefined}>{t}</span>)}</div>;

  // layout effects: the keys work from the frame the screen shows (a passive effect could still be pending then, and the
  // first Enter / Esc was lost)
  useLayoutEffect(() => {
    if (step !== 'start') return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setStep('name'); } else if (e.key === 'Escape' && onCancel) onCancel(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [step, onCancel]);

  // a replay (there is a dashboard to go back to): Esc leaves from any step except while saving / launching
  useLayoutEffect(() => {
    if (!onCancel || step === 'start' || step === 'launch') return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) { e.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [step, onCancel, busy]);

  // a replay that keeps fewer days deletes history at once (as in Settings): ask first
  const [shrink, setShrink] = useState<boolean | null>(null);
  const submit = async (choose: boolean, sure = false) => {
    if (!name.trim() || busy) return;
    if (!sure && initial && ret < initial.retentionDays) { setShrink(choose); return; }
    setShrink(null);
    setBusy(true); setErr('');
    try {
      await api.setProfile(name.trim());
      // Skip keeps the detected plan; either way the plan question is answered
      await api.updateSettings(choose ? { retentionDays: ret, plan: plan.plan, planPriceUsd: plan.priceUsd, planConfirmed: true, checkUpdates: checkUpd } : { retentionDays: ret, planConfirmed: true, checkUpdates: checkUpd });
      setStep('launch');
      setTimeout(() => onDone(name.trim()), 900);
    } catch (e) {
      setErr(`Couldn't save — ${e instanceof Error ? e.message : 'Agent Monitor did not answer'}. Check that it is running, then try again.`);
    } finally { setBusy(false); }
  };

  return (
    <div ref={root} className={`onb onb-${step}`}>
      <DotField />
      <div className="onb-vignette" />
      {step === 'start' && (
        <div className="onb-hero">
          <div className="onb-logo"><Logo size={104} /></div>
          <h1 className="onb-title">AGENT<span> </span>MONITOR</h1>
          <p className="onb-sub">Every Claude Code session and agent, live</p>
          <ul className="onb-feats">
            <li><i className="f-run" />Live agent tree</li>
            <li><i className="f-wait" />Never miss an approval</li>
            <li><i className="f-cost">◔</i>Usage &amp; limits</li>
          </ul>
          <button className="onb-press" onClick={() => setStep('name')} autoFocus>PRESS START</button>
          <div className="onb-hint"><kbd>⏎</kbd> Enter · <kbd>␣</kbd> Space · click · <kbd>T</kbd> theme</div>
        </div>
      )}
      {step === 'name' && (
        <form className="onb-card" onSubmit={e => { e.preventDefault(); if (name.trim()) setStep('plan'); }}>
          {steps(1)}
          <div className="onb-cardhead"><Logo size={40} /><div><b>Let's set you up</b><small>takes ten seconds</small></div></div>
          <label htmlFor="onb-name" className="onb-q">What should I call you?</label>
          <input id="onb-name" autoFocus maxLength={40} value={name} onChange={e => { setName(e.target.value); setBlank(false); }} placeholder="Your name" autoComplete="off"
            aria-invalid={blank || undefined} aria-describedby={blank ? 'onb-blank' : undefined} onKeyDown={e => { if (e.key === 'Enter' && !name.trim()) setBlank(true); }} />
          {name.length >= 30 && <small className="onb-count" aria-live="polite">{name.length} / 40</small>}
          {blank && <div id="onb-blank" className="onb-err" role="alert">Enter a name to continue</div>}
          <div className={`onb-greet ${name.trim() ? 'show' : ''}`}>{greeting()}, <b>{name.trim() || '…'}</b> 👋</div>
          <div className="onb-q">Keep history for</div>
          <div className="onb-ret" role="radiogroup" aria-label="History retention">
            {RETENTIONS.map(r => (
              <button type="button" role="radio" aria-checked={ret === r} tabIndex={ret === r ? 0 : -1} onKeyDown={retKey} key={r} className={`${ret === r ? 'on' : ''} ${r === 14 ? 'rec' : ''}`} onClick={() => setRet(r)}>
                <b>{r}d</b><span>{RET_INFO[r][0]}</span><small>{RET_INFO[r][1]}</small>
              </button>
            ))}
          </div>
          <label className="onb-chk"><input type="checkbox" checked={checkUpd} onChange={e => setCheckUpd(e.target.checked)} /><span>Check for new versions <small>Agent Monitor and Claude Code release notes from GitHub every few hours, nothing about you — untick to stay fully offline</small></span></label>
          <div className="onb-note">🔒 Runs only on this computer. Reads <code>~/.claude</code> read-only; Claude Code's files change only when you confirm a change. Change anything later in ⚙ Settings.</div>
          <button type="submit" className="onb-go" disabled={!name.trim() || busy}>Next <span>▸</span></button>
          {onCancel && <button type="button" className="linkbtn onb-back" onClick={onCancel} style={{ alignSelf: 'center' }}>Back to dashboard</button>}
        </form>
      )}
      {step === 'plan' && (
        <form className="onb-card onb-plan" onSubmit={e => { e.preventDefault(); void submit(true); }}>
          <div className="onb-top">{steps(2)}<button type="button" className="linkbtn onb-back" onClick={() => { setErr(''); setStep('name'); }}>◂ Back</button></div>
          <div className="onb-q">Your plan</div>
          <small className="onb-note">{initial ? 'Your saved plan' : 'Picked from your account'} — change it if it is not right. Limits are read from Claude Code itself; the plan sets how costs are shown.</small>
          <PlanPicker detected={detected} value={plan} onChange={setPlan} />
          {err && <div className="onb-err" role="alert">{err}</div>}
          {shrink !== null && initial && <div className="confirmbar" role="alert">
            <span>Delete history older than {ret} day{ret === 1 ? '' : 's'} now? This cannot be undone.</span>
            <button type="button" className="btn danger" onClick={() => void submit(shrink, true)}>Delete and continue</button>
            <button type="button" className="btn" onClick={() => { setRet(initial.retentionDays); setShrink(null); }}>Keep {initial.retentionDays} days</button>
          </div>}
          <button type="submit" className="onb-go" ref={go} disabled={busy}>Let's go <span>▸</span></button>
          <button type="button" className="linkbtn" onClick={() => void submit(false)} style={{ alignSelf: 'center' }}>{initial ? 'Skip — keep my plan' : 'Skip — keep the detected plan'}</button>
        </form>
      )}
      {step === 'launch' && <div className="onb-launch"><Logo size={72} /><div role="status">Loading your agents…</div></div>}
      <footer className="onb-foot">Runs locally · reads ~/.claude read-only · your data never leaves your machine · only version checks go online (you can turn them off)</footer>
    </div>
  );
}
