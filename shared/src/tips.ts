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
}

/** A Library entry: browse and search, no trigger. */
export interface LibraryEntry { id: string; topic: TipTopic; title: string; body: string; action?: TipAction; docUrl: string; verified: string }

export type TipsMode = 'on' | 'quiet' | 'off';
