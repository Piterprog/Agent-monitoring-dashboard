import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEscape } from '../escStack';

/** a small menu under its button: Esc or a click elsewhere closes it */
export function Menu({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useEscape(onClose);
  // near the bottom of the list (or the window) it opens upward, so its last items are never cut off
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let p = el.parentElement;
    while (p && !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
    const limit = Math.min(window.innerHeight, p ? p.getBoundingClientRect().bottom : Infinity);
    if (el.getBoundingClientRect().bottom > limit) setUp(true);
  }, []);
  // the first item takes focus, again whenever the menu's content changes under it (Archive chat → Yes, archive)
  useEffect(() => {
    const el = box.current;
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)')?.focus();
  });
  useEffect(() => {
    const out = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', out);
    return () => document.removeEventListener('pointerdown', out);
  }, [onClose]);
  const keys = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + d + items.length) % items.length]?.focus();
  };
  return <div ref={box} className={`ch-menu${up ? ' up' : ''}`} role="menu" aria-label={label} onKeyDown={keys}>{children}</div>;
}
