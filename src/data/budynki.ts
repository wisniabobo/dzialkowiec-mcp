import type { BudynekIstniejacy, BudynekSasiada, RodzajBudynku } from '../engine/typy.js';
import { type Dzialka, doPuwg } from '../geo/dzialka.js';
import {
  naLewo,
  type Obszar,
  odlegloscObszarow,
  odsun,
  type Punkt,
  pole,
  przeciecie,
  punktWewnetrzny,
  ramkaObszaru,
  uprosc,
} from '../geo/geometria.js';
import { obrysyZKonturow, wygladz } from '../geo/wektoryzacja.js';
import { BDOT, ZRODLO_BDOT } from './bdot.js';
import { GODZINA, sprobuj } from './http.js';
import { lista, mapa, napis, wfs, wielokatyGml, type Xml, xml, zapytajPunkt } from './ogc.js';
import { naPewnoNaTerenie, type OtoczenieOsm } from './osm.js';

const BAZA = 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow';
const WFS_EGIB = 'https://mapy.geoportal.gov.pl/wss/service/PZGIK/EGIB/WFS/UslugaZbiorcza';
export const ZRODLO_BUDYNKOW = 'Ewidencja budynków (GUGiK)';
const ZASIEG = 60;
const DOBA = 24 * GODZINA;

export interface BudynekEwid {
  id: string;
  rodzaj: RodzajBudynku;
  /** Kondygnacje nadziemne i podziemne; część powiatów ich nie podaje. */
  nad?: number;
  pod?: number;
  rzut: Obszar;
}

/** Rodzaj według ewidencji: litera albo pełna nazwa, zależnie od powiatu. */
const RODZAJE_EWID: [RegExp, RodzajBudynku][] = [
  [/^m/i, 'mieszkalny'],
  [/^(g$|produkcyjnou|gospodarcz)/i, 'gospodarczy'],
  [/^t/i, 'transport'],
  [/^(k$|o[sś]wiat)/i, 'oświata'],
  [/^(z$|szpital)/i, 'zdrowie'],
  [/^(b$|biur)/i, 'biuro'],
  [/^h/i, 'handel'],
  [/^p/i, 'przemysł'],
  [/^(s$|zbiornik|silos|magazyn)/i, 'magazyn'],
];
const rodzajEwid = (s: string): RodzajBudynku => RODZAJE_EWID.find(([r]) => r.test(s.trim()))?.[1] ?? 'inny';

const NAZWY: Record<RodzajBudynku, string> = {
  mieszkalny: 'budynek mieszkalny',
  gospodarczy: 'budynek gospodarczy',
  transport: 'garaż lub budynek transportu',
  oświata: 'budynek oświaty, kultury lub sportu',
  zdrowie: 'budynek ochrony zdrowia',
  biuro: 'budynek biurowy',
  handel: 'budynek handlowo-usługowy',
  przemysł: 'budynek przemysłowy',
  magazyn: 'magazyn, silos lub zbiornik',
  inny: 'budynek niemieszkalny',
};
/** W tych budynkach są pokoje, sale i gabinety, którym nie wolno zabrać światła (§ 12). */
const Z_OKNAMI = new Set<RodzajBudynku>(['mieszkalny', 'oświata', 'zdrowie']);

/** Budynki z krajowej ewidencji: dokładny obrys, rodzaj i liczba kondygnacji. */
export async function budynkiZKraju(d: Dzialka): Promise<BudynekEwid[]> {
  const b = ramkaObszaru(d.obrys);
  const { x, y } = d.poczatek;
  const r = await wfs(
    WFS_EGIB,
    {
      TYPENAMES: 'ms:budynki',
      COUNT: 2000,
      BBOX: `${b.minY + y - ZASIEG},${b.minX + x - ZASIEG},${b.maxY + y + ZASIEG},${b.maxX + x + ZASIEG},urn:ogc:def:crs:EPSG::2180`,
    },
    { zrodlo: ZRODLO_BUDYNKOW, waznosc: DOBA, limitCzasu: 9000 },
  );
  const liczba = (v: unknown) => {
    const n = Number(napis(v));
    return Number.isInteger(n) && n > 0 && n < 80 ? n : undefined;
  };
  return r.flatMap((w): BudynekEwid[] => {
    const rzut = wielokatyGml(w.geom)
      .flat()
      .map((q) =>
        uprosc(
          q.map((p) => ({ x: p.x - x, y: p.y - y })),
          0.05,
        ),
      );
    if (!rzut.length || pole(rzut) < 10) return [];
    return [
      {
        id: napis(w.ID_BUDYNKU),
        rodzaj: rodzajEwid(napis(w.RODZAJ)),
        nad: liczba(w.KONDYGNACJE_NADZIEMNE),
        pod: liczba(w.KONDYGNACJE_PODZIEMNE),
        rzut,
      },
    ];
  });
}

/** Wysokość z liczby kondygnacji; niski dom ma zwykle spadzisty dach. */
const wysokoscZKondygnacji = (n: number, m2: number, rodzaj: RodzajBudynku): number =>
  n * 3 + 1 + (rodzaj === 'mieszkalny' && n <= 2 && m2 < 260 ? 1.5 : 0);
/** Gdy nikt nie podaje kondygnacji [m]. */
const wysokoscTypowa = (m2: number, rodzaj: RodzajBudynku): number => {
  if (rodzaj === 'mieszkalny') return m2 < 260 ? 8.5 : 13;
  if (rodzaj === 'oświata' || rodzaj === 'zdrowie' || rodzaj === 'biuro') return m2 < 260 ? 7 : 11;
  return m2 < 60 ? 3 : m2 < 260 ? 5 : 8;
};

/**
 * Ewidencja jest pierwszym źródłem budynków. OpenStreetMap dokłada wysokości, których powiat nie podał,
 * i budynki, których w ewidencji jeszcze nie ma.
 */
export function polaczBudynki(d: Dzialka, ewid: BudynekEwid[], osm: OtoczenieOsm | null): OtoczenieOsm {
  const w: OtoczenieOsm = {
    ...(osm ?? { drogi: [], linie: [], obszary: [], uslugi: [], blisko: false, daleko: false }),
    budynki: [],
    naDzialce: [],
    terenZabudowy: false,
  };
  const zOsm = [...(osm?.budynki ?? []), ...(osm?.naDzialce ?? [])];
  const ramki = zOsm.map((o) => ramkaObszaru(o.rzut));
  const zajete = new Map<BudynekSasiada, number>();
  for (const e of ewid) {
    if (odlegloscObszarow(e.rzut, d.obrys) > ZASIEG) continue;
    const m2 = pole(e.rzut);
    const r = ramkaObszaru(e.rzut);
    let znany: BudynekSasiada | undefined;
    for (const [i, o] of zOsm.entries()) {
      const q = ramki[i] as (typeof ramki)[number];
      if (q.minX > r.maxX || q.maxX < r.minX || q.minY > r.maxY || q.maxY < r.minY) continue;
      const wspolne = pole(przeciecie(e.rzut, o.rzut));
      zajete.set(o, (zajete.get(o) ?? 0) + wspolne);
      if (wspolne > 0.5 * Math.min(m2, pole(o.rzut)) && o.wysokoscZ === 'dane') znany = o;
    }
    const wysokosc =
      e.nad !== undefined
        ? wysokoscZKondygnacji(e.nad, m2, e.rodzaj)
        : (znany?.wysokosc ?? wysokoscTypowa(m2, e.rodzaj));
    const budynek: BudynekSasiada = {
      rzut: e.rzut,
      wysokosc,
      wysokoscZ: e.nad !== undefined || znany ? 'dane' : 'szacunek',
      mieszkalny: Z_OKNAMI.has(e.rodzaj) && m2 >= 30,
    };
    const wspolne = pole(przeciecie(e.rzut, d.obrys));
    if (naPewnoNaTerenie(wspolne, m2))
      w.naDzialce.push({
        ...budynek,
        id: e.id || undefined,
        rodzaj: e.rodzaj,
        opis: NAZWY[e.rodzaj],
        wielorodzinny: e.rodzaj === 'mieszkalny' && ((e.nad ?? 0) >= 3 || m2 >= 300) ? true : undefined,
        powierzchnia: Math.round(m2),
        naTerenie: Math.round(wspolne),
        kondygnacje: e.nad,
        podziemne: e.pod,
      });
    // Budynek, który stoi głównie obok, jest też sąsiadem: trzeba zachować od niego odległości.
    if (wspolne <= 0.5 * m2) w.budynki.push(budynek);
  }
  // OSM pokazuje czasem nowy dom wcześniej niż ewidencja.
  const nieznany = (o: BudynekSasiada) => (zajete.get(o) ?? 0) < 0.25 * pole(o.rzut);
  w.budynki.push(...(osm?.budynki ?? []).filter(nieznany));
  w.naDzialce.push(
    ...(osm?.naDzialce ?? [])
      // Obrysy w OSM bywają przesunięte o metr, więc budynek spoza ewidencji musi stać na działce w większości.
      .filter((o) => nieznany(o) && o.naTerenie > 0.5 * o.powierzchnia)
      .map((o) => ({ ...o, opis: `${o.opis} (jest w OpenStreetMap, nie ma go w ewidencji)` })),
  );
  w.naDzialce.sort((a, b) => b.naTerenie - a.naTerenie);
  w.terenZabudowy = w.budynki.length >= 4;
  return w;
}

interface OpisBdot {
  ogolna: string;
  szczegolna: string;
  kondygnacje?: number;
  zabytek: boolean;
  nazwa?: string;
}
const WARSTWY_BUDYNKOW = 'BudZr,BudGo,BudPWy,BudP2,BudP1,BudUWy,BudU,BudMWy,BudMJ,BudMW';

/** Co mapa topograficzna wie o budynku stojącym w tym miejscu (PUWG 1992). */
async function opisZMapy(p: Punkt): Promise<OpisBdot | null> {
  const t = await zapytajPunkt(BDOT, WARSTWY_BUDYNKOW, p, 'text/xml', {
    zrodlo: ZRODLO_BDOT,
    waznosc: 7 * DOBA,
    limitCzasu: 6000,
    proby: 1,
  });
  const f = lista((xml(t).FeatureInfoResponse as Xml | undefined)?.FIELDS as Xml | Xml[] | undefined)[0];
  if (!f) return null;
  const v = (k: string) => {
    const s = napis(f[`@${k}`]).trim();
    return /^null$/i.test(s) ? '' : s;
  };
  const n = Number(v('liczbaKondygnacji'));
  return {
    ogolna: v('funOgolnaBudynku'),
    szczegolna: v('funSzczegolowaBudynku'),
    kondygnacje: n > 0 && n < 80 ? n : undefined,
    zabytek: v('zabytek') === '1',
    nazwa: v('nazwa') || undefined,
  };
}

/** Nazwa budynku mieszkalnego z podziału, którego używa mapa topograficzna. */
function nazwijMieszkalny(o: OpisBdot): { opis: string; wielorodzinny: boolean } | null {
  if (/jednym mieszkani/i.test(o.ogolna)) return { opis: 'dom jednorodzinny', wielorodzinny: false };
  if (/dw[oó]ch mieszkani/i.test(o.ogolna)) return { opis: 'dom z dwoma mieszkaniami', wielorodzinny: false };
  if (/trzech i więcej/i.test(o.ogolna))
    return {
      opis: `budynek wielorodzinny${/handl|usług/i.test(o.szczegolna) ? ' z usługami' : ''}`,
      wielorodzinny: true,
    };
  return null;
}

/** Mapa podaje jedną funkcję szczegółową, a duży budynek ma ich kilka: apteka na parterze to nie cały biurowiec. */
const nazwijInny = (funkcja: string, b: BudynekIstniejacy): string =>
  /budyn|gara[żz]|ko[śs]ci|kaplic|szko[łl]|przedszk|hal[ai]|magazyn|stodo|hotel|dworzec|remiz/.test(funkcja) ||
  b.powierzchnia < 250
    ? funkcja
    : `${NAZWY[b.rodzaj]} (m.in. ${funkcja})`;

const MAKS_OPISOW = 8;
const MAKS_SASIADOW = 10;
const BLISKO = 40;

/**
 * Uzupełnia to, czego nie ma w ewidencji: funkcję, kondygnacje i ochronę zabytkową budynków na działce oraz
 * kondygnacje najbliższych sąsiadów. Zapytania są po jednym na budynek, więc jest ich najwyżej kilkanaście.
 */
export async function opiszBudynki(d: Dzialka, o: OtoczenieOsm): Promise<void> {
  const zapytaj = (b: BudynekSasiada) => sprobuj(opisZMapy(doPuwg(d, punktWewnetrzny(b.rzut))));
  const sasiedzi = o.budynki
    .filter((b) => b.wysokoscZ === 'szacunek' && pole(b.rzut) >= 45)
    .map((b) => ({ b, o: odlegloscObszarow(b.rzut, d.obrys) }))
    .filter((x) => x.o < BLISKO)
    .sort((a, b) => a.o - b.o)
    .slice(0, MAKS_SASIADOW);
  await Promise.all([
    ...o.naDzialce.slice(0, MAKS_OPISOW).map(async (b: BudynekIstniejacy) => {
      const r = await zapytaj(b);
      if (!r.ok || !r.dane) return;
      const m = r.dane;
      if (b.rodzaj === 'mieszkalny') Object.assign(b, nazwijMieszkalny(m) ?? {});
      else if (m.szczegolna) b.opis = nazwijInny(m.szczegolna.toLocaleLowerCase('pl'), b);
      if (m.nazwa) b.opis += ` („${m.nazwa}”)`;
      if (m.zabytek) b.zabytek = true;
      if (b.kondygnacje === undefined && m.kondygnacje) {
        b.kondygnacje = m.kondygnacje;
        b.wysokosc = wysokoscZKondygnacji(m.kondygnacje, b.powierzchnia, b.rodzaj);
        b.wysokoscZ = 'dane';
      }
    }),
    ...sasiedzi.map(async ({ b }) => {
      const r = await zapytaj(b);
      const n = r.ok ? r.dane?.kondygnacje : undefined;
      if (!n) return;
      b.wysokosc = wysokoscZKondygnacji(n, pole(b.rzut), b.mieszkalny ? 'mieszkalny' : 'inny');
      b.wysokoscZ = 'dane';
    }),
  ]);
}

/**
 * Ostatnie zapasowe źródło budynków: krajowa mapa ewidencyjna. Usługa publikuje tylko obraz konturów,
 * więc obrysy odtwarzamy z pikseli. Wysokości nie ma, dlatego zawsze jest szacunkiem.
 */
export async function budynkiZEwidencji(d: Dzialka): Promise<OtoczenieOsm> {
  const b = ramkaObszaru(d.obrys);
  const szer = b.maxX - b.minX + 2 * ZASIEG;
  const wys = b.maxY - b.minY + 2 * ZASIEG;
  const px = Math.max(0.25, Math.max(szer, wys) / 1600);
  const w = Math.round(szer / px);
  const h = Math.round(wys / px);
  const png = await mapa(
    BAZA,
    'budynki',
    {
      minX: b.minX - ZASIEG + d.poczatek.x,
      minY: b.minY - ZASIEG + d.poczatek.y,
      maxX: b.maxX + ZASIEG + d.poczatek.x,
      maxY: b.maxY + ZASIEG + d.poczatek.y,
    },
    w,
    h,
    { zrodlo: 'Ewidencja budynków (GUGiK)', waznosc: 24 * GODZINA },
  );
  const linia = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++)
    if (
      (png.data[i * 4 + 3] as number) > 90 &&
      (png.data[i * 4] as number) > 120 &&
      (png.data[i * 4 + 1] as number) < 90
    )
      linia[i] = 1;

  const wynik: OtoczenieOsm = {
    budynki: [],
    naDzialce: [],
    drogi: [],
    linie: [],
    obszary: [],
    uslugi: [],
    terenZabudowy: false,
    blisko: false,
    daleko: false,
  };
  for (const r of obrysyZKonturow(linia, w, h, 12 / (px * px))) {
    const lokalny = naLewo(
      wygladz(r, 0.55 / px).map((p) => ({ x: b.minX - ZASIEG + p.x * px, y: b.maxY + ZASIEG - p.y * px })),
    );
    // Wnętrze pola jest mniejsze od budynku o połowę grubości linii.
    const rzut = odsun([lokalny], px * 0.7);
    const m2 = pole(rzut);
    if (m2 < 12 || m2 > 20_000 || odlegloscObszarow(rzut, d.obrys) > ZASIEG) continue;
    const wspolne = pole(przeciecie(rzut, d.obrys));
    const budynek: BudynekSasiada = {
      rzut,
      wysokosc: m2 < 45 ? 3 : m2 < 260 ? 8.5 : 12,
      wysokoscZ: 'szacunek',
      mieszkalny: m2 >= 45,
    };
    if (naPewnoNaTerenie(wspolne, m2))
      wynik.naDzialce.push({
        ...budynek,
        rodzaj: m2 < 45 ? 'inny' : 'mieszkalny',
        opis: m2 < 45 ? 'mały budynek' : 'budynek',
        powierzchnia: Math.round(m2),
        naTerenie: Math.round(wspolne),
      });
    if (wspolne <= 0.5 * m2) wynik.budynki.push(budynek);
  }
  wynik.terenZabudowy = wynik.budynki.length >= 4;
  return wynik;
}
