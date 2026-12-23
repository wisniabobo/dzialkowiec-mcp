import type { Pierscien, Punkt } from '../geo/geometria.js';
import { adres, BladZrodla, GODZINA, tekst } from './http.js';

const BAZA = 'https://uldk.gugik.gov.pl/';
const POLA = 'id,voivodeship,county,commune,region,parcel,geom_wkt';
const ZRODLO = 'ULDK (GUGiK)';

export interface DzialkaEwid {
  id: string;
  wojewodztwo: string;
  powiat: string;
  gmina: string;
  obreb: string;
  numer: string;
  obrysy: Pierscien[];
}

/** Pełny identyfikator działki, np. 141201_1.0001.6509 albo 026401_1.0031.AR_2.12/3. */
export const wzorIdentyfikatora = /^\d{6}_\d\.\d{4}\.(?:AR_\d+\.)?[^\s|]+$/;

export function czytajWkt(wkt: string): Pierscien[] {
  // Z MULTIPOLYGON bierzemy obrysy zewnętrzne; otwory w działkach ewidencyjnych pomijamy.
  const czysty = wkt.replace(/^SRID=\d+;/, '');
  const poligony = czysty.startsWith('MULTI') ? czysty.split(/\)\s*\)\s*,\s*\(\s*\(/) : [czysty];
  return poligony
    .map((p) => p.replace(/^[^\d-]*/, '').split(')')[0] ?? '')
    .map((s) =>
      s
        .split(',')
        .map((q) => q.trim().split(/\s+/).map(Number))
        .filter((q) => q.length >= 2 && q.every(Number.isFinite))
        .map(([x, y]) => ({ x: x as number, y: y as number })),
    )
    .map((r) => {
      const a = r[0];
      const b = r.at(-1);
      return a && b && r.length > 1 && a.x === b.x && a.y === b.y ? r.slice(0, -1) : r;
    })
    .filter((r) => r.length >= 3);
}

function wiersze(t: string): DzialkaEwid[] {
  const [status, ...reszta] = t.trim().split(/\r?\n/);
  if ((status ?? '').startsWith('-1')) return [];
  return reszta
    .map((l) => l.split('|'))
    .filter((k) => k.length >= 7)
    .map((k) => ({
      id: k[0] as string,
      wojewodztwo: k[1] as string,
      powiat: (k[2] as string).replace(/^powiat /, ''),
      gmina: k[3] as string,
      obreb: k[4] as string,
      numer: k[5] as string,
      obrysy: czytajWkt(k[6] as string),
    }))
    .filter((d) => d.obrysy.length > 0);
}

const pytaj = async (request: string, p: Record<string, string>, waznosc = 24 * GODZINA) =>
  wiersze(await tekst(adres(BAZA, { request, ...p, result: POLA, srid: '2180' }), { zrodlo: ZRODLO, waznosc }));

/** Działki trzymamy osobno od pamięci HTTP, bo duży teren to setki krótkich odpowiedzi. */
const znane = new Map<string, DzialkaEwid | null>();
const MAKS_ZNANYCH = 12_000;

async function dzialka(id: string): Promise<DzialkaEwid | null> {
  const jest = znane.get(id);
  if (jest !== undefined) return jest;
  const [d] = await pytaj('GetParcelById', { id }, 0);
  if (znane.size >= MAKS_ZNANYCH) znane.clear();
  znane.set(id, d ?? null);
  return d ?? null;
}

export interface WynikPobrania {
  dzialki: DzialkaEwid[];
  brak: string[];
  /** Ile numerów nie zdążyło się pobrać. Pobrane zostają w pamięci, więc następna próba idzie dalej. */
  zostalo: number;
}

/** Pobiera dowolnie wiele działek naraz, najdłużej przez `limit` milisekund. */
export async function dzialkiPoId(idy: string[], limit = 40_000): Promise<WynikPobrania> {
  const koniec = Date.now() + limit;
  const wyniki = new Map<string, DzialkaEwid | null>();
  const kolejka = [...idy];
  let blad: unknown;
  await Promise.all(
    Array.from({ length: Math.min(16, idy.length) }, async () => {
      for (let id = kolejka.shift(); id !== undefined && !blad; id = kolejka.shift()) {
        if (Date.now() > koniec && !znane.has(id)) continue;
        try {
          wyniki.set(id, await dzialka(id));
        } catch (e) {
          blad = e;
        }
      }
    }),
  );
  if (blad) throw blad;
  return {
    dzialki: idy.flatMap((id) => wyniki.get(id) ?? []),
    brak: idy.filter((id) => wyniki.get(id) === null),
    zostalo: idy.filter((id) => !wyniki.has(id)).length,
  };
}

/**
 * Wszystkie części działki po podziale (123/1, 123/2, …) oraz ona sama, jeśli jeszcze istnieje.
 * Numeracja miewa luki po wtórnych podziałach, dlatego szukamy, aż 60 kolejnych numerów okaże się pustych.
 */
export async function podzialyDzialki(macierzysta: string, limit = 40_000): Promise<DzialkaEwid[]> {
  const PACZKA = 60;
  const start = Date.now();
  const wynik = (await dzialkiPoId([macierzysta], limit)).dzialki;
  for (let od = 1; od < 5000; od += PACZKA) {
    const numery = Array.from({ length: PACZKA }, (_, i) => `${macierzysta}/${od + i}`);
    const p = await dzialkiPoId(numery, Math.max(1, limit - (Date.now() - start)));
    wynik.push(...p.dzialki);
    if (p.zostalo)
      throw new BladZrodla(
        ZRODLO,
        `działka ${macierzysta} ma bardzo dużo podziałów. Ponów to samo zapytanie, pobieranie ruszy od miejsca przerwania`,
        503,
      );
    if (!p.dzialki.length) break;
  }
  return wynik;
}

/** „Krzewina 134” albo „obręb numer”. Ta sama nazwa obrębu bywa w wielu gminach, więc wyników może być kilka. */
export const dzialkiPoNazwie = (nazwa: string): Promise<DzialkaEwid[]> => pytaj('GetParcelByIdOrNr', { id: nazwa });

export async function dzialkaWPunkcie(p: Punkt): Promise<DzialkaEwid | null> {
  const [d] = await pytaj('GetParcelByXY', { xy: `${p.x.toFixed(2)},${p.y.toFixed(2)},2180` });
  return d ?? null;
}
