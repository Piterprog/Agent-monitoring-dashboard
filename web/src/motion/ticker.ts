/** One requestAnimationFrame loop for every running tween on the page (40 tiles = 1 loop, not 40).
 *  A job returns true to keep running. The loop stops when no job is left. */
export type Job = (t: number) => boolean;

export function createTicker(raf: (f: (t: number) => void) => number = f => window.requestAnimationFrame(f)) {
  const jobs = new Set<Job>();
  let pending = false;
  const loop = (t: number) => {
    pending = false;
    for (const j of [...jobs]) if (!j(t)) jobs.delete(j);
    if (jobs.size) { pending = true; raf(loop); }
  };
  return {
    add(job: Job): () => void {
      jobs.add(job);
      if (!pending) { pending = true; raf(loop); }
      return () => { jobs.delete(job); };
    },
    size: () => jobs.size,
  };
}

export const ticker = createTicker();

export const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** Value of a from→to tween started at `start` lasting `dur`, at time `now`. */
export function tweenAt(from: number, to: number, start: number, now: number, dur: number): { v: number; done: boolean } {
  const p = Math.min(1, Math.max(0, (now - start) / dur));
  return { v: p >= 1 ? to : from + (to - from) * easeOut(p), done: p >= 1 };
}
