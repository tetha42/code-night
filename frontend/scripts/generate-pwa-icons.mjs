// Generates PNG icons (shield + snowflake) using only node stdlib. Usage: node scripts/generate-pwa-icons.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const BG = [5, 7, 10], ACCENT = [111, 227, 255];

function bezier(p0, p1, p2, p3, n = 24) {
  const pts = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
  }
  return pts;
}
// Shield outline in a 32x32 space (same shape as the page favicon).
const shield = [[16, 3.5], [6, 7.2], [6, 14.8],
  ...bezier([6, 14.8], [6, 21], [10.1, 26.1], [16, 28.5]),
  ...bezier([16, 28.5], [21.9, 26.1], [26, 21], [26, 14.8]), [26, 7.2]];

function segs(points, close) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) out.push([points[i], points[i + 1]]);
  if (close) out.push([points[points.length - 1], points[0]]);
  return out;
}
const flake = [];
const cx = 16, cy = 15.5;
for (let k = 0; k < 3; k++) {
  const a = (k * Math.PI) / 3, dx = Math.cos(a), dy = Math.sin(a);
  flake.push([[cx - 6 * dx, cy - 6 * dy], [cx + 6 * dx, cy + 6 * dy]]);
  for (const s of [-1, 1]) { // small barbs near both ends of each arm
    for (const e of [-1, 1]) {
      const bx = cx + e * 4 * dx, by = cy + e * 4 * dy;
      for (const side of [-1, 1]) {
        const ba = a + side * (Math.PI / 4) + (e < 0 ? Math.PI : 0);
        flake.push([[bx, by], [bx + 1.8 * Math.cos(ba), by + 1.8 * Math.sin(ba)]]);
      }
    }
    break;
  }
}
const shieldSegs = segs(shield, true);

function distSeg(px, py, [[ax, ay], [bx, by]]) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}
function inside(px, py, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
// coverage of "ink" at a point in 32-space
function ink(x, y) {
  let d = Infinity;
  for (const s of shieldSegs) d = Math.min(d, distSeg(x, y, s));
  if (d < 1.1) return 1;
  for (const s of flake) if (distSeg(x, y, s) < 0.8) return 1;
  if (inside(x, y, shield)) return 0.0;
  return 0;
}
function inkFill(x, y) { return inside(x, y, shield) ? 0.1 : 0; } // faint glow inside shield

function render(size, maskable) {
  const scale = maskable ? 0.58 : 0.8; // content fraction of the canvas
  const unit = (size * scale) / 32, off = (size - 32 * unit) / 2;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const SS = 3;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let a = 0, f = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const px = (x + (sx + 0.5) / SS - off) / unit, py = (y + (sy + 0.5) / SS - off) / unit;
        a += ink(px, py); f += inkFill(px, py);
      }
      a /= SS * SS; f /= SS * SS;
      const i = y * (size * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 3; c++) {
        const base = BG[c] + (ACCENT[c] - BG[c]) * f;
        raw[i + c] = Math.round(base + (ACCENT[c] - base) * a);
      }
      raw[i + 3] = 255;
    }
  }
  return raw;
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, maskable) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(render(size, maskable), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(outDir, { recursive: true });
const jobs = [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true], ['apple-touch-icon.png', 180, true]];
for (const [name, size, mask] of jobs) writeFileSync(join(outDir, name), png(size, mask));
const path = shield.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`).join('') + 'Z';
const arms = flake.map(([[a, b], [c, d]]) => `M${a.toFixed(2)} ${b.toFixed(2)}L${c.toFixed(2)} ${d.toFixed(2)}`).join('');
writeFileSync(join(outDir, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#05070a"/><path d="${path}" fill="#6fe3ff" fill-opacity=".1" stroke="#6fe3ff" stroke-width="2.2" stroke-linejoin="round"/><path d="${arms}" stroke="#6fe3ff" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>\n`);
console.log('icons written to', outDir);
