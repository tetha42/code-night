// seed-fixtures.js — data/seed JSON dosyalarını okuyup sahte fetch yollarına çevirir.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonResponse } from './fake-fetch.js';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const readJson = (relative) => JSON.parse(readFileSync(join(REPO_ROOT, relative), 'utf8'));

/** API yokken statik yedek yollar (data/<dosya>) sahte sunucudan servis edilir */
export function staticSeedRoutes() {
  const routes = {};
  for (const f of ['yerlesimler', 'yollar', 'hava', 'S1_kapatma_listesi']) {
    const body = readFileSync(join(REPO_ROOT, 'data/seed', `${f}.json`), 'utf8');
    routes[`data/${f}.json`] = () => jsonResponse(200, body, { ETag: `"${f}-v1"` });
  }
  return routes;
}
