import fs from 'node:fs';
import type { Limits } from '@av/shared';

const STALE_MS = 15 * 60_000;

export function readLimits(file: string, now: number): Limits | null {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof j?.ts !== 'number') return null;
    const win = (x: any) => (x && typeof x.usedPct === 'number' ? { usedPct: x.usedPct, resetsAt: Number(x.resetsAt ?? 0) * 1000 } : undefined);
    const fiveHour = win(j.fiveHour), sevenDay = win(j.sevenDay), sevenDaySonnet = win(j.sevenDaySonnet), sevenDayOpus = win(j.sevenDayOpus);
    const modelScoped = Array.isArray(j.modelScoped)
      ? j.modelScoped.flatMap((m: any) => { const w = win(m); return w && typeof m.name === 'string' && m.name ? [{ name: m.name.slice(0, 60), ...w }] : []; }).slice(0, 10)
      : [];
    return {
      ts: j.ts, ...(fiveHour ? { fiveHour } : {}), ...(sevenDay ? { sevenDay } : {}),
      ...(sevenDaySonnet ? { sevenDaySonnet } : {}), ...(sevenDayOpus ? { sevenDayOpus } : {}), ...(modelScoped.length ? { modelScoped } : {}),
      stale: now - j.ts > STALE_MS,
    };
  } catch { return null; }
}
