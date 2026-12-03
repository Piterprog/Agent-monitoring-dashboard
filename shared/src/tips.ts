/** Smart tips: a rule noticed something in the user's own data and has one habit to suggest. */
export type TipLevel = 'urgent' | 'tip' | 'idea';
export type TipTopic = 'context' | 'models' | 'agents' | 'skills' | 'workflow' | 'permissions' | 'plugins';
export const TIP_LEVEL_RANK: Record<TipLevel, number> = { idea: 0, tip: 1, urgent: 2 };

/** prompt = text for Claude (Copy, Ask Claude) · command = for the terminal / TUI (Copy) · open = a dashboard route */
export interface TipAction { kind: 'prompt' | 'command' | 'open'; text: string; route?: string }

export interface Tip {
  /** rule:subject:episode — one occurrence */
  key: string;
  rule: string;
  level: TipLevel;
  topic: TipTopic;
  /** the card it belongs to; absent = across your sessions */
  sessionId?: string;
  /** what a rest applies to: the session, plugin, command prefix… or '*' */
  subject: string;
  /** the habit, imperative */
  title: string;
  /** the evidence, from the user's own data */
  why: string;
  action: TipAction;
  /** official docs page (opened only by the user's click) */
  docUrl: string;
  firedAt: number;
  /** urgent and allowed to pop up now (once, across tabs) */
  popup?: boolean;
  /** first seen in the last day (the Tips tab badge) */
  isNew?: boolean;
  /** a plugin recommendation (Extensions → Recommended for your work) */
  plugin?: { name: string; description: string; category?: string };
  /** the Library entry that teaches this habit ("Learn how →") */
  learn?: string;
}

/** Basics → Daily habits → Power user */
export type LibraryLevel = 'basics' | 'daily' | 'power';
/** guide = how a feature makes you better · recipe = a ready prompt for a real workflow · skill = the "Write a skill" guide */
export type LibraryKind = 'guide' | 'recipe' | 'skill';
export const LIBRARY_LEVELS: { id: LibraryLevel; label: string; hint: string }[] = [
  { id: 'basics', label: 'Basics', hint: 'Keep Claude focused: context, memory, modes, undo' },
  { id: 'daily', label: 'Daily habits', hint: 'How good sessions run: plan, verify, review' },
  { id: 'power', label: 'Power user', hint: 'Sub-agents, skills, hooks, automation' },
];

/** A Library entry: browse and search, no trigger. */
export interface LibraryEntry {
  id: string;
  kind: LibraryKind;
  level: LibraryLevel;
  topic: TipTopic;
  title: string;
  /** one or two lines: what it is and why it makes you better */
  body: string;
  /** "How": the steps, in order */
  steps?: string[];
  /** an example (a prompt, a file, a command line) shown as code */
  example?: string;
  action?: TipAction;
  /** a habit the dashboard can see in your own data (Library → "You do this" / "New for you") */
  habit?: string;
  docUrl: string;
  verified: string;
}

/** A habit, as seen in the user's own data over the retention window. */
export interface HabitState { doing: boolean; evidence: string }

/** GET /api/tips/library */
export interface LibraryReport {
  entries: LibraryEntry[];
  /** habit id → what the data shows (absent = cannot be seen yet, e.g. no toolkit scan) */
  habits: Record<string, HabitState>;
  /** the three not-yet-used habits that pay off most for this user, with the reason in words */
  next: { id: string; reason: string }[];
  /** the user's own skills (Write a skill): from the toolkit scan */
  skills?: { own: number; ownUnused: number; used: number };
}

export type TipsMode = 'on' | 'quiet' | 'off';
