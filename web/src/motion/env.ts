import { useEffect, useState } from 'react';

/** The user asked the OS for less motion. */
export function prefersReducedMotion(): boolean {
  try { return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** Animate at all? Not with reduced motion, not on a hidden page (nobody sees it), not without a frame clock. */
export function motionAllowed(): boolean {
  return typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function' && !document.hidden && !prefersReducedMotion();
}

/** Is the page visible? Re-renders on change, so CSS motion can be paused while it is hidden. */
export function useDocumentVisible(): boolean {
  const [vis, setVis] = useState(() => typeof document === 'undefined' || !document.hidden);
  useEffect(() => {
    const on = () => setVis(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return vis;
}
