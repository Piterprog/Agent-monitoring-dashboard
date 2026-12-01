import { plural } from '../format';
import type { TraceMode } from './trace';

/** The live strip across the top of a card: a thin bar in the state's colour; while working, a highlight sweeps along it.
 *  Pure CSS (one transform on a pseudo-element, compositor only) — nothing is redrawn as events arrive. */
export function Trace({ values, mode }: { values: number[]; max?: number; mode: TraceMode; t?: number }) {
  const total = values.reduce((a, b) => a + b, 0);
  const label = total ? `${plural(total, 'action')} in the last 3 min` : 'No actions in the last 3 min';
  return <div className={`trace m-${mode}`} role="img" aria-label={label} title={label}><i className="tbar" /></div>;
}
