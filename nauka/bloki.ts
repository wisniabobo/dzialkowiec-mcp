/**
 * Prawdziwe bloki do porównań: znamy każde ich mieszkanie (Rejestr Cen Nieruchomości), obrys, liczbę
 * kondygnacji i działkę, na której stoją (ewidencja). Używają tego 5-porownanie.ts i 6-przyklad.ts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { tekst } from '../src/data/http.js';
import { rozpoznajSasiedztwo } from '../src/data/sasiedztwo.js';
import { czytajWkt, dzialkiPoId } from '../src/data/uldk.js';
import { policzChlonnosc } from '../src/engine/chlonnosc.js';
import type { Chlonnosc, Ustalenia } from '../src/engine/typy.js';
import { mieszkaniaWPowiecie } from '../src/engine/wzorce.js';
import { type Dzialka, dzialkaZObrysow, type Sasiedztwo } from '../src/geo/dzialka.js';
import {
  type Obszar,
  odlegloscObszarow,
  type Pierscien,
  type Punkt,
  pole,
  przeciecie,
  punktWewnetrzny,
} from '../src/geo/geometria.js';
import { zPuwg92 } from '../src/geo/puwg.js';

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
export function bloki(DANE: string): Blok[] {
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
export function wymieszaj<T>(t: T[]): T[] {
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

export interface TerenBloku {
  id: string;
  dzialka: Pierscien[];
  budynek: Pierscien[];
  boki: Sasiedztwo[];
  /** Dlaczego tej działki nie da się porównać. */
  odpada?: string;
}

export async function pobierzTeren(b: Blok): Promise<TerenBloku> {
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

export interface Porownanie {
  dzialka: Dzialka;
  /** Obrys stojącego budynku w układzie lokalnym działki. */
  stoi: Obszar;
  ustalenia: Ustalenia;
  wynik: Chlonnosc;
}

/**
 * Liczy działkę tak, jakby plan pozwalał dokładnie na to, co na niej stoi: tyle samo powierzchni zabudowy,
 * powierzchni całkowitej i kondygnacji, ta sama linia od ulicy i te same ściany w granicy. Z podanymi limitami
 * z uchwały (`zPlanu`) o stojącym budynku nie wie nic.
 */
export function policzBlok(b: Blok, t: TerenBloku, zPlanu?: Ustalenia): Porownanie | { odpada: string } {
  if (t.odpada) return { odpada: t.odpada };
  const dzialka = dzialkaZObrysow(t.dzialka);
  const A = dzialka.powierzchnia;
  const stoi = t.budynek.map((r) => r.map((p) => ({ x: p.x - dzialka.poczatek.x, y: p.y - dzialka.poczatek.y })));
  // Budynek wystający poza działkę stoi na kilku naraz, więc ta jedna nie jest działką inwestycji.
  if (pole(przeciecie(stoi, dzialka.obrys)) < 0.95 * pole(stoi)) return { odpada: 'budynek stoi na kilku działkach' };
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
  const s = punktWewnetrzny(dzialka.obrys);
  const ustalenia: Ustalenia = zPlanu ?? {
    intensywnosc: (b.pz * b.n) / A,
    zabudowa: b.pz / A,
    kondygnacje: b.n,
    wysokosc: 1 + 3 * b.n,
    zielen: 0.2,
    miejscNaMieszkanie: 1.2,
    liniaZabudowy: Math.min(8, Math.max(0, Math.floor(doUlicy * 2) / 2)),
    ...(wGranicy.length ? { wGranicy } : {}),
  };
  const wynik = policzChlonnosc({
    dzialka,
    zabudowa: 'wielorodzinna',
    ustalenia,
    otoczenie: { budynki: [], drogi: [] },
    ...zPuwg92({ x: s.x + dzialka.poczatek.x, y: s.y + dzialka.poczatek.y }),
    rynek: mieszkaniaWPowiecie(b.dzialka),
  });
  return { dzialka, stoi, ustalenia, wynik };
}
