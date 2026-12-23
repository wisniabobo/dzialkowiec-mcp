// Uruchamia skrypt .ts z katalogu nauka na bieżących źródłach, z krojami i zasobami zbudowanej paczki.
//   node scripts/ts.mjs nauka/5-porownanie.ts <argumenty>
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { daneZnakow } from './wtyczki.mjs';

const katalog = fileURLToPath(new URL('..', import.meta.url));
if (!existsSync(join(katalog, 'dist/zasoby/widok.html'))) await import('./build.mjs');
const [skrypt = '', ...argumenty] = process.argv.slice(2);
// Obok zbudowanego serwera, bo stamtąd kod czyta kroje i widok 3D.
const wynik = join(katalog, 'dist', `_${process.pid}.mjs`);
await build({
  entryPoints: [resolve(skrypt)],
  outfile: wynik,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  logLevel: 'warning',
  plugins: [daneZnakow],
  external: ['esbuild'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
process.argv = [process.argv[0], resolve(skrypt), ...argumenty];
try {
  await import(pathToFileURL(wynik).href);
} finally {
  await rm(wynik, { force: true });
}
