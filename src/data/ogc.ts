import { XMLParser } from 'fast-xml-parser';
import { PNG } from 'pngjs';
import { naLewo, type Obszar, type Pierscien, type Prostokat, type Punkt } from '../geo/geometria.js';
import { adres, type OpcjePobrania, pobierz, tekst } from './http.js';

/** Zapytania WMS i WFS w układzie PUWG 1992. W WMS 1.3.0 i WFS 2.0 oś północna idzie pierwsza. */

export function adresGFI(baza: string, warstwy: string, p: Punkt, format: string, polowa = 50): string {
  return adres(baza, {
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    CRS: 'EPSG:2180',
    LAYERS: warstwy,
    QUERY_LAYERS: warstwy,
    STYLES: ','.repeat(warstwy.split(',').length - 1),
    FORMAT: 'image/png',
    INFO_FORMAT: format,
    FEATURE_COUNT: 20,
    BBOX: `${p.y - polowa},${p.x - polowa},${p.y + polowa},${p.x + polowa}`,
    WIDTH: 101,
    HEIGHT: 101,
    I: 50,
    J: 50,
  });
}

export const zapytajPunkt = (baza: string, warstwy: string, p: Punkt, format: string, o: OpcjePobrania) =>
  tekst(adresGFI(baza, warstwy, p, format), o);

export async function mapa(
  baza: string,
  warstwy: string,
  r: Prostokat,
  w: number,
  h: number,
  o: OpcjePobrania,
): Promise<PNG> {
  const url = adres(baza, {
    SERVICE: 'WMS',
    VERSION: '1.1.1',
    REQUEST: 'GetMap',
    SRS: 'EPSG:2180',
    LAYERS: warstwy,
    STYLES: ','.repeat(warstwy.split(',').length - 1),
    FORMAT: 'image/png',
    TRANSPARENT: 'TRUE',
    BBOX: `${r.minX},${r.minY},${r.maxX},${r.maxY}`,
    WIDTH: w,
    HEIGHT: h,
  });
  const { dane } = await pobierz(url, o);
  if (dane.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${o.zrodlo}: zamiast mapy przyszedł komunikat błędu`);
  return PNG.sync.read(przytnijPng(dane));
}

/** Niektóre serwery doklejają bajty za końcem pliku; dekoder uznaje to za błąd, więc ucinamy po znaczniku IEND. */
export function przytnijPng(b: Buffer): Buffer {
  const i = b.lastIndexOf('IEND');
  return i > 0 && i + 8 < b.length ? b.subarray(0, i + 8) : b;
}

/** Czy piksel coś przedstawia: nie jest przezroczysty, biały ani czarny (czerń to brak danych w rastrach gmin). */
export function rysowany(png: PNG, i: number): boolean {
  const [r, g, b, a] = [png.data[i * 4], png.data[i * 4 + 1], png.data[i * 4 + 2], png.data[i * 4 + 3]] as [
    number,
    number,
    number,
    number,
  ];
  if (a < 40) return false;
  if (r > 247 && g > 247 && b > 247) return false;
  return !(r < 6 && g < 6 && b < 6);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
});
export type Xml = Record<string, unknown>;
export const xml = (t: string): Xml => parser.parse(t) as Xml;
export const lista = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
export const napis = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number'
      ? String(v)
      : v && typeof v === 'object'
        ? napis((v as Xml)['#text'])
        : '';

export async function wfs(baza: string, p: Record<string, string | number>, o: OpcjePobrania): Promise<Xml[]> {
  const t = await tekst(adres(baza, { SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', ...p }), o);
  const k = xml(t).FeatureCollection as Xml | undefined;
  return lista(k?.member as Xml | Xml[] | undefined).map(
    (m) => Object.values(m).find((v) => v && typeof v === 'object') as Xml,
  );
}

/** Atrybuty z odpowiedzi `text/plain` serwera GeoServer: bloki „klucz = wartość”. */
export function atrybutyGeoserver(t: string): { warstwa: string; pola: Record<string, string> }[] {
  const wynik: { warstwa: string; pola: Record<string, string> }[] = [];
  let warstwa = '';
  let pola: Record<string, string> = {};
  for (const l of t.split(/\r?\n/)) {
    const w = l.match(/^Results for FeatureType '(.+)':/);
    if (w) warstwa = (w[1] as string).split(':').pop() as string;
    else if (/^-{10,}$/.test(l)) {
      if (Object.keys(pola).length) wynik.push({ warstwa, pola });
      pola = {};
    } else {
      const m = l.match(/^([^=]+?) = (.*)$/);
      if (m && !(m[2] as string).startsWith('[GEOMETRY')) {
        const v = (m[2] as string).trim();
        pola[m[1] as string] = v === 'null' ? '' : v;
      }
    }
  }
  return wynik;
}

const encje: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', apos: "'" };
const znak = (kod: number): string => (kod > 0 && kod <= 0x10_ffff ? String.fromCodePoint(kod) : '');
export const odkoduj = (s: string): string =>
  s
    .replace(/&#(\d+);/g, (_, k) => znak(Number(k)))
    .replace(/&#x([0-9a-f]+);/gi, (_, k) => znak(Number.parseInt(k, 16)))
    .replace(/&(\w+);/g, (c, k) => encje[k] ?? c);

/** Tabele HTML z GetFeatureInfo: albo wiersze „nazwa | wartość”, albo nagłówek i wiersze danych. */
export function tabelaHtml(t: string): Record<string, string>[] {
  const czysty = t.replace(/<(style|script|title)[\s\S]*?<\/\1>/gi, '');
  const komorki = (w: string) =>
    [...w.matchAll(/<t([hd])[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) => {
      const link = (m[2] as string).match(/href\s*=\s*["']([^"']+)/i)?.[1];
      const s = odkoduj((m[2] as string).replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      return {
        naglowek: (m[1] as string).toLowerCase() === 'h',
        s: link && !/^https?:/i.test(s) ? `${s} ${odkoduj(link)}`.trim() : s,
      };
    });
  const wynik: Record<string, string>[] = [];
  for (const tabela of czysty.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    const wiersze = (tabela.match(/<tr[\s\S]*?(?:<\/tr>|(?=<tr))/gi) ?? []).map(komorki).filter((w) => w.length);
    const pierwszy = wiersze[0];
    if (!pierwszy) continue;
    // Tytuł nad dwiema kolumnami („Obowiązujące MPZP”) to nie nagłówek kolumn.
    const dwieKolumny = wiersze.every((w) => w.length <= 2) && wiersze.some((w) => w.length === 2);
    if (dwieKolumny && (pierwszy.length === 2 || wiersze.length > 2)) {
      wynik.push(
        Object.fromEntries(
          wiersze.flatMap((w): [string, string][] => {
            if (w.length === 2) return [[(w[0]?.s ?? '').replace(/:$/, ''), w[1]?.s ?? '']];
            // Sam odnośnik w wierszu: „Pokaż tekst uchwały https://…”.
            const link = w[0]?.s.match(/^(.+?) (https?:\S+)$/);
            return link ? [[link[1] as string, link[2] as string]] : [];
          }),
        ),
      );
    } else
      for (const w of wiersze.slice(1))
        wynik.push(Object.fromEntries(w.map((k, i) => [pierwszy[i]?.s ?? String(i), k.s]).filter(([k, v]) => k && v)));
  }
  return wynik;
}

/** `gml:posList` w układzie 2180: pary północ–wschód. */
export const posList = (s: string): Pierscien => {
  const v = s.trim().split(/\s+/).map(Number);
  const r: Pierscien = [];
  for (let i = 0; i + 1 < v.length; i += 2) r.push({ x: v[i + 1] as number, y: v[i] as number });
  if (r.length > 1 && r[0]?.x === r.at(-1)?.x && r[0]?.y === r.at(-1)?.y) r.pop();
  return r;
};

/** Wszystkie elementy o danej nazwie, niezależnie od tego, jak głęboko siedzą. */
function wszystkie(x: unknown, nazwy: RegExp, wynik: unknown[] = []): unknown[] {
  if (Array.isArray(x)) for (const v of x) wszystkie(v, nazwy, wynik);
  else if (x && typeof x === 'object')
    for (const [k, v] of Object.entries(x))
      if (nazwy.test(k)) wynik.push(...lista(v));
      else wszystkie(v, nazwy, wynik);
  return wynik;
}
const listyPunktow = (x: unknown): Pierscien[] => wszystkie(x, /^posList$/).map((v) => posList(napis(v)));

/** Wielokąty z odpowiedzi WFS w PUWG 1992; otwory (podwórza) mają odwrotny kierunek niż obrys. */
export const wielokatyGml = (x: unknown): Obszar[] =>
  wszystkie(x, /^Polygon(Patch)?$/).flatMap((w) => {
    const q = w as Xml;
    const obrys = listyPunktow(q.exterior).filter((r) => r.length > 2);
    if (!obrys.length) return [];
    const otwory = listyPunktow(q.interior).filter((r) => r.length > 2);
    return [[...obrys.map(naLewo), ...otwory.map((r) => naLewo(r).reverse())]];
  });
export const linieGml = (x: unknown): Punkt[][] =>
  wszystkie(x, /^(LineString|LineStringSegment)$/)
    .flatMap(listyPunktow)
    .filter((l) => l.length > 1);
