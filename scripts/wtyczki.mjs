// Wtyczki esbuild wspólne dla budowania paczki i uruchamiania skryptów z katalogu nauka.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const unicode = new URL('../node_modules/unicode-properties/package.json', import.meta.url);
const PLIK_ZNAKOW = JSON.parse(readFileSync(unicode, 'utf8')).imports['#binary-trie'].default;

/**
 * Dane o znakach Unicode biblioteka czyta w Node z osobnego pliku obok siebie, którego w paczce nie ma.
 * Wersja przeglądarkowa ma je wpisane w kod.
 */
export const daneZnakow = {
  name: 'dane-znakow',
  setup(b) {
    b.onResolve({ filter: /^#binary-trie$/ }, (a) => ({ path: join(a.resolveDir, PLIK_ZNAKOW) }));
  },
};
