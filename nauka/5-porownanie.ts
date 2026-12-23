/**
 * Porównanie z rzeczywistością: prawdziwe bloki, których wszystkie mieszkania znamy z transakcji.
 * Dla ich działek narzędzie liczy chłonność przy takich limitach, jakie naprawdę wykorzystano
 * (powierzchnia zabudowy, intensywność, liczba kondygnacji), i porównujemy PUM.
 *
 *   npm run porownanie -- <katalog-danych> [ile] [część/części]
 *
 * Działki, obrysy budynków i sąsiedztwo pobiera raz do <katalog-danych>/porownanie/teren.jsonl,
 * więc po zmianie w silniku porównanie powtarza się bez sieci.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sprobuj } from '../src/data/http.js';
import { uzytkowa } from '../src/engine/pum.js';
import { bloki, pobierzTeren, policzBlok, type TerenBloku, wymieszaj } from './bloki.js';

const [DANE = 'dane-nauka', ILE = '500', CZESC = '1/1'] = process.argv.slice(2);
const [czesc, czesci] = CZESC.split('/').map(Number) as [number, number];
const wszystkie = wymieszaj(bloki(DANE));
const proba = wszystkie.slice(0, Number(ILE)).filter((_, i) => i % czesci === czesc - 1);
console.error(`bloków spełniających warunki: ${wszystkie.length}, w tej części: ${proba.length}`);
const KATALOG = join(DANE, 'porownanie');
const PLIK = join(KATALOG, 'teren.jsonl');
mkdirSync(KATALOG, { recursive: true });
const tereny = new Map<string, TerenBloku>(
  existsSync(PLIK)
    ? readFileSync(PLIK, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as TerenBloku)
        .map((x) => [x.id, x] as const)
    : [],
);
const brakuje = proba.filter((b) => !tereny.has(b.id));
await Promise.all(
  [0, 1, 2].map(async () => {
    for (let b = brakuje.shift(); b; b = brakuje.shift()) {
      const t = await sprobuj(pobierzTeren(b));
      if (!t.ok) continue;
      tereny.set(b.id, t.dane);
      appendFileSync(PLIK, `${JSON.stringify(t.dane)}\n`);
    }
  }),
);

const wyniki: Record<string, unknown>[] = [];
const odpadly: Record<string, number> = {};
for (const b of proba) {
  const t = tereny.get(b.id);
  const p = t ? policzBlok(b, t) : { odpada: 'serwer nie odpowiedział' };
  if ('odpada' in p) {
    odpadly[p.odpada] = (odpadly[p.odpada] ?? 0) + 1;
    continue;
  }
  const { warianty, uwagi } = p.wynik;
  const zwykle = warianty.filter((x) => x.id !== 'MAKS').map((x) => uzytkowa(x.powierzchnie));
  const maks = warianty.find((x) => x.id === 'MAKS');
  wyniki.push({
    ...b,
    pum: Math.round(b.pum),
    dzialka_m2: Math.round(p.dzialka.powierzchnia),
    wGranicy: p.ustalenia.wGranicy?.length ?? 0,
    linia: p.ustalenia.liniaZabudowy,
    narzedzie: Math.round(Math.max(0, ...zwykle)),
    maks: maks ? Math.round(maks.powierzchnie.pum) : null,
    mieszkan: warianty[0]?.mieszkania ?? 0,
    ogranicza: warianty[0]?.ogranicza ?? uwagi.at(-1),
    niezgodne: warianty.flatMap((x) =>
      x.kontrole.filter((c) => c.status === 'niespełnione').map((c) => `${x.id} ${c.nazwa}: ${c.opis}`),
    ),
  });
}
writeFileSync(join(KATALOG, `${czesc}-${czesci}.json`), JSON.stringify({ blokow: proba.length, odpadly, wyniki }));
console.log(`KONIEC część ${CZESC}: ${wyniki.length} działek; odpadły: ${JSON.stringify(odpadly)}`);
