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
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { sprobuj, tekst } from '../src/data/http.js';
import { rozpoznajSasiedztwo } from '../src/data/sasiedztwo.js';
import { czytajWkt, dzialkiPoId } from '../src/data/uldk.js';
import { policzChlonnosc } from '../src/engine/chlonnosc.js';
import { uzytkowa } from '../src/engine/pum.js';
import { mieszkaniaWPowiecie } from '../src/engine/wzorce.js';
import { dzialkaZObrysow, type Sasiedztwo } from '../src/geo/dzialka.js';
import {
  odlegloscObszarow,
  type Pierscien,
  type Punkt,
  pole,
  przeciecie,
  punktWewnetrzny,
} from '../src/geo/geometria.js';
import { zPuwg92 } from '../src/geo/puwg.js';

const [DANE = 'dane-nauka', ILE = '200', CZESC = '1/1'] = process.argv.slice(2);
const [czesc, czesci] = CZESC.split('/').map(Number) as [number, number];
const wiersze = (plik: string) =>
  gunzipSync(readFileSync(plik))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));

export interface Blok {
  id: string;
  dzialka: string;
  n: number;
  pz: number;
  lokali: number;
  pum: number;
  rok: number;
}

/** Bloki stojące same na swojej działce, z co najmniej 90% mieszkań w transakcjach i ciągłą numeracją. */
function bloki(): Blok[] {
  const wynik: Blok[] = [];
  for (const f of readdirSync(join(DANE, 'budynki')).filter((x) => x.endsWith('.gz'))) {
    const lokale = join(DANE, 'lokale', f);
    if (!existsSync(lokale)) continue;
    const wBudynku = new Map<string, Map<number, { m: number; rok: number; mieszkanie: boolean }>>();
    for (const [id = '', funkcja, , , pow = '', , rok, rynek] of wiersze(lokale)) {
      const nr = id.match(/^(.*_BUD)\.(\d+)_LOK$/);
      const m = Number(pow.replace(',', '.'));
      if (!nr || !(m >= 8 && m <= 400)) continue;
      const b = wBudynku.get(nr[1] as string) ?? new Map();
      b.set(Number(nr[2]), { m, rok: rynek === 'P' ? Number(rok) : 0, mieszkanie: funkcja === 'mieszkalna' });
      wBudynku.set(nr[1] as string, b);
    }
    const naDzialce = new Map<string, number>();
    const budynki = wiersze(join(DANE, 'budynki', f));
    const dzialka = (id: string) => id.replace(/\.[^.]*_BUD$/, '');
    for (const [id = '', , , , pz] of budynki)
      if (Number(pz) > 60) naDzialce.set(dzialka(id), (naDzialce.get(dzialka(id)) ?? 0) + 1);
    for (const [id = '', k, , rodzaj = '', pz] of budynki) {
      const L = wBudynku.get(id);
      const n = Number(k);
      if (!L || !/wielorodz/.test(rodzaj) || n < 3 || n > 12 || naDzialce.get(dzialka(id)) !== 1) continue;
      const wszystkich = Math.max(...L.keys());
      const w = [...L.values()];
      const lata = w.map((x) => x.rok).filter(Boolean);
      if (L.size < 10 || L.size / wszystkich < 0.9 || !lata.length || Math.min(...lata) < 2010) continue;
      // Gdy lokale zajmują mniej niż 45% albo więcej niż 95% kondygnacji, rejestry sobie przeczą
      // (zwykle zła liczba pięter), więc nie ma z czym porównywać.
      const udzial = ((w.reduce((s, x) => s + x.m, 0) / w.length) * wszystkich) / (Number(pz) * n);
      if (udzial < 0.45 || udzial > 0.95) continue;
      wynik.push({
        id,
        dzialka: dzialka(id),
        n,
        pz: Number(pz),
        lokali: wszystkich,
        pum: (w.reduce((s, x) => s + x.m, 0) / w.length) * wszystkich,
        rok: Math.min(...lata),
      });
    }
  }
  return wynik;
}

/** Losowanie powtarzalne, żeby każdy dostał tę samą próbę. */
function wymieszaj<T>(t: T[]): T[] {
  let s = 20261223;
  const los = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  return t
    .map((x) => [los(), x] as const)
    .sort((a, b) => a[0] - b[0])
    .map((x) => x[1]);
}

/** Obrys budynku z ULDK: potrzebny, żeby wiedzieć, przy których granicach pozwolono stanąć. */
async function obrysBudynku(id: string): Promise<Pierscien[]> {
  const url = `https://uldk.gugik.gov.pl/?request=GetBuildingById&id=${encodeURIComponent(id)}&result=geom_wkt&srid=2180`;
  const t = await tekst(url, { zrodlo: 'ULDK (GUGiK)', proby: 4, przerwa: 800 });
  return t.startsWith('0') ? czytajWkt(t.split('\n')[1] ?? '') : [];
}

interface TerenBloku {
  id: string;
  dzialka: Pierscien[];
  budynek: Pierscien[];
  boki: Sasiedztwo[];
  /** Dlaczego tej działki nie da się porównać. */
  odpada?: string;
}

async function pobierzTeren(b: Blok): Promise<TerenBloku> {
  const { dzialki } = await dzialkiPoId([b.dzialka], 60_000);
  const w: TerenBloku = { id: b.id, dzialka: dzialki[0]?.obrysy ?? [], budynek: [], boki: [] };
  if (!w.dzialka.length) return { ...w, odpada: 'działki nie ma już w ewidencji' };
  const d = dzialkaZObrysow(w.dzialka);
  const A = d.powierzchnia;
  // Działka mniejsza od budynku albo wielki teren osiedla to nie jest działka tej inwestycji.
  if (b.pz / A > 0.7 || b.pz / A < 0.12 || A < 500 || A > 15_000)
    return { ...w, odpada: 'działka nie odpowiada jednej inwestycji' };
  w.budynek = await obrysBudynku(b.id);
  if (!w.budynek.length) return { ...w, odpada: 'powiat nie udostępnia obrysu budynku' };
  await rozpoznajSasiedztwo(d, null);
  w.boki = d.boki.map((k) => k.sasiedztwo);
  return w;
}

const wszystkie = wymieszaj(bloki());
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
const odrzuc = (powod: string) => {
  odpadly[powod] = (odpadly[powod] ?? 0) + 1;
};
for (const b of proba) {
  const t = tereny.get(b.id);
  if (!t || t.odpada) {
    odrzuc(t?.odpada ?? 'serwer nie odpowiedział');
    continue;
  }
  const dzialka = dzialkaZObrysow(t.dzialka);
  const A = dzialka.powierzchnia;
  const stoi = t.budynek.map((r) => r.map((p) => ({ x: p.x - dzialka.poczatek.x, y: p.y - dzialka.poczatek.y })));
  // Budynek wystający poza działkę stoi na kilku naraz, więc ta jedna nie jest działką inwestycji.
  if (pole(przeciecie(stoi, dzialka.obrys)) < 0.95 * pole(stoi)) {
    odrzuc('budynek stoi na kilku działkach');
    continue;
  }
  const doBoku = (k: (typeof dzialka.boki)[number]) =>
    Math.min(Infinity, ...k.punkty.slice(1).map((q, i) => odlegloscObszarow(stoi, [[k.punkty[i] as Punkt, q, q]])));
  dzialka.boki.forEach((k, i) => {
    k.sasiedztwo = t.boki[i] ?? 'nieznane';
  });
  if (!dzialka.boki.some((k) => k.sasiedztwo === 'droga')) {
    // Powiat nie podaje użytków: za drogę bierzemy bok, do którego budynek podszedł najbliżej.
    const naj = dzialka.boki.filter((k) => k.dlugosc > 8).sort((x, y) => doBoku(x) - doBoku(y))[0];
    if (naj) naj.sasiedztwo = 'droga';
  }
  // Boki, przy których budynek stoi bliżej niż 3 m: tam plan albo WZ musiały pozwolić na ścianę w granicy.
  const wGranicy = dzialka.boki
    .filter((k) => k.sasiedztwo !== 'droga' && k.dlugosc > 5 && doBoku(k) < 3)
    .map((k) => k.id);
  const doUlicy = Math.min(...dzialka.boki.filter((k) => k.sasiedztwo === 'droga').map(doBoku));
  const linia = Math.min(8, Math.max(0, Math.floor(doUlicy * 2) / 2));
  const s = punktWewnetrzny(dzialka.obrys);
  const g = zPuwg92({ x: s.x + dzialka.poczatek.x, y: s.y + dzialka.poczatek.y });
  const w = policzChlonnosc({
    dzialka,
    zabudowa: 'wielorodzinna',
    ustalenia: {
      intensywnosc: (b.pz * b.n) / A,
      zabudowa: b.pz / A,
      kondygnacje: b.n,
      wysokosc: 1 + 3 * b.n,
      zielen: 0.2,
      miejscNaMieszkanie: 1.2,
      liniaZabudowy: linia,
      ...(wGranicy.length ? { wGranicy } : {}),
    },
    otoczenie: { budynki: [], drogi: [] },
    ...g,
    rynek: mieszkaniaWPowiecie(b.dzialka),
  });
  const zwykle = w.warianty.filter((x) => x.id !== 'MAKS').map((x) => uzytkowa(x.powierzchnie));
  const maks = w.warianty.find((x) => x.id === 'MAKS');
  wyniki.push({
    ...b,
    pum: Math.round(b.pum),
    dzialka_m2: Math.round(A),
    wGranicy: wGranicy.length,
    linia,
    narzedzie: Math.round(Math.max(0, ...zwykle)),
    maks: maks ? Math.round(maks.powierzchnie.pum) : null,
    mieszkan: w.warianty[0]?.mieszkania ?? 0,
    ogranicza: w.warianty[0]?.ogranicza ?? w.uwagi.at(-1),
  });
}
writeFileSync(join(KATALOG, `${czesc}-${czesci}.json`), JSON.stringify(wyniki));
console.log(`KONIEC część ${CZESC}: ${wyniki.length} działek; odpadły: ${JSON.stringify(odpadly)}`);
