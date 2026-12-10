import { useEffect, useRef } from 'react';

/** Esc closes only the top-most layer (modal → side panel → replay), never several at once. */
const stack: { current: () => void }[] = [];
let bound = false;
function bind() {
  if (bound || typeof window === 'undefined') return;
  bound = true;
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !stack.length) return;
    // a field that handles Esc itself (data-esc-own: the chat box's / list) closes its open list first (aria-controls is set only while the list shows)
    const t = e.target as HTMLElement | null;
    if (t?.hasAttribute?.('data-esc-own') && t.hasAttribute('aria-controls')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    stack[stack.length - 1].current();
  }, true);
}

export function useEscape(fn: () => void, active = true): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    bind();
    const entry = { get current() { return ref.current; } };
    stack.push(entry);
    return () => { const i = stack.lastIndexOf(entry); if (i >= 0) stack.splice(i, 1); };
  }, [active]);
}

/** True while a modal dialog is open: global shortcuts stay off underneath it. */
export const modalOpen = () => typeof document !== 'undefined' && !!document.querySelector('[aria-modal="true"]');

/** True when a key press belongs to a text field (input, select, textarea, contenteditable): global shortcuts stay off. */
export function typingIn(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null;
  if (!t || typeof t.tagName !== 'string') return false;
  return t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable === true;
}
