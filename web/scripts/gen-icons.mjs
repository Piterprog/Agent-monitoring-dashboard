#!/usr/bin/env node
// Renders the app icons (web/public/icons/*.png) from the shapes of web/public/favicon.svg.
// No rasteriser is installed in this project, so this is a tiny signed-distance renderer + PNG encoder
// using only node:zlib. Re-run after changing the logo: node web/scripts/gen-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/icons');

// ---- the logo, in favicon.svg's 64×64 viewBox -------------------------------------------------------------
const ORANGE_A = [0xff, 0x9a, 0x3d], ORANGE_B = [0xe8, 0x59, 0x0c], WHITE = [255, 255, 255], DARK = [0x2a, 0x12, 0x06];
const cubic = (p0, p1, p2, p3, n = 48) => Array.from({ length: n + 1 }, (_, i) => {
  const t = i / n, u = 1 - t;
  return [u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]];
});
const STROKES = [cubic([20, 32], [30, 32], [30, 20], [42, 20]), cubic([20, 32], [30, 32], [30, 44], [42, 44])];
const STROKE_HALF = 1.6;
const DOTS = [{ c: [20, 32], r: 6.5, color: WHITE }, { c: [44, 20], r: 5, color: WHITE }, { c: [44, 44], r: 5, color: DARK }];

// gradient x1=0 y1=0 x2=1 y2=1 over the 60×60 box at (2,2)
const gradient = (x, y) => { const t = Math.min(1, Math.max(0, (x - 2 + y - 2) / 120)); return ORANGE_A.map((a, i) => a + (ORANGE_B[i] - a) * t); };

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const polyDist = (px, py, pts) => { let d = Infinity; for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(px, py, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])); return d; };
function roundRectDist(px, py, x, y, w, h, r) {
  const cx = x + w / 2, cy = y + h / 2, qx = Math.abs(px - cx) - (w / 2 - r), qy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * kind 'any': the favicon as is (rounded tile, transparent corners).
 * kind 'full': full-bleed gradient with the mark scaled into the centre — for maskable icons (the mark stays in
 * the 80% safe circle) and the Apple touch icon (Safari / the Dock add their own rounding).
 */
function render(size, kind, markScale = 1) {
  const px = new Float64Array(size * size * 4); // premultiplied RGBA, 0..1
  const over = (i, rgb, a) => { if (a <= 0) return; const k = 1 - a; px[i] = rgb[0] / 255 * a + px[i] * k; px[i + 1] = rgb[1] / 255 * a + px[i + 1] * k; px[i + 2] = rgb[2] / 255 * a + px[i + 2] * k; px[i + 3] = a + px[i + 3] * k; };
  const cover = d => Math.min(1, Math.max(0, 0.5 - d)); // d in pixels, signed
  const unit = size / 64;
  const scale = unit * markScale; // pixels per logo unit for the mark
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, sx = x + 0.5, sy = y + 0.5;
    // background, in plain viewBox units
    const bx = sx / unit, by = sy / unit;
    if (kind === 'any') over(i, gradient(bx, by), cover(roundRectDist(bx, by, 2, 2, 60, 60, 16) * unit));
    else over(i, gradient(bx, by), 1);
    // the mark, scaled around the centre
    const mx = 32 + (sx - size / 2) / scale, my = 32 + (sy - size / 2) / scale;
    let sd = Infinity; for (const s of STROKES) sd = Math.min(sd, polyDist(mx, my, s));
    over(i, WHITE, cover((sd - STROKE_HALF) * scale));
    for (const d of DOTS) over(i, d.color, cover((Math.hypot(mx - d.c[0], my - d.c[1]) - d.r) * scale));
  }
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    out[i + 3] = Math.round(a * 255);
    for (let c = 0; c < 3; c++) out[i + c] = a ? Math.round(Math.min(1, px[i + c] / a) * 255) : 0;
  }
  return out;
}

// ---- PNG -----------------------------------------------------------------------------------------------------
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const ICONS = [
  { file: 'icon-192.png', size: 192, kind: 'any' },
  { file: 'icon-512.png', size: 512, kind: 'any' },
  { file: 'icon-maskable-512.png', size: 512, kind: 'full', markScale: 64 / 60 * 0.98 }, // mark within the safe circle
  { file: 'apple-touch-icon.png', size: 180, kind: 'full', markScale: 64 / 52 },
];
fs.mkdirSync(OUT, { recursive: true });
for (const ic of ICONS) {
  fs.writeFileSync(path.join(OUT, ic.file), encodePng(ic.size, render(ic.size, ic.kind, ic.markScale)));
  console.log('wrote', path.join('web/public/icons', ic.file));
}
