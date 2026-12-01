import { useEffect, useState } from 'react';

/** Current time, refreshed every `ms` — makes "2m 14s" style labels tick without new data.
 *  Paused while the browser tab is hidden (no re-renders in the background); it catches up when shown again. */
export function useTick(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setInterval> | undefined;
    const stop = () => { if (t) clearInterval(t); t = undefined; };
    const start = () => { stop(); if (document.hidden) return; setNow(Date.now()); t = setInterval(() => setNow(Date.now()), ms); };
    start();
    document.addEventListener('visibilitychange', start);
    return () => { stop(); document.removeEventListener('visibilitychange', start); };
  }, [ms]);
  return now;
}
