import { PLANS, planPriceEditable, type PlanId } from '@av/shared';

export interface PlanValue { plan: PlanId; priceUsd: number | null }

/** Pick the billing plan. Public plans carry their price; Team / Enterprise ask for the seat price. */
/** detected: the plan read from the account, null while it is unknown (then no card is marked). */
export function PlanPicker({ detected, value, onChange }: { detected: PlanId | null; value: PlanValue; onChange: (v: PlanValue) => void }) {
  return (
    <div className="planpick">
      <div className="planrow2" role="radiogroup" aria-label="Plan">
        {PLANS.map(p => (
          <button type="button" role="radio" key={p.id} aria-checked={value.plan === p.id} className={`plancard ${value.plan === p.id ? 'on' : ''}`}
            onClick={() => onChange({ plan: p.id, priceUsd: planPriceEditable(p.id) ? value.priceUsd : null })} title={p.note}>
            <b>{p.label}</b>
            <span className="mono">{p.price === null ? (p.id === 'api' ? 'per token' : value.plan === p.id && value.priceUsd !== null ? `$${value.priceUsd} / seat / mo` : 'your price') : p.price === 0 ? '$0' : `$${p.price} / mo`}</span>
            <small>{p.note}</small>
            {detected !== null && p.id === detected && <em className="det">detected</em>}
          </button>
        ))}
      </div>
      {planPriceEditable(value.plan) && (
        <label className="seatprice">Seat price per month (USD)
          <input type="number" min={0} step={1} inputMode="decimal" aria-label="Seat price per month (USD)" placeholder="your price"
            value={value.priceUsd ?? ''} onChange={e => onChange({ plan: value.plan, priceUsd: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })} />
          <small className="seathint">{PLANS.find(p => p.id === value.plan)?.note}</small>
        </label>)}
    </div>
  );
}

/** One-time question for an existing install: is the plan in force right? planLabel: that plan; detected: it is the one read from the account (not one picked by hand). */
export function PlanConfirmBanner({ planLabel, detected, onConfirm, onChange }: { planLabel: string; detected: boolean; onConfirm: () => void; onChange: () => void }) {
  return (
    <div className="banner nudge planconfirm" role="status">
      <span>Confirm your plan — {detected ? <>detected <b>{planLabel}</b></> : <><b>{planLabel}</b> is in use</>}. It sets how limits and costs are shown.</span>
      <button className="btn pri" onClick={onConfirm}>Looks right</button>
      <button className="btn" onClick={onChange}>Change plan</button>
    </div>
  );
}
