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

export async function dzialkaPoId(id: string): Promise<DzialkaEwid> {
  const [d] = await pytaj('GetParcelById', { id });
  if (!d) throw new BladZrodla(ZRODLO, `nie ma działki o identyfikatorze ${id}`, 404);
  return d;
}

/** „Krzewina 134” albo „obręb numer”. Ta sama nazwa obrębu bywa w wielu gminach, więc wyników może być kilka. */
export const dzialkiPoNazwie = (nazwa: string): Promise<DzialkaEwid[]> => pytaj('GetParcelByIdOrNr', { id: nazwa });

export async function dzialkaWPunkcie(p: Punkt): Promise<DzialkaEwid | null> {
  const [d] = await pytaj('GetParcelByXY', { xy: `${p.x.toFixed(2)},${p.y.toFixed(2)},2180` });
  return d ?? null;
}
