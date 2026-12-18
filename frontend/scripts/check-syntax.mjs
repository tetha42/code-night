// check-syntax.mjs — public/ ve test/ altındaki tüm .js/.mjs dosyalarına `node --check` uygular
// ve index.html'in (ve içe aktarma zincirinin) bütün statik modül yollarının diskte çözüldüğünü doğrular.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.m?js$/.test(name)) out.push(p);
  }
  return out;
}

let failures = 0;
for (const file of [...walk(publicDir), ...walk(join(root, 'test')), ...walk(join(root, 'scripts'))]) {
  try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); } catch (e) { failures++; console.error(`SYNTAX ${file}\n${e.stderr}`); }
}

// index.html → <script src>, ardından her modülün göreli import/import() yolları
const IMPORT_RE = /(?:import|export)\s[^'"`;]*?from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)|import\s*['"](\.[^'"]+)['"]/g;
const seen = new Set();
function visit(file) {
  if (seen.has(file)) return;
  seen.add(file);
  if (!existsSync(file)) { failures++; console.error(`MISSING ${file}`); return; }
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(IMPORT_RE)) visit(resolve(dirname(file), m[1] || m[2] || m[3]));
}
const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
for (const m of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)) visit(resolve(publicDir, m[1]));
for (const m of html.matchAll(/<link[^>]*\shref="((?!https?:|data:)[^"]+)"/g)) {
  if (!existsSync(resolve(publicDir, m[1]))) { failures++; console.error(`MISSING link ${m[1]}`); }
}
console.log(`${seen.size} modül çözüldü, ${failures} hata`);
process.exit(failures ? 1 : 0);
