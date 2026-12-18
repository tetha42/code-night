import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPrecache, renderManifest, manifestPath } from '../scripts/generate-precache-manifest.mjs';

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('precache-manifest.js is up to date with files on disk (run the generator if this fails)', () => {
  assert.ok(existsSync(manifestPath), 'precache-manifest.js missing');
  assert.equal(readFileSync(manifestPath, 'utf8'), renderManifest(buildPrecache()));
});

test('every precached file exists and the shell is covered', async () => {
  const { PRECACHE_URLS, PRECACHE_VERSION } = await import(manifestPath);
  assert.match(PRECACHE_VERSION, /^[0-9a-f]{12}$/);
  for (const url of PRECACHE_URLS) if (url !== '.') assert.ok(existsSync(join(publicDir, url)), `${url} missing on disk`);
  for (const must of ['.', 'index.html', 'offline.html', 'manifest.webmanifest', 'css/tokens.css', 'icons/icon-192.png']) {
    assert.ok(PRECACHE_URLS.includes(must), `${must} not precached`);
  }
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  const entries = [...html.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  for (const entry of entries) assert.ok(PRECACHE_URLS.includes(entry), `entry script ${entry} not precached`);
  assert.equal(new Set(PRECACHE_URLS).size, PRECACHE_URLS.length, 'duplicates');
});

test('precache excludes sw.js, itself and large geometry data', async () => {
  const { PRECACHE_URLS } = await import(manifestPath);
  for (const bad of ['sw.js', 'js/pwa/precache-manifest.js', 'geo/yol-geometri.json']) assert.ok(!PRECACHE_URLS.includes(bad), bad);
});

test('sw.js imports the generated manifest and the pure router', () => {
  const sw = readFileSync(join(publicDir, 'sw.js'), 'utf8');
  assert.match(sw, /from '\.\/js\/pwa\/precache-manifest\.js'/);
  assert.match(sw, /from '\.\/js\/pwa\/route-request\.js'/);
  assert.match(sw, /SKIP_WAITING/);
});
