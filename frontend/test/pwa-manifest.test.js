import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.webmanifest'), 'utf8'));
const tokens = readFileSync(join(publicDir, 'css', 'tokens.css'), 'utf8');

function pngSize(file) {
  const buf = readFileSync(file);
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${file} is not a PNG`);
  assert.equal(buf.subarray(12, 16).toString(), 'IHDR');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('manifest has required fields', () => {
  assert.equal(manifest.name, 'Kış Kalkanı');
  assert.ok(manifest.short_name && manifest.short_name.length <= 12);
  assert.equal(manifest.start_url, '.');
  assert.equal(manifest.scope, '.');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
});

test('manifest colors match design tokens (--bg)', () => {
  const bg = /--bg:\s*(#[0-9a-f]{6})/i.exec(tokens)[1].toLowerCase();
  assert.equal(manifest.background_color.toLowerCase(), bg);
  assert.equal(manifest.theme_color.toLowerCase(), bg);
});

test('icons exist, PNG dimensions match declared sizes', () => {
  const pngs = manifest.icons.filter((i) => i.type === 'image/png');
  for (const icon of manifest.icons) assert.ok(existsSync(join(publicDir, icon.src)), `${icon.src} missing`);
  for (const icon of pngs) {
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.deepEqual(pngSize(join(publicDir, icon.src)), [w, h], icon.src);
  }
});

test('icons cover 192, 512 and maskable', () => {
  const has = (size, purpose) => manifest.icons.some((i) => i.sizes === size && i.purpose.split(' ').includes(purpose));
  assert.ok(has('192x192', 'any'));
  assert.ok(has('512x512', 'any'));
  assert.ok(has('512x512', 'maskable'));
});

test('offline page and apple-touch icon exist', () => {
  assert.ok(existsSync(join(publicDir, 'offline.html')));
  assert.deepEqual(pngSize(join(publicDir, 'icons', 'apple-touch-icon.png')), [180, 180]);
});
