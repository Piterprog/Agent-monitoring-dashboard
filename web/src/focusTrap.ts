const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';

/** a modal's Tab key: past its last control back to its first (Shift+Tab the other way), so focus never reaches the page behind it */
export function trapTab(e: { key: string; shiftKey: boolean; preventDefault(): void }, box: HTMLElement | null) {
  if (e.key !== 'Tab' || !box) return;
  // only what can take focus now: a control in a pane that is not shown (display: none) cannot, and focus would leave the dialog
  const seen = (x: HTMLElement) => (x as HTMLElement & { checkVisibility?: () => boolean }).checkVisibility?.() ?? true;
  const f = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => !(x as HTMLButtonElement).disabled && !x.closest('[hidden],[inert]') && seen(x));
  if (!f.length) { e.preventDefault(); return; }
  const a = document.activeElement as HTMLElement | null;
  const i = a ? f.indexOf(a) : -1;
  const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : null) : (i === -1 || i === f.length - 1 ? f[0] : null);
  if (next) { e.preventDefault(); next.focus(); }
}
