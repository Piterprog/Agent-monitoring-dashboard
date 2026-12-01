/** What the ingester could not use, per file and in total (since the server started), for /api/health. */

const DAY = 86_400_000;
/** files changed within this window count as "recent" for the format warning */
const RECENT_MS = 7 * DAY;
/** too few recent lines say nothing about the format */
const MIN_RECENT_LINES = 50;
/** share of recent lines that were not recognised before the dashboard says the format may have changed */
const WARN_SHARE = 0.2;
const TOP_TYPES = 10;

export interface FileCounts { lines: number; skipped: number; unknown: number; mtimeMs: number }

export interface IngestSummary {
  /** transcript files read since start */
  files: number;
  lines: number;
  /** not JSON / not an object */
  skipped: number;
  /** a line type the parser does not know (or a known type in an unreadable shape) */
  unknown: number;
  /** the most frequent unknown line types (top 10) */
  unknownTypes: Record<string, number>;
  /** files that could not be read at all */
  fileErrors: number;
  /** more than 20% of the lines in recently changed files were not recognised: a newer Claude Code format? */
  formatWarning: boolean;
}

export interface IndexProgress { running: boolean; done: number; total: number; bytesDone: number; bytesTotal: number }
export interface IngestStatus { ingest: IngestSummary; index: IndexProgress }

export class IngestCounters {
  private files = new Map<string, FileCounts>();
  private types = new Map<string, number>();
  private errors = new Set<string>();

  file(path: string, mtimeMs: number): FileCounts {
    let f = this.files.get(path);
    if (!f) { f = { lines: 0, skipped: 0, unknown: 0, mtimeMs }; this.files.set(path, f); }
    f.mtimeMs = mtimeMs;
    this.errors.delete(path);
    return f;
  }

  unknown(f: FileCounts, type: string): void {
    f.unknown++;
    this.types.set(type, (this.types.get(type) ?? 0) + 1);
  }

  fileError(path: string): void { this.errors.add(path); }

  summary(now: number): IngestSummary {
    let lines = 0, skipped = 0, unknown = 0, rLines = 0, rBad = 0;
    for (const f of this.files.values()) {
      lines += f.lines; skipped += f.skipped; unknown += f.unknown;
      if (now - f.mtimeMs <= RECENT_MS) { rLines += f.lines; rBad += f.skipped + f.unknown; }
    }
    const unknownTypes = Object.fromEntries([...this.types].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP_TYPES));
    return { files: this.files.size, lines, skipped, unknown, unknownTypes, fileErrors: this.errors.size, formatWarning: rLines >= MIN_RECENT_LINES && rBad / rLines > WARN_SHARE };
  }
}

/** The running ingester's status, read by /api/health (null until one has started). */
let provider: (() => IngestStatus) | null = null;
export function provideIngestStatus(fn: (() => IngestStatus) | null): void { provider = fn; }
export function currentIngestStatus(): IngestStatus {
  return provider?.() ?? { ingest: new IngestCounters().summary(0), index: { running: false, done: 0, total: 0, bytesDone: 0, bytesTotal: 0 } };
}
