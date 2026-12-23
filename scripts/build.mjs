// Buduje serwer do jednego katalogu dist: kod, widok 3D w jednym pliku HTML, czcionki i moduł WASM.
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, context } from 'esbuild';

const katalog = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(katalog, 'dist');
const zasoby = join(dist, 'zasoby');
const wymagaj = createRequire(import.meta.url);
const obserwuj = process.argv.includes('--watch');

await rm(dist, { recursive: true, force: true });
await mkdir(zasoby, { recursive: true });

const katalogCzcionek = (rodzina) => dirname(wymagaj.resolve(`@fontsource/${rodzina}/package.json`));
const czcionka = (rodzina, podzbior, waga, roz) =>
  readFile(join(katalogCzcionek(rodzina), 'files', `${rodzina}-${podzbior}-${waga}-normal.${roz}`));

/** Pełne kroje TTF do rysunków PNG i raportu PDF. */
const krojTtf = (rodzina, odmiana) => {
  const katalogKroju = dirname(wymagaj.resolve(`@expo-google-fonts/${rodzina}/package.json`));
  const nazwa = rodzina === 'barlow' ? 'Barlow' : 'BarlowCondensed';
  return join(katalogKroju, odmiana, `${nazwa}_${odmiana}.ttf`);
};
for (const [rodzina, odmiana, plik] of [
  ['barlow', '400Regular', 'barlow-400.ttf'],
  ['barlow', '500Medium', 'barlow-500.ttf'],
  ['barlow', '600SemiBold', 'barlow-600.ttf'],
  ['barlow-condensed', '600SemiBold', 'barlow-condensed-600.ttf'],
])
  await copyFile(krojTtf(rodzina, odmiana), join(zasoby, plik));
await copyFile(join(dirname(wymagaj.resolve('@resvg/resvg-wasm')), 'index_bg.wasm'), join(zasoby, 'resvg.wasm'));

/** Czcionki wpisane w CSS: widok i raport działają bez dostępu do sieci. */
const ZAKRES = {
  latin:
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212',
  'latin-ext': 'U+0100-02BA,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0',
};
const krojeCss = async (kroje) =>
  (
    await Promise.all(
      kroje.flatMap(([rodzina, nazwa, waga]) =>
        ['latin', 'latin-ext'].map(async (p) => {
          const b = (await czcionka(rodzina, p, waga, 'woff2')).toString('base64');
          return `@font-face{font-family:'${nazwa}';font-weight:${waga};font-display:swap;src:url(data:font/woff2;base64,${b}) format('woff2');unicode-range:${ZAKRES[p]}}`;
        }),
      ),
    )
  ).join('');
const czcionkiCss = await krojeCss([
  ['barlow', 'Barlow', 400],
  ['barlow', 'Barlow', 500],
  ['barlow', 'Barlow', 600],
  ['barlow-condensed', 'Barlow Condensed', 500],
  ['barlow-condensed', 'Barlow Condensed', 600],
]);
await writeFile(join(zasoby, 'czcionki.css'), czcionkiCss);

/** Skrypt i style widoku trafiają do jednego pliku HTML, bo aplikacje pokazują go w odizolowanej ramce. */
const widok = {
  name: 'widok',
  setup(b) {
    b.onEnd(async (w) => {
      const js = w.outputFiles?.find((f) => f.path.endsWith('.js'))?.text;
      if (!js) return;
      const [html, css] = await Promise.all(
        ['widok.html', 'widok.css'].map((n) => readFile(join(katalog, 'src/ui', n), 'utf8')),
      );
      const gotowy = html
        .replace('/*CZCIONKI*/', () => czcionkiCss)
        .replace('/*STYLE*/', () => css)
        .replace('/*SKRYPT*/', () => js.replaceAll('</script', '<\\/script'));
      await writeFile(join(zasoby, 'widok.html'), gotowy);
    });
  },
};

/**
 * Dane o znakach Unicode biblioteka czyta w Node z osobnego pliku obok siebie, którego w paczce nie ma.
 * Wersja przeglądarkowa ma je wpisane w kod.
 */
const daneZnakow = {
  name: 'dane-znakow',
  setup(b) {
    b.onResolve({ filter: /^#binary-trie$/ }, (a) => ({ path: join(a.resolveDir, PLIK_ZNAKOW) }));
  },
};
const PLIK_ZNAKOW = JSON.parse(await readFile(join(katalog, 'node_modules/unicode-properties/package.json'), 'utf8'))
  .imports['#binary-trie'].default;

const { version: wersja } = JSON.parse(await readFile(join(katalog, 'package.json'), 'utf8'));
const wspolne = {
  bundle: true,
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
  define: { __WERSJA__: JSON.stringify(wersja) },
};
const zadania = [
  {
    ...wspolne,
    entryPoints: [join(katalog, 'src/index.ts')],
    outdir: dist,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    splitting: true,
    minify: false,
    chunkNames: '[name]-[hash]',
    plugins: [daneZnakow],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  },
  {
    ...wspolne,
    entryPoints: [join(katalog, 'src/ui/widok.ts')],
    outfile: join(zasoby, 'widok.js'),
    write: false,
    platform: 'browser',
    target: 'es2022',
    format: 'iife',
    plugins: [widok],
  },
];

/** Treść licencji wszystkich bibliotek, których kod trafił do paczki. */
async function licencje(wyniki) {
  const pakiety = new Set(['@expo-google-fonts/barlow', '@expo-google-fonts/barlow-condensed']);
  for (const w of wyniki)
    for (const p of Object.keys(w.metafile.inputs)) {
      const m = p.match(/^.*node_modules\/((?:@[^/]+\/)?[^/]+)\//);
      if (m) pakiety.add(m[1]);
    }
  const opisy = await Promise.all(
    [...pakiety].sort().map(async (nazwa) => {
      const k = join(katalog, 'node_modules', nazwa);
      const { version, license } = JSON.parse(await readFile(join(k, 'package.json'), 'utf8'));
      const plik = (await readdir(k)).find((f) => /^(licen[cs]e|copying|ofl)/i.test(f));
      const tresc = plik ? (await readFile(join(k, plik), 'utf8')).trim() : '';
      return `${nazwa} ${version} (${license ?? 'licencja w treści'})\n\n${tresc}`;
    }),
  );
  await writeFile(join(dist, 'LICENCJE.txt'), `${opisy.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`);
}

if (obserwuj) for (const z of zadania) await (await context(z)).watch();
else await licencje(await Promise.all(zadania.map((z) => build(z))));
await chmod(join(dist, 'index.js'), 0o755).catch(() => {});
