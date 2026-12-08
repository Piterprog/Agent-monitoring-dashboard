import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useEscape } from '../escStack';

/** a small menu under its button: Esc or a click elsewhere closes it */
export function Menu({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  // the button that opened it: Esc gives focus back to it (a pick moves focus wherever the pick goes)
  const opener = useRef<HTMLElement | null>(null);
  if (opener.current === null && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null;
  useEscape(() => { const o = opener.current; onClose(); if (o?.isConnected) o.focus(); });
  // near the bottom of the list (or the window) it opens upward, so its last items are never cut off
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let p = el.parentElement;
    while (p && !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
    const limit = Math.min(window.innerHeight, p ? p.getBoundingClientRect().bottom : Infinity);
    if (el.getBoundingClientRect().bottom > limit) setUp(true);
  }, []);
  // the first item takes focus when it opens, and again when its content is swapped while focus was in it
  // (Archive chat → Yes, archive: the focused item is gone) — never just because the page re-rendered
  const first = () => box.current?.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)')?.focus();
  useEffect(() => { first(); }, []);
  useEffect(() => { const a = document.activeElement; if (!a || a === document.body) first(); });
  useEffect(() => {
    const out = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', out);
    return () => document.removeEventListener('pointerdown', out);
  }, [onClose]);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') { onClose(); return; } // Tab leaves a menu: it closes and focus moves on as usual
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role^=menuitem]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + d + items.length) % items.length]?.focus();
  };
  return <div ref={box} className={`ch-menu${up ? ' up' : ''}`} role="menu" aria-label={label} onKeyDown={keys}>{children}</div>;
}
