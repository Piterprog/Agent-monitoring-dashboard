import fs from 'node:fs/promises';

const CHUNK = 1 << 20; // 1 MB

export interface TailState { offset: number; size: number }
export interface TailResult extends TailState { lines: string[] }

/**
 * Reads complete `\n`-terminated lines appended since `prev.offset`.
 * A trailing partial line is held back (offset stays before it).
 * If the file shrank below the previous offset it was truncated/replaced: restart at 0.
 * Reads at most ~maxBytes per call (more only if a single line is longer); callers loop while offset < size.
 */
export async function readNewLines(path: string, prev: TailState | null, maxBytes = 8 * CHUNK): Promise<TailResult> {
  let fh: fs.FileHandle;
  try {
    fh = await fs.open(path, 'r');
  } catch {
    return { lines: [], offset: 0, size: 0 };
  }
  try {
    const { size } = await fh.stat();
    let start = prev?.offset ?? 0;
    if (start > size) start = 0;
    if (start === size) return { lines: [], offset: start, size };

    const bufs: Buffer[] = [];
    let pos = start;
    let sawNl = false;
    while (pos < size && (pos - start < maxBytes || !sawNl)) {
      const budget = maxBytes - (pos - start);
      const len = Math.min(CHUNK, size - pos, budget > 0 ? budget : CHUNK);
      const buf = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(buf, 0, len, pos);
      if (bytesRead === 0) break;
      const got = bytesRead === len ? buf : buf.subarray(0, bytesRead);
      if (!sawNl && got.includes(0x0a)) sawNl = true;
      bufs.push(got);
      pos += bytesRead;
    }
    const all = Buffer.concat(bufs);
    const lastNl = all.lastIndexOf(0x0a);
    if (lastNl < 0) return { lines: [], offset: start, size };
    // decode only complete bytes (a newline never splits a UTF-8 sequence)
    const text = all.subarray(0, lastNl).toString('utf8');
    const lines = text.split('\n').filter(l => l.length > 0);
    return { lines, offset: start + lastNl + 1, size };
  } finally {
    await fh.close();
  }
}
