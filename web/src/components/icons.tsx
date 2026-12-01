const P: Record<string, string> = {
  graph: '<circle cx="3.5" cy="8" r="2"/><circle class="g-n1" cx="12.5" cy="3.5" r="2"/><circle class="g-n2" cx="12.5" cy="12.5" r="2"/><path d="M5.5 8c3 0 3-4.5 5-4.5M5.5 8c3 0 3 4.5 5 4.5"/>',
  cards: '<rect x="2" y="2.5" width="12" height="4.5" rx="1.2"/><rect x="2" y="9" width="12" height="4.5" rx="1.2"/><path d="M4.5 4.75h4M4.5 11.25h6"/>',
  usage: '<path d="M2.5 13.5h11"/><rect class="u-b1" x="3.5" y="8" width="2.2" height="5.5" rx=".6"/><rect class="u-b2" x="7" y="4.5" width="2.2" height="9" rx=".6"/><rect class="u-b3" x="10.5" y="6.5" width="2.2" height="7" rx=".6"/>',
  analysis: '<path d="M2.5 13.5h11"/><path class="a-line" pathLength="1" d="M3 11l3-3.5 2.8 2.2L13 4.5"/><circle class="a-dot" cx="13" cy="4.5" r=".9" fill="currentColor"/>',
  toolkit: '<g class="t-plug"><path d="M6 2v3M10 2v3"/><path d="M4 5h8v2.5a4 4 0 0 1-8 0z"/></g><path d="M8 11.5V14"/>',
  history: '<path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9"/><path d="M2.5 2.5v2.2h2.2"/><path class="h-hand" d="M8 5v3.2l2.2 1.4"/>',
  settings: '<path d="M2.5 4h11M2.5 8h11M2.5 12h11"/><circle class="k1" cx="10.25" cy="4" r="1.7" fill="currentColor"/><circle class="k2" cx="5.75" cy="8" r="1.7" fill="currentColor"/><circle class="k3" cx="8.75" cy="12" r="1.7" fill="currentColor"/>',
  term: '<path d="M3 4.5l3 3-3 3"/><path d="M8 11.5h5"/>',
  file: '<path d="M4 1.8h5l3 3v9.4H4z"/><path d="M9 1.8v3h3"/>',
  edit: '<path d="M3 13l1-3.5 7-7 2.5 2.5-7 7z"/>',
  search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>',
  globe: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12"/>',
  plug: '<path d="M6 2v3M10 2v3"/><path d="M4 5h8v2.5a4 4 0 0 1-8 0z"/><path d="M8 11.5V14"/>',
  spark: '<path d="M8 1.5l1.6 4.9L14.5 8l-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z"/>',
  branch: '<circle cx="4" cy="8" r="1.8"/><circle cx="12" cy="3.5" r="1.8"/><circle cx="12" cy="12.5" r="1.8"/><path d="M5.8 8c3 0 3-4.5 4.4-4.5M5.8 8c3 0 3 4.5 4.4 4.5"/>',
  dot: '<circle cx="8" cy="8" r="2.5"/>',
  sun: '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1"/>',
  moon: '<path d="M13 9.6A5.5 5.5 0 0 1 6.4 3a5.5 5.5 0 1 0 6.6 6.6z"/>',
  chat: '<path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5z"/>',
  minimize: '<path d="M4 11.5h8"/>',
  restore: '<path d="M4 9.5l4-4 4 4"/>',
  popout: '<path d="M9.5 2.5h4v4"/><path d="M13.5 2.5L8 8"/><path d="M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  star: '<path d="M8 1.5l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.3 4.2 13.3l.7-4.3-3.1-3 4.3-.6z" fill="currentColor" stroke="none"/>',
};
export function Icon({ name, className = 'ti', title }: { name: keyof typeof P | string; className?: string; title?: string }) {
  return <svg className={`${className} i-${name}`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} dangerouslySetInnerHTML={{ __html: P[name] ?? P.dot }} />;
}
