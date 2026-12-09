/** Where the floating nudges go: centred over the part of the screen that is free — the open view (or, on Chats, the
 *  conversation), minus a side panel or drawer on its right — so they never cover a panel or the rail. */
/** narrower than this beside a panel (a slide-over on a small window), the nudges use the whole area instead */
const MIN_W = 360;
export interface Box { left: number; right: number }
export function nudgeArea(area: Box | null, blockers: Box[]): { cx: number; w: number } | null {
  if (!area || area.right - area.left < 1) return null;
  let right = area.right;
  // a panel docked on the right (it starts well inside the area): the nudges stay left of it
  for (const b of blockers) if (b.left > area.left + 200 && b.left < right && b.left - area.left >= MIN_W) right = b.left;
  const w = Math.max(0, right - area.left);
  return { cx: Math.round(area.left + w / 2), w: Math.round(w) };
}

/** the boxes of the current screen: Chats' conversation (or the open view), and the panels docked on its right */
export function readNudgeArea(doc: Document = document): { cx: number; w: number } | null {
  // html has zoom 1.1 (styles.css): boxes come in screen px, the stylesheet's left / max-width are in CSS px
  const z = parseFloat(getComputedStyle(doc.documentElement).zoom) || 1;
  const box = (el: Element | null): Box | null => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { left: r.left / z, right: r.right / z } : null; };
  const area = box(doc.querySelector('main .drawer.page')) ?? box(doc.querySelector('main > .view.on'));
  const blockers = [...doc.querySelectorAll('main .drawer:not(.page), #av-side-panel')].map(box).filter((b): b is Box => !!b);
  return nudgeArea(area, blockers);
}
