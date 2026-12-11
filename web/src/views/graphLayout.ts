import type { LiveAgent, LiveSession, WorkflowRun } from '@av/shared';
import { cardTitle } from '../format';
import { prettyMcp } from '../components/ToolChips';
import { statusSections, type Sectioner } from '../sessionStatus';

/** extra height when a session title wraps to a second line (~26 characters fit on one line next to the badges) */
export const TITLE_LINE = 20;
/** a line of its own for the badges (Remote, model, BG, ⑂) when the title does not fit beside them: the title then keeps one line */
export const BADGE_LINE = 26;
/** the background-job status line (like the right column of `claude agents`) */
export const JOB_LINE = 22;
/** a session card's tip line (💡 + title) */
export const TIP_LINE = 22;
/** Width of a card title (`title`, 600 16px Inter) or of a skill / MCP chip's text with its icon (`chip`, 500 12px Inter)
 *  in px; the view passes a real canvas measurement, tests use this estimate. */
export type MeasureText = (text: string, kind?: 'title' | 'chip') => number;
const estimate: MeasureText = (t, kind) => t.length * (kind === 'chip' ? 6.6 : 9.2);
/** room for the title: card width − padding − status dot − model/BG badges */
/** width of the "⑂ N chat" chip (or the fallback "⑂ copy" badge) next to the title */
const forkRoom = (s: LiveSession) => (s.branches?.length ? 68 : s.forkOf ? 60 : 0);
/** the model badge's effort ("Opus 5.5 · high"), as GraphView shows it: the live /effort first, else the one it ran with; medium is not shown */
const effortOf = (s: LiveSession) => { const e = (s.status !== 'ended' && s.statusline?.effort) || s.agents.find(a => a.id === 'main')?.effort; return e && e !== 'medium' ? e : ''; };
const titleRoom = (s: LiveSession) => RW - 80 - (s.model ? 35 + (effortOf(s) ? 30 : 0) : 0) - (s.kind === 'bg' ? 38 : 0) - (s.remoteUrl ? 64 : 0) - forkRoom(s); // measured in the browser
/** extra height for the title row: none when the title fits beside its badges; else the badges go to a line of their own
 *  (the title keeps one line when the whole row holds it, two otherwise); a card without badges just wraps its title */
const titleExtra = (s: LiveSession, measure: MeasureText) => {
  const w = measure(cardTitle(s.name), 'title'), room = titleRoom(s), full = RW - 80;
  if (w <= room) return 0;
  if (room >= full) return TITLE_LINE;
  return BADGE_LINE + (w > full ? TITLE_LINE : 0);
};
/** sub-agents are small "agentlets"; sessions are big cards (RH includes the 18px live trace across the top: +10 net) */
export const NW = 282, NH = 108, RW = 360, RH = 156, GX = 84, GY = 12, PAD_X = 40;

export interface GNode {
  id: string; // `${sessionId}/${agentId}` or `${sessionId}/${parentId}:done`
  kind: 'agent' | 'summary' | 'workflow';
  sessionId: string;
  agent?: LiveAgent;
  /** kind workflow: a running Workflow run of the session, drawn as one tile instead of its agents */
  run?: WorkflowRun;
  root: boolean;
  /** drawn as a small sub-agent tile */
  compact?: boolean;
  count?: number;
  expanded?: boolean;
  doneCount?: number;
  visibleChildren?: number;
  /** sub-agents hidden because this card is collapsed */
  collapsedCount?: number;
  parentKey?: string;
  x: number; y: number; w: number; h: number;
}
/** `via`: a grid row's connector bends at this x, then runs straight into the row's first card */
export interface GEdge { id: string; from: string; to: string; d: string; status: string; via?: number;
  /** the children stack under a card that has no room beside it: an elbow from the card's bottom */
  down?: boolean }
export interface GLabel { sessionId: string; x: number; y: number; text: string }
/** a section header: a status group (key = GroupKey) or a project (key = `p:<path>`) */
export interface GGroup { key: string; label: string; icon: string; hint: string; cls: string; count: number; y: number }
export interface GLayout { nodes: GNode[]; edges: GEdge[]; labels: GLabel[]; groups: GGroup[]; W: number; H: number }

interface TreeItem { kind: 'agent' | 'summary' | 'workflow'; agent?: LiveAgent; run?: WorkflowRun; count?: number; expanded?: boolean; doneCount?: number; parentId?: string; children: TreeItem[]; hidden?: number }


/**
 * Is this card folded? `toggled` holds the cards the user flipped. A closed session starts folded: its unfinished
 * sub-agents stopped with it, so the card keeps a +N button instead of a tree of dead agents.
 */
export function isCollapsed(s: LiveSession, agentId: string, toggled: Set<string>): boolean {
  const byDefault = s.status === 'ended' && agentId === (s.agents.find(a => a.id === 'main') ?? s.agents.find(a => !a.parentId))?.id;
  return toggled.has(`${s.id}/${agentId}`) !== byDefault;
}

function buildTree(s: LiveSession, collapsed: Set<string>, showDone: Set<string>, now = Date.now()): TreeItem | null {
  const byId = new Map(s.agents.map(a => [a.id, a]));
  const main = byId.get('main') ?? s.agents.find(a => !a.parentId);
  if (!main) return null;
  const kids = new Map<string, LiveAgent[]>();
  for (const a of s.agents) {
    if (a === main) continue;
    if (a.workflowRun) continue; // a Workflow run's agents are one chip on the card (and listed by phase in the panel), not a swarm
    const p = a.parentId && byId.has(a.parentId) ? a.parentId : main.id;
    (kids.get(p) ?? kids.set(p, []).get(p)!).push(a);
  }
  // finished sub-agents are not drawn (they are listed in the session panel) unless they still have live children
  const hasLive = (x: LiveAgent): boolean => x.status !== 'done' || (kids.get(x.id) ?? []).some(hasLive);
  const make = (a: LiveAgent): TreeItem => {
    const item: TreeItem = { kind: 'agent', agent: a, children: [] };
    // collapsed: nothing drawn, but the card keeps how many sub-agents it hides (its expand button)
    if (isCollapsed(s, a.id, collapsed)) {
      const all = kids.get(a.id) ?? [];
      const drawn = all.filter(hasLive).length; // what unfolding would bring back; finished ones only count as done
      if (drawn) item.hidden = drawn;
      if (all.length - drawn) item.doneCount = all.length - drawn;
      return item;
    }
    const list = (kids.get(a.id) ?? []).slice().sort((x, y) => x.startedAt - y.startedAt);
    const open = showDone.has(`${s.id}/${a.id}`);
    const shown = open ? list : list.filter(hasLive); // a finished sub-agent leaves at once (it is counted as done)
    item.doneCount = list.length - list.filter(hasLive).length;
    item.children = shown.map(make);
    // a running Workflow run is one tile beside the main conversation's sub-agents (its agents are not drawn one by one)
    if (a === main) for (const r of (s.workflows ?? []).filter(r => r.status === 'running').sort((x, y) => x.startedAt - y.startedAt)) item.children.push({ kind: 'workflow', run: r, children: [] });
    return item;
  };
  return make(main);
}

export function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
}

export const GROUP_H = 40;
/** a parent is centred on its sub-agents, but never drops further than this below the first one (30 parallel agents
 *  would otherwise push the session card — and what it says — far down the page) */
export const MAX_PARENT_DROP = 2 * (NH + GY);

export const COL_GAP = 48;
/** sub-agent tiles: small cards (agent mark + task + what it does now) used when a card has TILE_MIN+ leaf sub-agents */
export const TW = 250, TH = 58, TGY = 8;
/** how far stacked sub-agents sit in from their card's left edge (narrow windows) */
export const STACK_IN = 24;
export const TILE_MIN = 1;
/** every skill / MCP the session used is shown inside the card; they wrap onto as many lines as needed */
export const CHIP_LINE = 24; // an 18px chip + the 6px gap above the first row (4px between wrapped rows)
const chipText = (k: 'skill' | 'mcp', n: string) => (k === 'mcp' ? `⏚ ${prettyMcp(n)}` : `✦ ${n.split(':').pop() ?? n}`);
/** a chip is its text + 12px padding + 2px border; chips sit 4px apart in the card's inner width (padding 15px a side) */
const CHIP_PAD = 14, CHIP_GAP = 4, CHIP_ROOM = RW - 32;
export function chipLines(s: LiveSession, measure: MeasureText = estimate): number {
  const chips = [...(s.skills ?? []).map(n => chipText('skill', n)), ...(s.mcpServers ?? []).map(n => chipText('mcp', n))];
  if (!chips.length) return 0;
  let lines = 1, used = 0;
  for (const c of chips) { const w = Math.min(CHIP_ROOM, Math.ceil(measure(c, 'chip')) + CHIP_PAD); if (used && used + w > CHIP_ROOM) { lines++; used = 0; } used += w + CHIP_GAP; }
  return lines;
}

/** `sections`: how sessions are grouped under headers — by status (default) or by project. */
export function layoutSessions(sessions: LiveSession[], collapsed: Set<string>, showDone: Set<string> = new Set(), measure: MeasureText = estimate, now = Date.now(), width = 1400, sections: Sectioner = statusSections, tipped: ReadonlySet<string> = new Set()): GLayout {
  // a phone: a slim margin, so a full-size card fits the screen
  const padX = width < 520 ? 12 : PAD_X;
  const nodes: GNode[] = [], edges: GEdge[] = [], labels: GLabel[] = [], groups: GGroup[] = [];
  let y = 16;
  const rootH = (s: LiveSession) => RH + chipLines(s, measure) * CHIP_LINE + titleExtra(s, measure) + (s.job?.state === 'blocked' && (s.job.detail || s.job.needs) && (s.agents.find(x => x.id === 'main')?.last || s.recap) ? JOB_LINE : 0) /* the question over the activity (or recap) line, as GraphView draws it */ + (tipped.has(s.id) ? TIP_LINE : 0);
  const cols = Math.max(1, Math.floor((width - padX) / (RW + COL_GAP)));

  /** 4+ parallel sub-agents that have none of their own are drawn as small tiles, each with its own cord */
  // every sub-agent is a tile (one look at every level); a "show finished" summary row keeps its own card
  const tiles = (t: TreeItem) => t.children.length + (t.doneCount ?? 0) >= TILE_MIN && t.children.every(c => c.kind !== 'summary');
  /** how wide a session's block is: its card, then each level of sub-agents (tiles are narrower) */
  const treeW = (t: TreeItem, root = true, tile = false): number => {
    const w = root ? RW : tile ? TW : NW;
    if (!t.children.length) return w;
    const small = tiles(t);
    return w + GX + Math.max(...t.children.map(c => treeW(c, false, small)));
  };
  const placeTree = (s: LiveSession, tree: TreeItem, x0 = padX) => {
    const label: GLabel = { sessionId: s.id, x: x0, y, text: s.cwd };
    labels.push(label);
    y += 32; // room for the skill/MCP chips and the done badge above the node
    const place = (t: TreeItem, x: number, parent: GNode | null, tile = false): GNode => {
      const root = parent === null;
      const w = root ? RW : tile ? TW : NW, h = root ? rootH(s) : tile ? TH : NH, gy = tile ? TGY : GY;
      const node: GNode = t.kind === 'workflow'
        ? { id: `${s.id}/wf:${t.run!.id}`, kind: 'workflow', sessionId: s.id, run: t.run, root: false, x, y: 0, w, h, compact: true }
        : t.kind === 'summary'
        ? { id: `${s.id}/${t.parentId}:done`, kind: 'summary', sessionId: s.id, root: false, count: t.count, expanded: t.expanded, parentKey: `${s.id}/${t.parentId}`, x, y: 0, w, h }
        : { id: `${s.id}/${t.agent!.id}`, kind: 'agent', sessionId: s.id, agent: t.agent, root, x, y: 0, w, h, ...(tile ? { compact: true } : {}), ...(t.doneCount ? { doneCount: t.doneCount } : {}), ...(t.hidden ? { collapsedCount: t.hidden } : {}) };
      node.visibleChildren = t.children.length;
      nodes.push(node); // before its children: the DOM (and so the Tab order) goes card → its sub-agents, top to bottom
      if (!t.children.length) { node.y = y; y += h + gy; }
      else {
        const ys = y, mark = nodes.length;
        const small = tiles(t);
        // a narrow window: the sub-agents go under the card (indented) instead of off the right edge — a sub-agent's own
        // sub-agents too, when they would not fit beside it
        const stack = root ? stackAll : stackAll && x + treeW(t, false, tile) > width - 20;
        if (stack) y = ys + h + GY;
        const kids = t.children.map(c => place(c, stack ? x + STACK_IN : x + w + GX, node, small));
        if (small) y += GY - TGY; // the block ends with the normal gap
        const span = y - GY - ys;
        if (stack) node.y = ys;
        else if (root) {
          // the session card stays put: top-aligned with its first sub-agent, never moving as agents come and go
          node.y = ys;
          if (span < h) y = ys + h + GY;
        } else {
          if (span < h) { // tall card, few small children: centre the children block on the card
            const dy = (h - span) / 2;
            for (let i = mark; i < nodes.length; i++) nodes[i].y += dy;
            y = ys + h + GY;
          }
          const first = kids[0], last = kids[kids.length - 1];
          node.y = Math.min((first.y + first.h / 2 + last.y + last.h / 2) / 2 - h / 2, first.y + MAX_PARENT_DROP);
        }
        for (const k of kids) edges.push({ id: `${node.id}->${k.id}`, from: node.id, to: k.id, status: k.kind === 'workflow' ? 'running' : k.agent?.status ?? 'done', d: '', ...(stack ? { down: true } : {}) });
      }
      return node;
    };
    const root = place(tree, x0, null);
    label.y = root.y - 32; // the folder label stays right above its card
    y += 22;
  };

  /** sessions with nothing branching off them sit side by side, so a long idle list fills the width */
  const placeGrid = (list: { s: LiveSession; tree: TreeItem }[]) => {
    for (let i = 0; i < list.length; i += cols) {
      const row = list.slice(i, i + cols);
      // cards side by side share the row's height (their stats line up); each row is as tall as its tallest card
      const h = Math.max(RH, ...row.map(({ s }) => rootH(s)));
      let rowH = 0;
      row.forEach(({ s, tree }, c) => {
        const x = padX + c * (RW + COL_GAP);
        labels.push({ sessionId: s.id, x, y, text: s.cwd });
        nodes.push({ id: `${s.id}/${tree.agent!.id}`, kind: 'agent', sessionId: s.id, agent: tree.agent, root: true, x, y: y + 32, w: RW, h, visibleChildren: 0, ...(tree.doneCount ? { doneCount: tree.doneCount } : {}), ...(tree.hidden ? { collapsedCount: tree.hidden } : {}) });
        rowH = Math.max(rowH, 32 + h);
      });
      y += rowH + GY + 22;
    }
  };

  // a session card is as tall as its own content (a grid row matches its tallest card); stats stay pinned to the bottom
  // one direction for the whole view: if any session's sub-agents do not fit beside its card, every session stacks them
  // under its card (one beside, one under on the same screen read as a glitch)
  const stackAll = sessions.some(s => { const t = buildTree(s, collapsed, showDone, now); return !!t && t.children.length > 0 && padX + treeW(t) > width - 20; });
  for (const { sessions: list, ...b } of sections(sessions, now)) {
    const items = list.map(s => ({ s, tree: buildTree(s, collapsed, showDone, now) })).filter((x): x is { s: LiveSession; tree: TreeItem } => !!x.tree);
    if (!items.length) continue;
    groups.push({ ...b, count: items.length, y }); y += GROUP_H;
    // keep the order: flat cards fill grid rows; a session with agents takes its own row where it stands
    let run: typeof items = [];
    // sessions with sub-agents sit side by side while they fit the width (each block keeps its own cords), else they stack
    let trees: typeof items = [];
    const placeTrees = () => {
      let x = padX, top = y, bottom = y;
      for (const it of trees) {
        const bw = treeW(it.tree);
        if (x > padX && x + bw > width - 20) { x = padX; top = bottom; }
        y = top; placeTree(it.s, it.tree, x);
        bottom = Math.max(bottom, y);
        x += bw + COL_GAP;
      }
      y = bottom; trees = [];
    };
    for (const it of items) {
      if (!it.tree.children.length) { if (trees.length) placeTrees(); run.push(it); continue; }
      if (run.length) { placeGrid(run); run = []; }
      trees.push(it);
    }
    placeTrees();
    placeGrid(run);
  }
  // paths last: children may have been shifted after their edges were recorded
  const at = new Map(nodes.map(n => [n.id, n]));
  for (const e of edges) { const a = at.get(e.from)!, b = at.get(e.to)!; e.d = e.down ? `M${a.x + STACK_IN / 2},${a.y + a.h} V${b.y + b.h / 2 - 6} Q${a.x + STACK_IN / 2},${b.y + b.h / 2} ${a.x + STACK_IN / 2 + 6},${b.y + b.h / 2} L${b.x},${b.y + b.h / 2}` : e.via !== undefined ? `${edgePath(a.x + a.w, a.y + a.h / 2, e.via, b.y + b.h / 2)} L${b.x},${b.y + b.h / 2}` : edgePath(a.x + a.w, a.y + a.h / 2, b.x, b.y + b.h / 2); }
  // a margin after the rightmost card, but never one that makes the canvas wider than the view when the cards fit
  const right = nodes.reduce((m, n) => Math.max(m, n.x + n.w), 0);
  const W = right <= width ? Math.min(right + 60, Math.max(width, right)) : right + 60;
  const bottom = nodes.reduce((m, n) => Math.max(m, n.y + n.h), 0);
  // room under the last card so the floating Activity log tab never covers it
  return { nodes, edges, labels, groups, W, H: Math.max(y, bottom + 64) };
}

const OPEN_LABEL: Record<string, string> = { running: 'running', waiting: 'waiting', idle: 'idle', stale: 'no response', ended: 'ended' };
const OPEN_ORDER = ['running', 'waiting', 'idle', 'stale', 'ended'];

/** A session's sub-agents at every depth, split into not finished (open) and finished (done).
 *  open + done is always the number of sub-agents; `breakdown` names what the open ones are doing. */
/** open = not done (running, waiting, no response, ended); active = really running or waiting */
export function subAgentCounts(agents: LiveAgent[]): { open: number; active: number; done: number; breakdown: string } {
  const subs = agents.filter(a => a.id !== 'main');
  const done = subs.filter(a => a.status === 'done').length;
  const by = new Map<string, number>();
  for (const a of subs) if (a.status !== 'done') by.set(a.status, (by.get(a.status) ?? 0) + 1);
  const breakdown = OPEN_ORDER.filter(k => by.has(k)).map(k => `${by.get(k)} ${OPEN_LABEL[k]}`).join(' · ');
  return { open: subs.length - done, active: subs.filter(a => a.status === 'running' || a.status === 'waiting').length, done, breakdown };
}
