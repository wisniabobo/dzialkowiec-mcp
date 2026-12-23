import type { Punkt } from '../geo/geometria.js';
import { GODZINA } from './http.js';
import { napis, wfs, type Xml } from './ogc.js';

const BAZA = 'https://mapy.geoportal.gov.pl/wss/service/rcn';

export interface Transakcja {
  data: string;
  /** Cena brutto z aktu [zł]. */
  cena: number;
  powierzchnia: number;
  /** Cena podzielona przez powierzchnię; zwykłe dzielenie, nie wycena. */
  zaMetr: number;
  odleglosc: number;
  rynek: 'pierwotny' | 'wtórny' | '';
  opis: string;
}

export interface ZapytanieTransakcji {
  punkt: Punkt;
  rodzaj: 'dzialki' | 'lokale';
  promien: number;
  odDaty: string;
}

const RODZAJ_GRUNTU: Record<string, string> = {
  nieruchomoscGruntowaNiezabudowana: 'niezabudowana',
  nieruchomoscGruntowaZabudowana: 'zabudowana',
};

/** Wartości słownikowe rejestru: „budownictwoMieszkanioweJednorodzinne” → „budownictwo mieszkaniowe jednorodzinne”. */
const slowami = (s: string) =>
  s
    .replace(/(\p{Lu})/gu, ' $1')
    .toLocaleLowerCase('pl')
    .trim();

/**
 * Surowe transakcje z Rejestru Cen Nieruchomości. Celowo bez średnich i bez wyceny.
 * Nazwisk notariuszy ani numerów aktów nie przekazujemy dalej.
 */
export async function pobierzTransakcje(z: ZapytanieTransakcji): Promise<Transakcja[]> {
  const { x, y } = z.punkt;
  const r = z.promien;
  const filtr = `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"><fes:And><fes:BBOX><fes:ValueReference>GEOMETRIA</fes:ValueReference><gml:Envelope srsName="urn:ogc:def:crs:EPSG::2180"><gml:lowerCorner>${y - r} ${x - r}</gml:lowerCorner><gml:upperCorner>${y + r} ${x + r}</gml:upperCorner></gml:Envelope></fes:BBOX><fes:PropertyIsGreaterThanOrEqualTo><fes:ValueReference>DOK_DATA</fes:ValueReference><fes:Literal>${z.odDaty}</fes:Literal></fes:PropertyIsGreaterThanOrEqualTo></fes:And></fes:Filter>`;
  const rekordy = await wfs(
    BAZA,
    { TYPENAMES: `ms:${z.rodzaj}`, COUNT: 600, SORTBY: 'DOK_DATA DESC', FILTER: filtr },
    {
      zrodlo: 'Rejestr Cen Nieruchomości (GUGiK)',
      waznosc: 6 * GODZINA,
      limitCzasu: 20_000,
    },
  );
  return przetworzTransakcje(rekordy, z);
}

const liczba = (v: unknown) => Number(napis(v).replace(',', '.')) || 0;

export function przetworzTransakcje(rekordy: Xml[], z: ZapytanieTransakcji): Transakcja[] {
  const wspolne = new Map<string, number>();
  for (const k of rekordy) {
    const id = napis(k.TRAN_LOKALNY_ID_IIP);
    wspolne.set(id, (wspolne.get(id) ?? 0) + 1);
  }
  const wynik = rekordy.flatMap((k): Transakcja[] => {
    const lokal = z.rodzaj === 'lokale';
    // Cena całej transakcji jest wspólna dla kilku działek lub lokali, więc bierzemy tylko pozycje z jedną nieruchomością.
    const wlasna = liczba(lokal ? k.LOK_CENA_BRUTTO : k.DZI_CENA_BRUTTO);
    const jedyna = wspolne.get(napis(k.TRAN_LOKALNY_ID_IIP)) === 1;
    const cena = wlasna || (jedyna ? liczba(k.NIER_CENA_BRUTTO) || liczba(k.TRAN_CENA_BRUTTO) : 0);
    const powierzchnia =
      liczba(lokal ? k.LOK_POW_UZYT : k.DZI_POW_EWID) || (!lokal && jedyna ? liczba(k.NIER_POW_GRUNTU) : 0);
    const udzial = napis(k.NIER_UDZIAL);
    // Bardzo małe wartości przy działkach to zwykle hektary wpisane zamiast metrów. Nie zgadujemy, pomijamy.
    if (cena < 1000 || powierzchnia < (lokal ? 8 : 50) || (udzial && udzial !== '1/1')) return [];
    const rodzajTransakcji = napis(k.TRAN_RODZAJ_TRANS);
    if (rodzajTransakcji && rodzajTransakcji !== 'wolnyRynek') return [];
    if (lokal && !/mieszk/i.test(napis(k.LOK_FUNKCJA) || 'mieszkalna')) return [];
    const s = srodek(k);
    const rynek = napis(k.TRAN_RODZAJ_RYNKU);
    return [
      {
        data: napis((k.DOK_DATA as Xml | undefined)?.timePosition ?? k.DOK_DATA).slice(0, 10),
        cena,
        powierzchnia: Math.round(powierzchnia * 100) / 100,
        zaMetr: Math.round(cena / powierzchnia),
        odleglosc: s ? Math.round(Math.hypot(s.x - z.punkt.x, s.y - z.punkt.y)) : z.promien,
        rynek: rynek === 'rynekPierwotny' ? 'pierwotny' : rynek === 'rynekWtorny' ? 'wtórny' : '',
        opis: lokal
          ? [
              napis(k.LOK_LICZBA_IZB) && `${napis(k.LOK_LICZBA_IZB)} izb.`,
              napis(k.LOK_NR_KOND) && `piętro/kond. ${napis(k.LOK_NR_KOND)}`,
            ]
              .filter(Boolean)
              .join(', ')
          : [RODZAJ_GRUNTU[napis(k.NIER_RODZAJ)], slowami(napis(k.DZI_PRZEZN_WMPZP) || napis(k.DZI_SPOSOB_UZYT))]
              .filter(Boolean)
              .join(', '),
      },
    ];
  });
  return wynik.filter((t) => t.odleglosc <= z.promien * 1.05);
}

function srodek(k: Xml): Punkt | null {
  const e = (k.boundedBy as Xml | undefined)?.Envelope as Xml | undefined;
  const a = napis(e?.lowerCorner).split(/\s+/).map(Number);
  const b = napis(e?.upperCorner).split(/\s+/).map(Number);
  if (a.length < 2 || b.length < 2 || [...a, ...b].some((v) => !Number.isFinite(v))) return null;
  return { x: ((a[1] as number) + (b[1] as number)) / 2, y: ((a[0] as number) + (b[0] as number)) / 2 };
}
