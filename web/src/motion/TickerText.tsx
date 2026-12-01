import { useEffect, useState } from 'react';
import { motionAllowed } from './env';

/** Text that changes like a departures board: the old line slides up and out, the new one in (220 ms).
 *  Only on a real change; reduced motion or a hidden page just swaps it. */
export function TickerText({ text, className }: { text: string; className?: string }) {
  const [st, setSt] = useState<{ cur: string; prev: string | null; k: number }>({ cur: text, prev: null, k: 0 });
  if (st.cur !== text) setSt({ cur: text, prev: motionAllowed() ? st.cur : null, k: st.k + 1 });
  useEffect(() => {
    if (st.prev === null) return;
    const id = setTimeout(() => setSt(s => ({ ...s, prev: null })), 320);
    return () => clearTimeout(id);
  }, [st.k, st.prev]);
  return (
    <span className={`mtk ${className ?? ''}`}>
      <span key={st.k} className={st.prev !== null ? 'mtk-c mtk-in' : 'mtk-c'}>{st.cur}</span>
      {st.prev !== null && <span className="mtk-c mtk-out" aria-hidden="true">{st.prev}</span>}
    </span>
  );
}
